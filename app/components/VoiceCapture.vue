<script setup lang="ts">
import type { AIDraft } from '~/types'
import { useProjectsStore } from '~/stores/projects'
import { useTasksStore }    from '~/stores/tasks'
import { useRoutinesStore } from '~/stores/routines'
import { useContactsStore } from '~/stores/contacts'
import { useLibraryStore }  from '~/stores/library'
import { useFinanceStore }  from '~/stores/finance'
import { localDateKey, parseAmountInput } from '~/lib/money'

const emit = defineEmits<{ done: []; cancel: [] }>()

const projectsStore = useProjectsStore()
const tasksStore    = useTasksStore()
const routinesStore = useRoutinesStore()
const contactsStore = useContactsStore()
const libraryStore  = useLibraryStore()
const financeStore  = useFinanceStore()
const { t }         = useI18n()
const { categoryLabel } = useFinanceLabels()
const speech        = useSpeech()

type VoiceState = 'idle' | 'recording' | 'processing' | 'reviewing' | 'saving' | 'done'

const state       = ref<VoiceState>('idle')
const transcript  = ref('')
const draft       = ref<AIDraft | null>(null)
// Snapshot of draft project names at parse time / last rename — lets us detect
// when the user edits a project's name in the review UI so we can propagate
// the rename to every task (etc.) that referenced the old name by string.
const projectNameSnapshot = ref<string[]>([])
const error       = ref('')
const manualInput = ref('')
const showManual  = ref(!speech.isSupported)

async function startRecording() {
  error.value = ''
  if (!speech.isSupported) { showManual.value = true; return }
  state.value = 'recording'
  try {
    transcript.value = await speech.startRecording()
    // Nothing was said (stop without speech, or Android auto-ended on silence)
    // — don't burn an AI call on an empty transcript.
    if (!transcript.value.trim()) {
      error.value = t('voice.nothing_recognized')
      state.value = 'idle'
      return
    }
    await processTranscript(transcript.value)
  }
  catch (e: any) {
    error.value = e.message || t('voice.recording_failed')
    state.value = 'idle'
  }
}

function stopRecording() {
  state.value = 'processing'
  speech.stopRecording()
}

async function submitManual() {
  if (!manualInput.value.trim()) return
  transcript.value = manualInput.value.trim()
  showManual.value = false
  await processTranscript(transcript.value)
}

async function processTranscript(text: string) {
  state.value = 'processing'
  try {
    // Build context from existing app data so AI knows what already exists
    const context = {
      projects: projectsStore.items.map(p => p.name),
      people:   contactsStore.items.map(c => ({ name: c.name, relationship: c.relationship })),
      // Labels, not raw names — the model should see the categories the user reads
      categories: financeStore.categories.map(c => categoryLabel(c)),
    }
    const res = await $fetch<AIDraft>('/api/ai-parse', {
      method: 'POST',
      body: { transcript: text, context },
    })
    draft.value = JSON.parse(JSON.stringify(res))
    // Ensure arrays always exist
    draft.value!.people ??= []
    draft.value!.notes  ??= []
    draft.value!.expenses ??= []
    expenseAmounts.value = draft.value!.expenses.map(e => String(e.amount ?? ''))
    // A spoken noun the parser couldn't map to a real category ("coffee") would
    // sit invisibly in the model while the picker shows "pick a category" —
    // clear it so the row reads the way it will be saved (uncategorized).
    for (const de of draft.value!.expenses) {
      if (de.categoryName && !expenseCategoryOptions(de.kind).some(o => o.toLowerCase() === de.categoryName.toLowerCase())) {
        de.categoryName = ''
      }
    }
    projectNameSnapshot.value = draft.value!.projects.map(p => p.name)
    state.value = 'reviewing'
  }
  catch {
    error.value = t('voice.parse_failed')
    state.value = 'idle'
  }
}

// When a draft project is renamed in the review UI, propagate the rename to
// every task (matched by the OLD name, case-insensitively) so saveAll() links
// them to the right project instead of falling through to Inbox.
function renameProject(idx: number) {
  if (!draft.value) return
  const dp = draft.value.projects[idx]
  if (!dp) return
  const oldName = projectNameSnapshot.value[idx]
  const newName = dp.name.trim()
  if (oldName && newName && oldName.toLowerCase() !== newName.toLowerCase()) {
    for (const dt of draft.value.tasks) {
      if (dt.projectName?.toLowerCase() === oldName.toLowerCase()) dt.projectName = newName
    }
  }
  projectNameSnapshot.value[idx] = newName
}

