<script setup lang="ts">
import { Trash2 } from '@lucide/vue'
import { RepeatDaySchema, type DraftAction, type TaskChanges } from '#shared/assistant'
import { parseAmountInput } from '~/lib/money'
import { useFinanceStore } from '~/stores/finance'
import { useProjectsStore } from '~/stores/projects'

/**
 * One proposed action in the assistant draft (VoiceCapture). Edits go out as
 * patches; the draft in useAssistant stays the single source of truth. Required
 * text fields never patch an empty value: the draft is sent back to the server
 * every turn and must stay valid against the shared schema.
 */

const props = defineProps<{
  action:        DraftAction
  selected:      boolean
  /** A create the model proposed after this conversation had saved something: it waits for the user's tick. */
  unconfirmed?:  boolean
  /**
   * The model returned this card under the id of a create whose reply was lost. `false`: it is
   * a new object unless the user says otherwise; `true`: the user said it is an edit of that create.
   */
  retry?:        boolean
  /** create_project actions in the same draft, so a task can point at them. */
  draftProjects: { id: string; name: string }[]
  disabled?:     boolean
}>()

const emit = defineEmits<{
  toggle: []
  remove: []
  update: [patch: Partial<DraftAction>]
  keep:   []
}>()

const { t, locale } = useI18n()
const projectsStore = useProjectsStore()
const financeStore  = useFinanceStore()
const { categoryLabel, accountLabel } = useFinanceLabels()
const { money } = useCurrency()

const DAYS = RepeatDaySchema.options
const SELECT_CLASS = 'h-10 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'
const LABEL_CLASS = 'mb-1 block text-xs text-muted-foreground'

function patch(p: Partial<DraftAction>) {
  emit('update', p)
}

function value(e: Event): string {
  return (e.target as HTMLInputElement | HTMLSelectElement).value
}

// ── Required text fields ─────────────────────────────────────────────────────
// Clearing one keeps the last non-empty value in the draft; on blur the input
// is re-rendered so it shows what will actually be saved.
const resetKey = ref(0)

function setText(field: 'title' | 'name' | 'content', raw: string | number) {
  const text = String(raw)
  if (text.trim()) patch({ [field]: text } as Partial<DraftAction>)
}

function restoreIfEmpty(e: Event) {
  if (!value(e).trim()) resetKey.value++
}

// ── Labels ───────────────────────────────────────────────────────────────────
const typeLabel = computed(() => {
  switch (props.action.type) {
    case 'create_note':     return t(`library.types.${props.action.kind}`)
    case 'add_transaction': return t(`finance.kinds.${props.action.kind}`)
    default:                return t(`voice.types.${props.action.type}`)
  }
})

const typeVariant = computed(() => {
  switch (props.action.type) {
    case 'create_project':  return 'info'
    case 'create_routine':  return 'success'
    case 'create_contact':  return 'outline'
    case 'create_note':     return 'secondary'
    case 'add_transaction': return props.action.kind === 'income' ? 'success' : 'warning'
    case 'update_task':     return 'purple'
    default:                return 'default'
  }
})

const dayLabels = useWeekdayLabels()

function minutesText(m: number): string {
  if (m % 1440 === 0) return t('voice.unit_day', { n: m / 1440 })
  if (m % 60 === 0) return t('voice.unit_hour', { n: m / 60 })
  return t('voice.unit_min', { n: m })
}

function remindersText(mins: number[]): string {
  const list = mins.map(m => (m === 0 ? t('voice.remind_on_time') : t('task.reminder_label', { time: minutesText(m) })))
  return t('voice.remind', { list: list.join(', ') })
}

function projectName(id: string | null): string {
  if (!id) return t('projects.inbox')
  return props.draftProjects.find(p => p.id === id)?.name
    ?? projectsStore.items.find(p => p.id === id)?.name
    ?? '—'
}

// ── create_task ──────────────────────────────────────────────────────────────
const projectOptions = computed(() => {
  const options = [
    ...props.draftProjects,
    ...projectsStore.items
      .filter(p => p.sharePermission !== 'view' && !isInbox(p))
      .map(p => ({ id: p.id, name: p.name })),
  ]
  // Keep a reference the server already accepted selectable even if it falls outside the filter.
  const current = props.action.type === 'create_task' ? props.action.projectId : null
  if (current && !options.some(o => o.id === current)) options.push({ id: current, name: projectName(current) })
  return options
})

