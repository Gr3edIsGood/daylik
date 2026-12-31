<script setup lang="ts">
import type { Routine, TaskPriority, RepeatDay } from '~/types'
import { ALL_DAYS } from '~/types'
import { useRoutinesStore } from '~/stores/routines'
import { useUndo }          from '~/composables/useUndo'

const props = defineProps<{ show: boolean; routine?: Routine | null }>()
const emit  = defineEmits<{ close: []; saved: [Routine] }>()
const store = useRoutinesStore()
const undo  = useUndo()
const { t } = useI18n()
const weekdays = useWeekdayLabels()

const form = reactive({
  title: '', category: '',
  repeatDays: [...ALL_DAYS] as RepeatDay[],
  preferredTime: '', priority: 'medium' as TaskPriority, active: true,
  notifyTimes: [] as string[],
})

watch(() => props.show, (v) => {
  if (!v) return
  if (props.routine) {
    const times = props.routine.notifyTimes?.length
      ? [...props.routine.notifyTimes]
      : (props.routine.notifyAt ? [props.routine.notifyAt] : [])
    Object.assign(form, {
      title: props.routine.title, category: props.routine.category,
      repeatDays: [...props.routine.repeatDays], preferredTime: props.routine.preferredTime || '',
      priority: props.routine.priority, active: props.routine.active,
      notifyTimes: times,
    })
  } else {
    Object.assign(form, {
      title: '', category: '', repeatDays: [...ALL_DAYS],
      preferredTime: '', priority: 'medium', active: true,
      notifyTimes: [],
    })
  }
}, { immediate: true })

function toggleDay(day: RepeatDay) {
  const idx = form.repeatDays.indexOf(day)
  if (idx !== -1) form.repeatDays.splice(idx, 1)
  else form.repeatDays.push(day)
}

const WEEKDAYS:  RepeatDay[] = ['mon', 'tue', 'wed', 'thu', 'fri']
const WEEKENDS:  RepeatDay[] = ['sat', 'sun']
const EVERY_DAY: RepeatDay[] = [...ALL_DAYS]

interface DayPreset { label: string; days: RepeatDay[] }
const DAY_PRESETS = computed<DayPreset[]>(() => [
  { label: t('routine.preset_everyday'),  days: EVERY_DAY },
  { label: t('routine.preset_weekdays'),  days: WEEKDAYS  },
  { label: t('routine.preset_weekends'),  days: WEEKENDS  },
])

function isPresetActive(days: RepeatDay[]) {
  return days.length === form.repeatDays.length &&
    days.every(d => form.repeatDays.includes(d))
}

function applyPreset(days: RepeatDay[]) {
  form.repeatDays = [...days]
}

function addNotifyTime() { form.notifyTimes.push('09:00') }
function removeNotifyTime(idx: number) { form.notifyTimes.splice(idx, 1) }

interface PrioOpt { value: TaskPriority; active: string }
const PRIORITY_OPTIONS: PrioOpt[] = [
  { value: 'low',    active: 'bg-foreground text-background border-foreground' },
  { value: 'medium', active: 'bg-foreground text-background border-foreground' },
  { value: 'high',   active: 'bg-destructive/10 border-destructive/40 text-destructive' },
]

const TIME_OPTIONS = ['', 'morning', 'afternoon', 'evening', 'night'] as const

async function save() {
  if (!form.title.trim() || form.repeatDays.length === 0) return
  const notifyTimes = [...new Set(form.notifyTimes.filter(t => /^\d{2}:\d{2}$/.test(t)))].sort()
  let saved: Routine
  if (props.routine) {
    await store.update(props.routine.id, {
      title: form.title.trim(), category: form.category.trim() || 'General',
      repeatDays: [...form.repeatDays], preferredTime: form.preferredTime || undefined,
      notifyTimes, priority: form.priority, active: form.active,
    })
    saved = store.byId(props.routine.id)!
  } else {
    saved = await store.add({
      title: form.title.trim(), category: form.category.trim() || 'General',
      repeatDays: [...form.repeatDays], preferredTime: form.preferredTime || undefined,
      notifyTimes, priority: form.priority, active: form.active,
    })
  }
  emit('saved', saved)
  emit('close')
}

async function deleteRoutine() {
  if (!props.routine) return
  // Only close on success: the store rolled the list back on a failed delete.
  const result = await undo.track(
    'routine',
    () => store.remove(props.routine!.id),
    undoId => store.restore(undoId),
  )
  if (result) emit('close')
}
</script>