function removeProject(idx: number) { draft.value?.projects.splice(idx, 1) }
function removeTask(idx: number)    { draft.value?.tasks.splice(idx, 1) }
function removeRoutine(idx: number) { draft.value?.routines.splice(idx, 1) }
function removePerson(idx: number)  { draft.value?.people.splice(idx, 1) }
function removeNote(idx: number)    { draft.value?.notes.splice(idx, 1) }

// The amount input keeps its own text buffer: a number-typed v-model rewrites
// "12," to "12" mid-typing and eats the separator. `amount` (major units,
// exactly as spoken) stays the source of truth for saving.
const expenseAmounts = ref<string[]>([])

function setExpenseAmount(idx: number, raw: string | number) {
  const de = draft.value?.expenses[idx]
  if (!de) return
  expenseAmounts.value[idx] = String(raw)
  const minor = parseAmountInput(String(raw))
  de.amount = minor === null ? 0 : minor / 100
}

function removeExpense(idx: number) {
  draft.value?.expenses.splice(idx, 1)
  expenseAmounts.value.splice(idx, 1)
}

/** Category labels the user can pick for a row, matching its direction. */
function expenseCategoryOptions(kind: 'expense' | 'income'): string[] {
  const list = kind === 'income' ? financeStore.incomeCategories : financeStore.expenseCategories
  return list.map(c => categoryLabel(c))
}

async function saveAll() {
  if (!draft.value) return
  speech.stopRecording()  // release mic if still active
  state.value = 'saving'
  const projectIdMap: Record<string, string> = {}

  // Projects
  for (const dp of draft.value.projects) {
    const existing = projectsStore.items.find(p => p.name.toLowerCase() === dp.name.toLowerCase())
    if (existing) {
      projectIdMap[dp.name] = existing.id
    }
    else {
      const { PROJECT_COLORS, PROJECT_ICONS } = await import('~/types')
      const p = await projectsStore.add({
        name:        dp.name,
        description: dp.description,
        color:       dp.color || PROJECT_COLORS[Math.floor(Math.random() * PROJECT_COLORS.length)],
        icon:        PROJECT_ICONS[Math.floor(Math.random() * PROJECT_ICONS.length)],
        status:      dp.status,
        type:        'project',
      })
      projectIdMap[dp.name] = p.id
    }
  }

  // Tasks
  for (const dt of draft.value.tasks) {
    const projectId =
      projectIdMap[dt.projectName] ||
      projectsStore.items.find(p => p.name.toLowerCase() === dt.projectName.toLowerCase())?.id ||
      projectsStore.inboxId || ''
    await tasksStore.add({
      projectId, title: dt.title, description: dt.description,
      status: dt.status, priority: dt.priority, dueDate: dt.dueDate,
      dueTime: dt.dueTime, labels: dt.labels || [],
      notifyTimes: dt.notifyMins ?? [],
    })
  }

  // Routines
  for (const dr of draft.value.routines) {
    await routinesStore.add({
      title: dr.title, category: dr.category || 'General',
      repeatDays: dr.repeatDays, preferredTime: dr.preferredTime,
      priority: dr.priority, active: true,
      notifyTimes: dr.notifyTimes ?? [],
    })
  }

  // People (contacts)
  for (const dp of draft.value.people) {
    const existing = contactsStore.items.find(c => c.name.toLowerCase() === dp.name.toLowerCase())
    if (!existing) {
      await contactsStore.add({
        name:            dp.name,
        relationship:    dp.relationship || 'other',
        company:         dp.company,
        tags:            [],
      })
    }
  }

  // Notes (library)
  for (const dn of draft.value.notes) {
    await libraryStore.add({
      type:     dn.type || 'note',
      content:  dn.content,
      title:    dn.title,
      source:   dn.source,
      tags:     [],
      favorite: false,
    })
  }

  // Money (finance transactions)
  const accountId = financeStore.accounts.find(a => !a.archived)?.id ?? null
  for (const de of draft.value.expenses) {
    // A row the user blanked out or the model returned garbled would otherwise
    // land as a 0 ₽ transaction that only shows up in the monthly totals.
    if (!Number.isFinite(de.amount) || de.amount <= 0) continue
    const category = financeStore.categories.find(
      c => categoryLabel(c).toLowerCase() === (de.categoryName ?? '').toLowerCase(),
    )
    await financeStore.addTransaction({
      kind:        de.kind,
      amountMinor: Math.round(de.amount * 100),
      accountId,
      toAccountId: null,
      categoryId:  category?.id ?? null,
      projectId:   null,
      date:        de.date ?? localDateKey(),
      note:        de.note ?? null,
    })
  }

  state.value = 'done'
  // Auto-close after showing the ✅ for 1.2s; manual button is the fallback
  setTimeout(() => emit('done'), 1200)
}