// ── update_task ──────────────────────────────────────────────────────────────
interface ChangeRow { key: keyof TaskChanges; label: string; text: string }

const changeRows = computed<ChangeRow[]>(() => {
  if (props.action.type !== 'update_task') return []
  const c = props.action.changes
  const rows: ChangeRow[] = []
  if (c.title !== undefined) rows.push({ key: 'title', label: t('task.title'), text: c.title })
  if (c.dueTime !== undefined) rows.push({ key: 'dueTime', label: t('task.due_time'), text: c.dueTime ?? t('voice.cleared') })
  if (c.priority !== undefined) rows.push({ key: 'priority', label: t('task.priority'), text: t(`task.priorities.${c.priority}`) })
  if (c.status !== undefined) rows.push({ key: 'status', label: t('task.status'), text: t(`task.statuses.${c.status}`) })
  if (c.projectId !== undefined) rows.push({ key: 'projectId', label: t('task.project'), text: projectName(c.projectId) })
  return rows
})

function setChangeDate(raw: string) {
  if (props.action.type !== 'update_task') return
  patch({ changes: { ...props.action.changes, dueDate: raw || null } })
}

// ── create_routine ───────────────────────────────────────────────────────────
function toggleDay(day: typeof DAYS[number]) {
  if (props.action.type !== 'create_routine') return
  const on = new Set(props.action.repeatDays)
  if (on.has(day)) on.delete(day)
  else on.add(day)
  if (!on.size) return // a routine needs at least one day
  patch({ repeatDays: DAYS.filter(d => on.has(d)) })
}

// ── add_transaction ──────────────────────────────────────────────────────────
// The amount keeps its own text buffer: re-deriving it from amountMinor on every
// keystroke would turn "12," into "12" and eat the separator mid-typing.
const MAX_MINOR = 100_000_000_000

function minorToText(minor: number): string {
  const whole = Math.floor(minor / 100)
  const fraction = minor % 100
  if (!fraction) return String(whole)
  return `${whole}${locale.value === 'en' ? '.' : ','}${String(fraction).padStart(2, '0')}`
}

const amountText = ref(props.action.type === 'add_transaction' ? minorToText(props.action.amountMinor) : '')
const amountInvalid = ref(false)

watch(() => (props.action.type === 'add_transaction' ? props.action.amountMinor : null), (minor) => {
  // A new turn changed the amount: show it, unless the buffer already means the same.
  if (minor === null || parseAmountInput(amountText.value) === minor) return
  amountText.value = minorToText(minor)
  amountInvalid.value = false
})

function setAmount(raw: string | number) {
  amountText.value = String(raw)
  const minor = parseAmountInput(amountText.value)
  amountInvalid.value = !minor || minor > MAX_MINOR
  if (!amountInvalid.value) patch({ amountMinor: minor! })
}

const categoryOptions = computed(() => {
  if (props.action.type !== 'add_transaction') return []
  return props.action.kind === 'income' ? financeStore.incomeCategories : financeStore.expenseCategories
})

const activeAccounts = computed(() => financeStore.accounts.filter(a => !a.archived))
const showAccount = computed(() =>
  props.action.type === 'add_transaction' && (activeAccounts.value.length > 1 || !props.action.accountId))
</script>