<template>
  <UiModal :title="routine ? t('routine.edit') : t('routine.new')" :show="show" @close="emit('close')">
    <div class="space-y-4">

      <!-- Title -->
      <UiInput
        v-model="form.title"
        :placeholder="t('routine.title_placeholder')"
        class="h-11 text-base"
        @keydown.enter="save"
      />

      <!-- Category -->
      <div>
        <label class="text-xs text-muted-foreground mb-1 block">{{ t('routine.category') }}</label>
        <UiInput v-model="form.category" :placeholder="t('routine.category_placeholder')" />
      </div>

      <!-- Repeat days — presets + individual pills -->
      <div>
        <label class="text-xs text-muted-foreground mb-2 block">{{ t('routine.days') }}</label>

        <!-- Preset quick-select -->
        <div class="flex gap-1.5 mb-2">
          <button
            v-for="preset in DAY_PRESETS"
            :key="preset.label"
            class="flex-1 h-8 rounded-xl text-xs font-semibold border transition-colors"
            :class="isPresetActive(preset.days)
              ? 'bg-foreground text-background border-foreground'
              : 'bg-secondary border-transparent text-secondary-foreground hover:bg-muted'"
            @click="applyPreset(preset.days)"
          >{{ preset.label }}</button>
        </div>

        <!-- Individual day toggles -->
        <div class="flex gap-1.5">
          <button
            v-for="day in ALL_DAYS"
            :key="day"
            class="flex-1 h-9 rounded-xl text-xs font-semibold border transition-colors"
            :class="form.repeatDays.includes(day)
              ? 'bg-foreground text-background border-foreground'
              : 'bg-secondary text-secondary-foreground border-transparent hover:bg-muted'"
            @click="toggleDay(day)"
          >{{ weekdays[day] }}</button>
        </div>
        <p v-if="form.repeatDays.length === 0" class="text-xs text-destructive mt-1">{{ t('routine.at_least_one_day') }}</p>
      </div>

      <!-- Preferred time — chip toggle -->
      <div>
        <label class="text-xs text-muted-foreground mb-2 block">{{ t('routine.time') }}</label>
        <div class="flex gap-1.5 flex-wrap">
          <button
            v-for="time in TIME_OPTIONS"
            :key="time"
            class="inline-flex items-center h-8 rounded-full px-3 text-xs border transition-colors"
            :class="form.preferredTime === time
              ? 'bg-foreground text-background border-foreground'
              : 'bg-secondary text-secondary-foreground border-transparent hover:bg-muted'"
            @click="form.preferredTime = time"
          >
            {{ t(`routine.times.${time || 'any'}`) }}
          </button>
        </div>
      </div>

      <!-- Priority — 3-chip toggle -->
      <div>
        <label class="text-xs text-muted-foreground mb-2 block">{{ t('routine.priority') }}</label>
        <div class="flex gap-2">
          <button
            v-for="p in PRIORITY_OPTIONS"
            :key="p.value"
            class="flex-1 inline-flex items-center justify-center gap-1.5 h-9 rounded-xl border text-xs font-semibold transition-colors"
            :class="form.priority === p.value
              ? p.active
              : 'bg-secondary border-transparent text-secondary-foreground hover:bg-muted'"
            @click="form.priority = p.value"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="currentColor" class="shrink-0">
              <path d="M4 5h2v14H4V5zm3 0h10l-2 7 2 7H7V5z"/>
            </svg>
            {{ t(`task.priorities.${p.value}`) }}
          </button>
        </div>
      </div>

      <!-- Reminders — HH:MM times -->
      <div>
        <label class="text-xs text-muted-foreground mb-1.5 block">{{ t('routine.reminders') }}</label>
        <div class="space-y-1.5">
          <div
            v-for="(_, idx) in form.notifyTimes"
            :key="idx"
            class="flex items-center gap-2"
          >
            <UiInput v-model="form.notifyTimes[idx]" type="time" class="flex-1" />
            <button
              class="shrink-0 text-base text-muted-foreground hover:text-destructive transition-colors px-1"
              @click="removeNotifyTime(idx)"
            >✕</button>
          </div>
          <button
            class="inline-flex items-center gap-1 rounded-full border border-dashed border-muted-foreground/40 px-2.5 py-1 text-xs text-muted-foreground hover:border-primary hover:text-primary transition-colors"
            @click="addNotifyTime"
          >
            + {{ t('routine.add_reminder_time') }}
          </button>
        </div>
        <p class="text-xs text-muted-foreground mt-1">{{ t('routine.reminders_hint') }}</p>
      </div>

    </div>

    <template #footer>
      <div class="flex items-center gap-2">
        <UiButton
          v-if="routine"
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive hover:bg-destructive/10"
          @click="deleteRoutine"
        >{{ t('common.delete') }}</UiButton>
        <UiButton
          size="sm"
          class="flex-1 h-10"
          :disabled="!form.title.trim() || form.repeatDays.length === 0"
          @click="save"
        >
          {{ routine ? t('common.save') : t('routine.add') }}
        </UiButton>
      </div>
    </template>
  </UiModal>
</template>