function reset() {
  state.value = 'idle'
  transcript.value = ''
  draft.value = null
  error.value = ''
  manualInput.value = ''
  expenseAmounts.value = []
  showManual.value = !speech.isSupported
}

function cancel() {
  reset()
  emit('cancel')
}

// All project names available to assign tasks to (draft + existing)
const allProjectOptions = computed(() => {
  const draftNames = (draft.value?.projects ?? []).map(p => p.name)
  const storeNames = projectsStore.items
    .filter(p => p.name.toLowerCase() !== 'inbox')
    .map(p => p.name)
  return [...new Set([...draftNames, ...storeNames])]
})

const hasDraft = computed(() => {
  if (!draft.value) return false
  return (
    (draft.value.projects?.length ?? 0) +
    (draft.value.tasks?.length ?? 0) +
    (draft.value.routines?.length ?? 0) +
    (draft.value.people?.length ?? 0) +
    (draft.value.notes?.length ?? 0) +
    (draft.value.expenses?.length ?? 0)
  ) > 0
})
</script>

<template>
  <div class="flex flex-col h-full">

    <!-- Idle / Recording / Processing -->
    <div
      v-if="state === 'idle' || state === 'recording' || state === 'processing'"
      class="flex flex-col items-center px-6 py-8 gap-6 flex-1"
    >
      <!-- Mic button -->
      <template v-if="speech.isSupported">
        <button
          class="w-28 h-28 rounded-full flex items-center justify-center transition-all shadow-lg select-none"
          :class="state === 'recording'
            ? 'bg-destructive text-white scale-110 animate-pulse'
            : state === 'processing'
            ? 'bg-muted text-muted-foreground cursor-not-allowed'
            : 'bg-primary text-white hover:bg-primary/90 active:scale-95'"
          :disabled="state === 'processing'"
          @click="state === 'idle' ? startRecording() : state === 'recording' ? stopRecording() : undefined"
        >
          <svg v-if="state === 'recording'" xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 24 24" fill="currentColor">
            <rect x="6" y="6" width="12" height="12" rx="2"/>
          </svg>
          <svg v-else xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
            <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
            <line x1="12" y1="19" x2="12" y2="23"/>
            <line x1="8" y1="23" x2="16" y2="23"/>
          </svg>
        </button>

        <div class="text-center space-y-1">
          <p v-if="state === 'idle'" class="text-base font-medium">{{ t('voice.tap_to_speak') }}</p>
          <template v-else-if="state === 'recording'">
            <p class="text-base font-medium text-destructive">{{ t('voice.listening') }}</p>
            <p class="text-sm text-muted-foreground">{{ t('voice.tap_to_stop') }}</p>
          </template>
          <div v-else-if="state === 'processing'" class="flex items-center gap-2 text-muted-foreground">
            <div class="spinner" /> {{ t('voice.analyzing') }}
          </div>
        </div>
      </template>

      <!-- No mic (HTTP) -->
      <template v-else>
        <div class="w-16 h-16 rounded-full bg-muted flex items-center justify-center">
          <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-muted-foreground">
            <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
            <path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>
            <line x1="2" y1="2" x2="22" y2="22" stroke-width="2"/>
          </svg>
        </div>
        <div class="text-center space-y-1">
          <p class="text-sm font-medium">{{ t('voice.no_mic_title') }}</p>
          <p class="text-xs text-muted-foreground max-w-xs">{{ t('voice.no_mic_hint') }}</p>
        </div>
      </template>

      <p v-if="error" class="text-sm text-destructive text-center">{{ error }}</p>

      <!-- Text input -->
      <div v-if="state === 'idle'" class="w-full space-y-2">
        <UiButton v-if="speech.isSupported && !showManual" variant="outline" class="w-full" @click="showManual = true">
          {{ t('voice.type_instead') }}
        </UiButton>
        <div v-if="showManual || !speech.isSupported" class="space-y-2">
          <UiTextarea v-model="manualInput" :placeholder="t('voice.type_placeholder')" :rows="4" />
          <UiButton class="w-full" :disabled="!manualInput.trim()" @click="submitManual">{{ t('voice.analyze') }}</UiButton>
        </div>
      </div>
    </div>

    <!-- Reviewing draft -->
    <div v-else-if="state === 'reviewing'" class="px-4 py-4 space-y-4 overflow-y-auto flex-1">
      <div class="rounded-xl bg-muted px-4 py-3">
        <p class="text-xs text-muted-foreground mb-1">{{ t('voice.transcript_label') }}</p>
        <p class="text-sm leading-relaxed">"{{ transcript }}"</p>
      </div>

      <div v-if="!hasDraft" class="text-center py-8">
        <p class="text-4xl mb-2">🤔</p>
        <p class="font-medium mb-1">{{ t('voice.nothing_recognized') }}</p>
        <p class="text-sm text-muted-foreground mb-4">{{ t('voice.nothing_recognized_hint') }}</p>
        <UiButton @click="reset">{{ t('common.try_again') }}</UiButton>
      </div>

      <!-- Projects -->
      <div v-if="draft?.projects?.length">
        <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">{{ t('voice.label_projects') }} ({{ draft.projects.length }})</p>
        <div class="space-y-2">
          <div v-for="(p, i) in draft.projects" :key="i" class="rounded-xl border bg-card p-3 space-y-2">
            <div class="flex items-center justify-between">
              <UiBadge variant="info">{{ t('voice.badge_project') }}</UiBadge>
              <UiButton size="icon-sm" variant="ghost" class="text-destructive h-7 w-7" @click="removeProject(i)">✕</UiButton>
            </div>
            <UiInput v-model="p.name" :placeholder="t('project.name')" @change="renameProject(i)" />
          </div>
        </div>
      </div>

      <!-- Tasks -->
      <div v-if="draft?.tasks?.length">
        <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">{{ t('voice.label_tasks') }} ({{ draft.tasks.length }})</p>
        <div class="space-y-2">
          <div v-for="(dt, i) in draft.tasks" :key="i" class="rounded-xl border bg-card p-3 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <select
                v-model="dt.projectName"
                class="flex-1 h-8 rounded-lg border border-input bg-secondary px-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
              >
                <option value="">{{ t('projects.inbox') }}</option>
                <option v-for="opt in allProjectOptions" :key="opt" :value="opt">{{ opt }}</option>
              </select>
              <UiButton size="icon-sm" variant="ghost" class="text-destructive h-7 w-7 flex-shrink-0" @click="removeTask(i)">✕</UiButton>
            </div>
            <UiInput v-model="dt.title" :placeholder="t('task.title_placeholder')" />
            <div class="flex gap-2">
              <UiInput v-model="dt.dueDate" type="date" class="flex-1" />
              <select v-model="dt.priority" class="flex-1 h-10 rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none">
                <option value="low">{{ t('task.priorities.low') }}</option>
                <option value="medium">{{ t('task.priorities.medium') }}</option>
                <option value="high">{{ t('task.priorities.high') }}</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      <!-- Routines -->
      <div v-if="draft?.routines?.length">
        <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">{{ t('voice.label_routines') }} ({{ draft.routines.length }})</p>
        <div class="space-y-2">
          <div v-for="(r, i) in draft.routines" :key="i" class="rounded-xl border bg-card p-3 space-y-2">
            <div class="flex items-center justify-between">
              <UiBadge variant="success">{{ r.repeatDays.join(', ') }}{{ r.preferredTime ? ` · ${t(`routine.times.${r.preferredTime}`)}` : '' }}</UiBadge>
              <UiButton size="icon-sm" variant="ghost" class="text-destructive h-7 w-7" @click="removeRoutine(i)">✕</UiButton>
            </div>
            <UiInput v-model="r.title" :placeholder="t('routine.title_placeholder')" />
          </div>
        </div>
      </div>

      <!-- People -->
      <div v-if="draft?.people?.length">
        <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">{{ t('voice.label_people') }} ({{ draft.people.length }})</p>
        <div class="space-y-2">
          <div v-for="(person, i) in draft.people" :key="i" class="rounded-xl border bg-card p-3 space-y-2">
            <div class="flex items-center justify-between">
              <UiBadge variant="outline">{{ t(`people.relationships.${person.relationship || 'other'}`) }}</UiBadge>
              <UiButton size="icon-sm" variant="ghost" class="text-destructive h-7 w-7" @click="removePerson(i)">✕</UiButton>
            </div>
            <UiInput v-model="person.name" :placeholder="t('people.name')" />
            <UiInput v-if="person.company !== undefined" v-model="person.company" :placeholder="t('people.company')" />
          </div>
        </div>
      </div>

      <!-- Notes -->
      <div v-if="draft?.notes?.length">
        <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">{{ t('voice.label_notes') }} ({{ draft.notes.length }})</p>
        <div class="space-y-2">
          <div v-for="(note, i) in draft.notes" :key="i" class="rounded-xl border bg-card p-3 space-y-2">
            <div class="flex items-center justify-between">
              <UiBadge variant="secondary">{{ t(`library.types.${note.type}`) }}</UiBadge>
              <UiButton size="icon-sm" variant="ghost" class="text-destructive h-7 w-7" @click="removeNote(i)">✕</UiButton>
            </div>
            <UiTextarea v-model="note.content" :rows="2" :placeholder="t('library.write_placeholder')" />
          </div>
        </div>
      </div>

      <!-- Money -->
      <div v-if="draft?.expenses?.length">
        <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">{{ t('voice.label_money') }} ({{ draft.expenses.length }})</p>
        <div class="space-y-2">
          <div v-for="(ex, i) in draft.expenses" :key="i" class="rounded-xl border bg-card p-3 space-y-2">
            <div class="flex items-center justify-between">
              <UiBadge :variant="ex.kind === 'income' ? 'success' : 'warning'">
                {{ ex.kind === 'income' ? t('voice.badge_income') : t('voice.badge_expense') }}
              </UiBadge>
              <UiButton size="icon-sm" variant="ghost" class="text-destructive h-7 w-7" @click="removeExpense(i)">✕</UiButton>
            </div>
            <div class="flex gap-2">
              <UiInput
                :model-value="expenseAmounts[i] ?? ''"
                inputmode="decimal"
                class="flex-1"
                :placeholder="t('finance.amount')"
                @update:model-value="setExpenseAmount(i, $event)"
              />
              <select v-model="ex.categoryName" class="flex-1 h-10 rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none">
                <option value="">{{ t('finance.pick_category') }}</option>
                <option v-for="opt in expenseCategoryOptions(ex.kind)" :key="opt" :value="opt">{{ opt }}</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      <div v-if="hasDraft" class="flex gap-3 pt-2 pb-2">
        <UiButton variant="outline" class="flex-1" @click="cancel">{{ t('common.cancel') }}</UiButton>
        <UiButton class="flex-1" @click="saveAll">{{ t('voice.save_all') }}</UiButton>
      </div>
    </div>

    <!-- Saving -->
    <div v-else-if="state === 'saving'" class="flex flex-col items-center justify-center gap-4 py-16 flex-1">
      <div class="spinner" style="width:36px;height:36px;border-width:3px" />
      <p class="text-muted-foreground">{{ t('voice.saving') }}</p>
    </div>

    <!-- Done -->
    <div v-else-if="state === 'done'" class="flex flex-col items-center justify-center gap-4 py-16 flex-1">
      <span class="text-5xl">✅</span>
      <p class="font-medium">{{ t('voice.saved') }}</p>
      <UiButton variant="ghost" size="sm" @click="emit('done')">{{ t('common.done') }}</UiButton>
    </div>

  </div>
</template>
