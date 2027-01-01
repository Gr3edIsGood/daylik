<script setup lang="ts">
import { ArrowUp, Check, LoaderCircle, MessageCircleQuestion, Mic, Pencil, Square } from '@lucide/vue'
import { ASSISTANT_LIMITS } from '#shared/assistant'
import { PLUS_LIMITS } from '#shared/plus'
import { duringRecording } from '~/composables/usePwa'
import { SpeechError, type SpeechErrorCode } from '~/composables/useSpeech'
import {
  asrDownloadBytes,
  asrDownloadFailed,
  asrModelSaved,
  asrModelState,
  asrOlderBytes,
  asrProgress,
  asrReplacing,
  cancelAsrDownload,
  checkAsrModel,
  downloadAsrModel,
  replaceOlderAsrModel,
} from '~/lib/speechRecognizer'

/**
 * Conversational capture: the user speaks or types, the assistant answers and
 * keeps a draft of proposed actions; nothing is written until Apply.
 * Mounted as the global bottom sheet (default layout), the /voice page and the
 * VoiceBubble overlay — the parent gives it a bounded height; the conversation
 * scrolls and the apply bar + composer stay pinned at the bottom.
 */

const props = withDefaults(defineProps<{ autofocus?: boolean }>(), { autofocus: true })
const emit = defineEmits<{ done: []; cancel: [] }>()

const { t, locale } = useI18n()
const assistant = useAssistant()
const { phase, messages, draft, selected, unconfirmed, retry, error, limitResetAt, trialAvailable, needsAnswer, missingAccount, canApply, selectedCount, canUndo } = assistant
const { showSettings } = useAppState()
const speech = useSpeech()
const { recording, recognizing: transcribing, seconds } = speech

// The draft survives collapse and reload, so the text lives in the shared store.
const composer = assistant.composer
const composerRef = ref<{ $el: HTMLTextAreaElement } | null>(null)
const scroller = ref<HTMLElement | null>(null)

/** A record() call is pending: checking the model, opening the mic, recording, then transcribing. */
const listening = ref(false)
/** The browser is still opening the microphone (it may be asking for permission). */
const starting = computed(() => listening.value && !recording.value && !transcribing.value)
const speechError = ref<SpeechErrorCode | null>(null)
const busy = computed(() => phase.value !== 'idle' || listening.value)

const examples = computed(() => [t('voice.example_1'), t('voice.example_2'), t('voice.example_3')])
const lastUserId = computed(() => messages.value.findLast(m => m.role === 'user')?.id)
const draftProjects = computed(() => draft.value.flatMap(a => (a.type === 'create_project' ? [{ id: a.id, name: a.name }] : [])))

const elapsed = computed(() => {
  const s = seconds.value
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
})

/** Assistant failures where resending the same text can succeed (it stays in the composer). */
const RETRYABLE_ERRORS = new Set(['voice.error_assistant', 'voice.error_busy'])
/** Daylik+ access failures; the text stays in the composer until access returns. */
const PLUS_ERRORS = new Set(['voice.error_plus_required', 'voice.error_plus_limit'])

