<script setup lang="ts">
import type { Routine } from '~/types'
import { ALL_DAYS, DAY_LABELS } from '~/types'

const props = defineProps<{ routine: Routine }>()
const emit = defineEmits<{ click: []; toggle: [] }>()
const { t } = useI18n()

const timeLabel = computed(() => {
  const time = props.routine.preferredTime
  if (!time) return t('routine.times.any')
  const key = `routine.times.${time}` as const
  return t(key) || time
})
</script>

<template>
  <div
    class="flex items-center gap-[13px] px-[15px] py-[14px] bg-card rounded-[15px] border border-border cursor-pointer"
    :class="!routine.active ? 'opacity-70' : ''"
    @click="emit('click')"
  >
    <div class="flex-1 min-w-0">
      <div class="flex items-center gap-2">
        <span class="text-[15px] font-semibold">{{ routine.title }}</span>
      </div>
      <!-- Day pills + time -->
      <div class="flex items-center gap-[10px] mt-[7px]">
        <!-- Day dots -->
        <div class="flex gap-1">
          <span
            v-for="day in ALL_DAYS"
            :key="day"
            class="w-[19px] h-[19px] rounded-full text-[10px] font-bold grid place-items-center"
            :class="routine.repeatDays.includes(day)
              ? (routine.active ? 'text-primary' : 'text-muted-foreground')
              : 'opacity-40 text-muted-foreground'"
            :style="routine.repeatDays.includes(day) && routine.active
              ? 'background: var(--d-accent-soft)'
              : routine.repeatDays.includes(day)
                ? 'background: var(--border)'
                : 'background: transparent'"
          >{{ DAY_LABELS[day]?.[0] ?? day[0].toUpperCase() }}</span>
        </div>
        <span class="text-[11.5px] text-muted-foreground font-semibold">
          {{ timeLabel }}
        </span>
      </div>
    </div>

    <!-- Toggle switch -->
    <button
      class="rounded-full transition-all flex-none"
      :style="{
        width: '46px', height: '28px', padding: '3px',
        background: routine.active ? 'var(--primary)' : 'var(--border)',
        display: 'flex', justifyContent: routine.active ? 'flex-end' : 'flex-start',
        transition: 'background .2s'
      }"
      @click.stop="emit('toggle')"
    >
      <span
        class="rounded-full bg-white"
        style="width: 22px; height: 22px; box-shadow: 0 1px 3px rgba(0,0,0,.25); transition: all .2s"
      />
    </button>
  </div>
</template>
