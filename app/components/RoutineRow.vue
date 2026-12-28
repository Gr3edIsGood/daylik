<script setup lang="ts">
import { useRoutinesStore } from '~/stores/routines'
import { localDateKey } from '~/lib/money'
import { ALL_DAYS, type Routine } from '~/types'

const props = defineProps<{ routine: Routine }>()
const emit = defineEmits<{ edit: []; toggle: [] }>()

const { t } = useI18n()
const weekdays = useWeekdayLabels()
const store = useRoutinesStore()

/** "Каждый день", "Будни", "Выходные" or a list of weekdays. */
const days = computed(() => {
  const set = ALL_DAYS.filter(day => props.routine.repeatDays.includes(day))
  const key = set.join()
  if (set.length === 7) return t('routine.preset_everyday')
  if (key === 'mon,tue,wed,thu,fri') return t('routine.preset_weekdays')
  if (key === 'sat,sun') return t('routine.preset_weekends')
  return set.map(day => weekdays.value[day]).join(', ')
})

const time = computed(() => (props.routine.preferredTime ? t(`today.slot.${props.routine.preferredTime}`) : ''))

const streak = computed(() => {
  const n = store.streakOn(props.routine.id, localDateKey())
  if (n < 2) return ''
  return t(props.routine.repeatDays.length === 7 ? 'today.streak_days' : 'today.streak_times', { n }, n)
})
</script>

<template>
  <li class="flex items-center gap-4">
    <button type="button" class="min-w-0 flex-1 py-3 text-left" @click="emit('edit')">
      <span class="block [overflow-wrap:anywhere]" :class="routine.active ? '' : 'text-muted-foreground'">{{ routine.title }}</span>
      <span class="mt-0.5 block text-xs text-muted-foreground">
        {{ [days, time, routine.active ? streak : ''].filter(Boolean).join(' · ') }}
      </span>
    </button>
    <UiSwitch :model-value="routine.active" :aria-label="routine.title" @update:model-value="emit('toggle')" />
  </li>
</template>