function formatReset(iso: string) {
  const date = new Date(iso)
  const sameDay = date.toDateString() === new Date().toDateString()
  const options: Intl.DateTimeFormatOptions = sameDay
    ? { hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
  if (!sameDay && date.getFullYear() !== new Date().getFullYear()) options.year = 'numeric'
  return new Intl.DateTimeFormat(locale.value, options).format(date)
}

const errorText = computed(() => {
  if (speechError.value) return t(`voice.speech_error.${speechError.value}`)
  if (error.value === 'voice.error_plus_limit' && limitResetAt.value) {
    return t('voice.error_plus_limit_at', { time: formatReset(limitResetAt.value) })
  }
  if (error.value && (RETRYABLE_ERRORS.has(error.value) || PLUS_ERRORS.has(error.value))) return t(error.value)
  // An interrupted turn keeps its text in the composer — shown, never retried automatically.
  if (error.value === 'voice.error_interrupted') return t('voice.error_interrupted')
  return null
})

// ── Composer ─────────────────────────────────────────────────────────────────

function composerEl(): HTMLTextAreaElement | null {
  return composerRef.value?.$el ?? null
}

function focusComposer() {
  nextTick(() => {
    const el = composerEl()
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  })
}

// Grow with the text up to max-h; past that the textarea scrolls.
watch(composer, () => nextTick(() => {
  const el = composerEl()
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight + 2}px`
}))

/** Puts text that didn't reach the assistant back where the user can edit or resend it. */
function restoreToComposer(text: string) {
  const current = composer.value.trim()
  composer.value = current && current !== text ? `${current} ${text}` : text
  focusComposer()
}

// A failed turn puts its text back into the shared composer itself, so a turn
// dropped by sign-out can't hand the previous account's text to the next one.
async function runTurn(input: string) {
  if (!await assistant.send(input)) focusComposer()
}

async function submit(text = composer.value) {
  const input = text.trim()
  if (!input || busy.value) return
  speechError.value = null
  if (text === composer.value) composer.value = ''
  await runTurn(input)
}

function onComposerKey(e: KeyboardEvent) {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
  e.preventDefault()
  submit()
}

function cancelTurn() {
  const text = assistant.cancelTurn()
  if (text) restoreToComposer(text)
}

function editLast() {
  const text = assistant.undoLast()
  if (text === null) return
  composer.value = text
  focusComposer()
}

// ── Voice input ──────────────────────────────────────────────────────────────
// Speech is recognized on the device; the text lands in the composer, and
// nothing leaves the device until the user sends it.

/** The user tapped the mic while recognition wasn't ready: no model on the device, or it didn't start. */
const modelOffer = ref(false)
const downloadMb = computed(() => Math.round(asrDownloadBytes.value / 1e6))
const olderMb = computed(() => Math.round(asrOlderBytes.value / 1e6))
const downloadPercent = computed(() => Math.round(asrProgress.value * 100))

if (speech.isSupported) onMounted(checkAsrModel)

async function startRecording() {
  if (busy.value) return
  stopSpeaking()
  speechError.value = null
  error.value = null
  listening.value = true
  let transcript: string
  try {
    transcript = await duringRecording(speech.record())
  }
  catch (e) {
    const code = e instanceof SpeechError ? e.code : 'transcription_failed'
    modelOffer.value = code === 'model_not_ready'
    if (code !== 'cancelled' && code !== 'model_not_ready') speechError.value = code
    if (e instanceof SpeechError && e.heard) restoreToComposer(e.heard)
    return
  }
  finally {
    listening.value = false
  }
  modelOffer.value = false
  restoreToComposer(transcript)
}

// The composer opens the sheet with something already to do.
const { takeVoiceIntent } = useAppState()
onMounted(() => {
  const intent = takeVoiceIntent()
  if (intent?.text) submit(intent.text)
  else if (intent?.listen && speech.isSupported) startRecording()
  else if (props.autofocus) focusComposer()
})

// ── Spoken replies ───────────────────────────────────────────────────────────

const VOICE_PREFS_KEY = 'daylik:voice'
const canSpeak = import.meta.client && 'speechSynthesis' in window
const speak = ref(false)
const speakId = useId()

try {
  if (import.meta.client) speak.value = JSON.parse(localStorage.getItem(VOICE_PREFS_KEY) ?? '{}')?.speak === true
}
catch { /* corrupt entry — keep the default */ }

watch(speak, (on) => {
  localStorage.setItem(VOICE_PREFS_KEY, JSON.stringify({ speak: on }))
  if (!on) stopSpeaking()
})

function stopSpeaking() {
  if (canSpeak) window.speechSynthesis.cancel()
}

/** Ids already seen, so an undo that resurfaces an older reply doesn't repeat it. */
const seenReplies = new Set<string>()

watch(() => messages.value.at(-1), (last) => {
  if (!last || last.role !== 'assistant' || seenReplies.has(last.id)) return
  seenReplies.add(last.id)
  if (!speak.value || !canSpeak) return
  const utterance = new SpeechSynthesisUtterance(last.content)
  utterance.lang = locale.value === 'en' ? 'en-US' : 'ru-RU'
  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(utterance)
})

// ── Scrolling ────────────────────────────────────────────────────────────────
// The newest exchange is pinned to the top of the viewport: the user sees what
// they said, the reply under it, and the start of the draft below.
watch(() => messages.value.length, async (n, old) => {
  if (n <= old) return
  await nextTick()
  const box = scroller.value
  const target = lastUserId.value && box?.querySelector<HTMLElement>(`[data-msg="${lastUserId.value}"]`)
  if (!box || !target) return
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  box.scrollTo({ top: Math.max(0, target.offsetTop - 12), behavior: reduce ? 'auto' : 'smooth' })
})

// ── Apply / reset / close ────────────────────────────────────────────────────

let doneTimer: ReturnType<typeof setTimeout> | null = null
/** «Saved» belongs to this opening of the panel; the shared conversation goes back to idle. */
const saved = ref(false)

function finish() {
  if (doneTimer) clearTimeout(doneTimer)
  doneTimer = null
  saved.value = false
  emit('done')
}

async function apply() {
  stopSpeaking()
  if (!await assistant.apply()) return
  saved.value = true
  doneTimer = setTimeout(finish, 1200)
}

function clearAll() {
  stopSpeaking()
  if (listening.value) speech.cancel()
  speechError.value = null
  assistant.reset()
  focusComposer()
}

function onEscape() {
  if (listening.value) speech.cancel()
  else if (phase.value === 'thinking') cancelTurn()
  // The conversation lives in the shared store, so collapsing is always safe.
  else emit('cancel')
}

// Escape must work even when the focus left the panel (desktop page clicks).
function onWindowKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') onEscape()
}
onMounted(() => window.addEventListener('keydown', onWindowKeydown))

onBeforeUnmount(() => {
  stopSpeaking()
  window.removeEventListener('keydown', onWindowKeydown)
  if (doneTimer) clearTimeout(doneTimer)
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <!-- Done -->
    <div v-if="saved" class="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-16" role="status">
      <span class="msg-in grid size-16 place-items-center rounded-full bg-primary/10 text-primary">
        <Check class="size-8" aria-hidden="true" />
      </span>
      <p class="font-semibold">{{ t('voice.saved') }}</p>
      <UiButton variant="ghost" @click="finish">{{ t('common.done') }}</UiButton>
    </div>

    <template v-else>
      <!-- Toolbar -->
      <div v-if="canSpeak" class="flex shrink-0 justify-end px-3 pt-1">
        <label :for="speakId" class="flex min-h-10 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          {{ t('voice.speak_replies') }}
          <UiSwitch :id="speakId" v-model="speak" />
        </label>
      </div>

      <!-- Conversation + draft -->
      <div ref="scroller" class="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-2">
        <div v-if="!messages.length && !draft.length" class="mx-auto max-w-md space-y-3 py-4 text-center">
          <h3 class="text-base font-semibold">{{ t('voice.empty_title') }}</h3>
          <p class="text-base text-muted-foreground">{{ t('voice.empty_hint') }}</p>
          <p class="pt-2 text-xs text-muted-foreground">{{ t('voice.examples') }}</p>
          <ul class="space-y-2">
            <li v-for="ex in examples" :key="ex">
              <button
                type="button"
                class="press-subtle min-h-11 w-full rounded-2xl border border-border bg-background px-4 py-2 text-left text-base hover:bg-accent disabled:opacity-50"
                :disabled="busy"
                @click="submit(ex)"
              >
                {{ ex }}
              </button>
            </li>
          </ul>
        </div>

        <ol class="space-y-3" aria-live="polite" aria-relevant="additions" :aria-label="t('voice.conversation')">
          <li
            v-for="m in messages"
            :key="m.id"
            :data-msg="m.id"
            class="msg-in flex flex-col"
            :class="m.role === 'user' ? 'items-end' : 'items-start'"
          >
            <div
              class="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-base"
              :class="m.role === 'user'
                ? 'rounded-br-md bg-secondary'
                : m.question
                  ? 'rounded-bl-md border-2 border-primary/40 bg-primary/5'
                  : 'rounded-bl-md border border-border'"
            >
              <span v-if="m.question" class="mb-1 flex items-center gap-1 text-xs font-semibold text-primary">
                <MessageCircleQuestion class="size-3.5" aria-hidden="true" />
                {{ t('voice.question') }}
              </span>
              <span class="sr-only">{{ m.role === 'user' ? t('voice.you') : t('voice.assistant') }}: </span>{{ m.content }}
            </div>
            <UiButton
              v-if="m.id === lastUserId && canUndo"
              variant="ghost"
              size="sm"
              class="mt-0.5 h-10 text-muted-foreground"
              :aria-label="t('voice.edit_last_aria')"
              @click="editLast"
            >
              <Pencil aria-hidden="true" />
              {{ t('voice.edit_last') }}
            </UiButton>
          </li>
        </ol>

        <section v-if="draft.length" class="mt-5 space-y-2" :aria-label="t('voice.draft')">
          <h3 class="text-xs text-muted-foreground">
            {{ t('voice.draft_header', { n: draft.length }) }}
          </h3>
          <AssistantActionCard
            v-for="a in draft"
            :key="a.id"
            :action="a"
            :selected="selected.has(a.id)"
            :unconfirmed="unconfirmed.has(a.id)"
            :retry="retry.get(a.id)"
            :draft-projects="draftProjects"
            :disabled="phase !== 'idle'"
            @toggle="assistant.toggle(a.id)"
            @remove="assistant.remove(a.id)"
            @update="assistant.update(a.id, $event)"
            @keep="assistant.keepCreated(a.id)"
          />
        </section>
      </div>

      <!-- Pinned: apply bar, status, composer -->
      <div class="shrink-0 space-y-2 border-t border-border px-3 pb-3 pt-2">
        <div v-if="draft.length" class="space-y-1.5">
          <p v-if="error === 'voice.error_apply'" role="alert" class="text-base text-destructive">{{ t('voice.error_apply') }}</p>
          <p v-else-if="missingAccount" class="text-xs text-destructive">{{ t('voice.missing_account') }}</p>
          <div class="flex gap-2">
            <UiButton variant="outline" class="h-11" :disabled="phase !== 'idle'" @click="clearAll">
              {{ t('voice.clear') }}
            </UiButton>
            <UiButton class="h-11 flex-1" :disabled="!canApply" @click="apply">
              <template v-if="phase === 'applying'">
                <LoaderCircle class="animate-spin" aria-hidden="true" />
                {{ t('voice.saving') }}
              </template>
              <template v-else>{{ t('voice.apply', { n: selectedCount }) }}</template>
            </UiButton>
          </div>
        </div>

        <!-- Status -->
        <div v-if="recording" class="flex items-center gap-2" role="status">
          <span class="size-2.5 shrink-0 animate-pulse rounded-full bg-destructive motion-reduce:animate-none" aria-hidden="true" />
          <span class="text-base text-destructive">{{ t('voice.listening') }}</span>
          <span class="text-base tabular-nums text-muted-foreground">{{ elapsed }}</span>
          <span class="flex-1" />
          <UiButton variant="ghost" class="h-10" @click="speech.cancel()">{{ t('common.cancel') }}</UiButton>
          <UiButton variant="destructive" class="h-10" @click="speech.stop()">
            <Square class="fill-current" aria-hidden="true" />
            {{ t('voice.stop') }}
          </UiButton>
        </div>
        <div v-else-if="listening || phase === 'thinking'" class="flex items-center gap-2" role="status">
          <LoaderCircle class="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
          <span class="text-base text-muted-foreground">{{ starting ? t('voice.starting') : transcribing ? t('voice.transcribing') : t('voice.thinking') }}</span>
          <span class="flex-1" />
          <UiButton variant="ghost" class="h-10" @click="listening ? speech.cancel() : cancelTurn()">
            {{ t('common.cancel') }}
          </UiButton>
        </div>

        <div
          v-if="modelOffer && asrModelState !== 'ready'"
          class="space-y-2 rounded-2xl bg-secondary p-4"
          role="region"
          :aria-label="t('voice.model.title')"
        >
          <template v-if="asrModelState === 'downloading'">
            <div class="flex items-center gap-2" role="status">
              <span class="flex-1 text-base">{{ t('voice.model.downloading', { percent: downloadPercent }) }}</span>
              <UiButton variant="ghost" class="h-10" @click="cancelAsrDownload()">{{ t('common.cancel') }}</UiButton>
            </div>
            <UiProgress :model-value="downloadPercent" class="h-2" />
          </template>
          <template v-else-if="asrModelState === 'unavailable'">
            <p role="alert" class="text-base">{{ t('voice.model.unavailable') }}</p>
            <div class="flex items-center gap-2">
              <UiButton class="h-10" @click="startRecording">{{ t('common.try_again') }}</UiButton>
              <UiButton variant="ghost" class="h-10" @click="modelOffer = false">{{ t('voice.model.later') }}</UiButton>
            </div>
          </template>
          <template v-else>
            <p class="text-base">{{ t('voice.model.offer', { mb: downloadMb }) }}</p>
            <p v-if="asrDownloadFailed" role="alert" class="text-base text-destructive">{{ t('voice.model.failed') }}</p>
            <div class="flex items-center gap-2">
              <UiButton class="h-10" :disabled="asrModelState === 'checking'" @click="downloadAsrModel()">
                {{ t('voice.model.download', { mb: downloadMb }) }}
              </UiButton>
              <UiButton variant="ghost" class="h-10" @click="modelOffer = false">{{ t('voice.model.later') }}</UiButton>
            </div>
            <!-- GPLv3 "Appropriate Legal Notices": copyright, no warranty, the right to redistribute, where the license is.
                 A new tab, so the conversation in this sheet survives. -->
            <p class="text-xs leading-relaxed text-muted-foreground">
              {{ t('voice.model.notice') }}
              <a href="/licenses" target="_blank" rel="noopener" class="underline">{{ t('voice.model.license') }}</a>
            </p>
          </template>
        </div>

        <template v-if="asrModelState === 'ready' && !asrModelSaved">
          <div v-if="asrOlderBytes" class="space-y-2 rounded-2xl bg-secondary p-4">
            <p class="text-base">{{ t('voice.model.not_saved_older') }}</p>
            <UiButton variant="outline" class="h-auto min-h-10 whitespace-normal" :disabled="asrReplacing" @click="replaceOlderAsrModel()">
              {{ t('voice.model.replace_older', { mb: olderMb }) }}
            </UiButton>
          </div>
          <p v-else class="text-xs text-muted-foreground">{{ t('voice.model.not_saved') }}</p>
        </template>

        <div v-if="errorText" role="alert" class="flex flex-col items-start gap-2 text-base text-destructive">
          <span class="flex-1">{{ errorText }}</span>
          <UiButton
            v-if="!speechError && error && RETRYABLE_ERRORS.has(error) && composer.trim()"
            variant="outline"
            class="h-10 shrink-0"
            :disabled="busy"
            @click="submit()"
          >
            {{ t('common.try_again') }}
          </UiButton>
          <UiButton
            v-else-if="!speechError && error && PLUS_ERRORS.has(error)"
            variant="outline"
            class="h-10 shrink-0"
            @click="showSettings = true"
          >
            {{ t('voice.open_plus') }}
          </UiButton>
        </div>
        <p v-else-if="trialAvailable" class="text-xs text-muted-foreground">
          {{ t('voice.trial_hint', { days: PLUS_LIMITS.trialMs / 86_400_000 }) }}
        </p>

        <!-- Composer. Stays until the recording starts: otherwise Cancel moves under the finger, and a double press cancels. -->
        <form v-if="!listening || starting" class="flex items-end gap-2" @submit.prevent="submit()">
          <UiTextarea
            ref="composerRef"
            v-model="composer"
            rows="1"
            :maxlength="ASSISTANT_LIMITS.maxInputChars"
            enterkeyhint="send"
            :placeholder="needsAnswer ? t('voice.answer_placeholder') : t('voice.type_placeholder')"
            :aria-label="t('voice.composer_label')"
            :disabled="phase !== 'idle'"
            class="max-h-40 min-h-10 resize-none py-2 text-base"
            @keydown="onComposerKey"
          />
          <UiButton
            v-if="speech.isSupported"
            type="button"
            size="icon"
            :variant="composer.trim() ? 'secondary' : 'default'"
            class="shrink-0 rounded-full"
            :aria-label="t('voice.mic_start')"
            :disabled="busy"
            @click="startRecording"
          >
            <Mic aria-hidden="true" />
          </UiButton>
          <UiButton
            type="submit"
            size="icon"
            :variant="composer.trim() ? 'default' : 'secondary'"
            class="shrink-0 rounded-full"
            :aria-label="t('voice.send')"
            :disabled="!composer.trim() || busy"
          >
            <ArrowUp aria-hidden="true" />
          </UiButton>
        </form>
        <p v-if="!speech.isSupported" class="text-xs text-muted-foreground">{{ t('voice.no_mic_hint') }}</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.msg-in {
  animation: pop-in .2s ease-out both;
}
</style>