<template>
  <article
    class="rounded-2xl border bg-card p-3"
    :class="selected ? 'border-border' : 'border-dashed border-border'"
  >
    <fieldset :disabled="disabled" class="min-w-0 space-y-2">
      <!-- Header: include checkbox · type · remove -->
      <div class="-my-1 -ml-1 flex items-center gap-1">
        <label class="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-accent">
          <input
            type="checkbox"
            class="size-5 cursor-pointer accent-primary"
            :checked="selected"
            :aria-label="t('voice.include', { item: typeLabel })"
            @change="emit('toggle')"
          >
        </label>
        <UiBadge :variant="typeVariant">{{ typeLabel }}</UiBadge>
        <span class="flex-1" />
        <UiButton
          variant="ghost"
          size="icon"
          class="shrink-0 rounded-full text-muted-foreground hover:text-destructive"
          :aria-label="t('voice.remove')"
          @click="emit('remove')"
        >
          <Trash2 aria-hidden="true" />
        </UiButton>
      </div>

      <p v-if="unconfirmed && !selected" class="text-xs text-muted-foreground">
        {{ t('voice.unconfirmed') }}
      </p>

      <div v-if="retry !== undefined" class="space-y-1">
        <p class="text-xs text-muted-foreground">{{ t(retry ? 'voice.retry_update' : 'voice.retry_new') }}</p>
        <UiButton variant="outline" size="sm" class="h-10" @click="emit('keep')">
          {{ t(retry ? 'voice.retry_create' : 'voice.retry_keep') }}
        </UiButton>
      </div>

      <div class="space-y-2" :class="{ 'opacity-60': !selected }">
        <!-- Project -->
        <template v-if="action.type === 'create_project'">
          <UiInput
            :key="`name-${resetKey}`"
            :model-value="action.name"
            maxlength="120"
            :placeholder="t('project.name')"
            :aria-label="t('project.name')"
            @update:model-value="setText('name', $event)"
            @blur="restoreIfEmpty"
          />
        </template>

        <!-- Task -->
        <template v-else-if="action.type === 'create_task'">
          <UiInput
            :key="`title-${resetKey}`"
            :model-value="action.title"
            maxlength="300"
            :placeholder="t('task.title_placeholder')"
            :aria-label="t('task.title')"
            @update:model-value="setText('title', $event)"
            @blur="restoreIfEmpty"
          />
          <div class="grid grid-cols-2 gap-2">
            <label class="col-span-2 min-w-0">
              <span :class="LABEL_CLASS">{{ t('task.project') }}</span>
              <select
                :class="SELECT_CLASS"
                :value="action.projectId ?? ''"
                @change="patch({ projectId: value($event) || null })"
              >
                <option value="">{{ t('projects.inbox') }}</option>
                <option v-for="p in projectOptions" :key="p.id" :value="p.id">{{ p.name }}</option>
              </select>
            </label>
            <label class="min-w-0">
              <span :class="LABEL_CLASS">{{ t('task.due_date') }}</span>
              <UiInput
                type="date"
                :model-value="action.dueDate ?? ''"
                @update:model-value="patch({ dueDate: String($event) || null })"
              />
            </label>
            <label class="min-w-0">
              <span :class="LABEL_CLASS">{{ t('task.due_time') }}</span>
              <UiInput
                type="time"
                :model-value="action.dueTime ?? ''"
                @update:model-value="patch({ dueTime: String($event) || null })"
              />
            </label>
            <label class="col-span-2 min-w-0">
              <span :class="LABEL_CLASS">{{ t('task.priority') }}</span>
              <select
                :class="SELECT_CLASS"
                :value="action.priority"
                @change="patch({ priority: value($event) as typeof action.priority })"
              >
                <option v-for="p in (['low', 'medium', 'high'] as const)" :key="p" :value="p">{{ t(`task.priorities.${p}`) }}</option>
              </select>
            </label>
          </div>
          <p v-if="action.notifyMins.length" class="text-xs text-muted-foreground">
            {{ remindersText(action.notifyMins) }}
          </p>
        </template>

        <!-- Task change -->
        <template v-else-if="action.type === 'update_task'">
          <p class="text-base break-words">{{ t('voice.update_title', { title: action.taskTitle }) }}</p>
          <label v-if="action.changes.dueDate !== undefined" class="block">
            <span :class="LABEL_CLASS">{{ t('task.due_date') }}</span>
            <UiInput
              type="date"
              :model-value="action.changes.dueDate ?? ''"
              @update:model-value="setChangeDate(String($event))"
            />
            <span v-if="action.changes.dueDate === null" class="mt-1 block text-xs text-muted-foreground">{{ t('voice.cleared') }}</span>
          </label>
          <dl v-if="changeRows.length" class="space-y-1 text-base">
            <div v-for="row in changeRows" :key="row.key" class="flex gap-2">
              <dt class="shrink-0 text-muted-foreground">{{ row.label }}:</dt>
              <dd class="min-w-0 break-words">{{ row.text }}</dd>
            </div>
          </dl>
        </template>

        <!-- Routine -->
        <template v-else-if="action.type === 'create_routine'">
          <UiInput
            :key="`title-${resetKey}`"
            :model-value="action.title"
            maxlength="200"
            :placeholder="t('routine.title_placeholder')"
            :aria-label="t('routine.title')"
            @update:model-value="setText('title', $event)"
            @blur="restoreIfEmpty"
          />
          <div role="group" :aria-label="t('routine.days')" class="grid grid-cols-7 gap-1">
            <button
              v-for="d in DAYS"
              :key="d"
              type="button"
              class="press-subtle h-10 min-w-0 rounded-xl border text-xs"
              :class="action.repeatDays.includes(d) ? 'bg-foreground text-background border-foreground' : 'border-input bg-background text-muted-foreground'"
              :aria-pressed="action.repeatDays.includes(d)"
              @click="toggleDay(d)"
            >
              {{ dayLabels[d] }}
            </button>
          </div>
          <p v-if="action.preferredTime || action.notifyTimes.length" class="text-xs text-muted-foreground">
            <template v-if="action.preferredTime">{{ t('routine.time') }}: {{ t(`routine.times.${action.preferredTime}`) }}</template>
            <template v-if="action.preferredTime && action.notifyTimes.length"> · </template>
            <template v-if="action.notifyTimes.length">{{ t('routine.notify_at') }} {{ action.notifyTimes.join(', ') }}</template>
          </p>
        </template>

        <!-- Contact -->
        <template v-else-if="action.type === 'create_contact'">
          <UiInput
            :key="`name-${resetKey}`"
            :model-value="action.name"
            maxlength="120"
            :placeholder="t('people.full_name_placeholder')"
            :aria-label="t('people.name')"
            @update:model-value="setText('name', $event)"
            @blur="restoreIfEmpty"
          />
          <label class="block">
            <span :class="LABEL_CLASS">{{ t('people.relationship') }}</span>
            <select
              :class="SELECT_CLASS"
              :value="action.relationship"
              @change="patch({ relationship: value($event) as typeof action.relationship })"
            >
              <option v-for="r in (['friend', 'family', 'colleague', 'client', 'mentor', 'other'] as const)" :key="r" :value="r">
                {{ t(`people.relationships.${r}`) }}
              </option>
            </select>
          </label>
          <p v-if="action.company" class="text-xs text-muted-foreground">{{ t('people.company') }}: {{ action.company }}</p>
        </template>

        <!-- Note -->
        <template v-else-if="action.type === 'create_note'">
          <p v-if="action.title" class="text-base break-words">{{ action.title }}</p>
          <UiTextarea
            :key="`content-${resetKey}`"
            :model-value="action.content"
            maxlength="5000"
            class="min-h-16"
            :rows="3"
            :placeholder="t('library.write_placeholder')"
            :aria-label="t('library.content')"
            @update:model-value="setText('content', $event)"
            @blur="restoreIfEmpty"
          />
        </template>

        <!-- Money -->
        <template v-else-if="action.type === 'add_transaction'">
          <div class="grid grid-cols-2 gap-2">
            <label class="min-w-0">
              <span :class="LABEL_CLASS">{{ t('finance.amount') }}</span>
              <UiInput
                :model-value="amountText"
                inputmode="decimal"
                autocomplete="off"
                :aria-invalid="amountInvalid"
                :class="{ 'border-destructive': amountInvalid }"
                @update:model-value="setAmount"
              />
            </label>
            <label class="min-w-0">
              <span :class="LABEL_CLASS">{{ t('finance.date') }}</span>
              <UiInput
                type="date"
                :model-value="action.date"
                @update:model-value="String($event) && patch({ date: String($event) })"
              />
            </label>
            <p v-if="amountInvalid" class="col-span-2 text-xs text-destructive" role="alert">
              {{ t('voice.amount_invalid', { amount: money(action.amountMinor) }) }}
            </p>
            <label class="col-span-2 min-w-0">
              <span :class="LABEL_CLASS">{{ t('finance.category') }}</span>
              <select
                :class="SELECT_CLASS"
                :value="action.categoryId ?? ''"
                @change="patch({ categoryId: value($event) || null })"
              >
                <option value="">{{ t('voice.no_category') }}</option>
                <option v-for="c in categoryOptions" :key="c.id" :value="c.id">{{ categoryLabel(c) }}</option>
              </select>
            </label>
            <label v-if="showAccount" class="col-span-2 min-w-0">
              <span :class="LABEL_CLASS">{{ t('finance.account') }}</span>
              <select
                :class="[SELECT_CLASS, { 'border-destructive': !action.accountId }]"
                :value="action.accountId ?? ''"
                @change="patch({ accountId: value($event) || null })"
              >
                <option value="" disabled>{{ t('voice.pick_account') }}</option>
                <option v-for="a in activeAccounts" :key="a.id" :value="a.id">{{ accountLabel(a) }}</option>
              </select>
            </label>
          </div>
          <p v-if="action.note" class="text-xs text-muted-foreground break-words">{{ t('finance.note') }}: {{ action.note }}</p>
        </template>
      </div>
    </fieldset>
  </article>
</template>
