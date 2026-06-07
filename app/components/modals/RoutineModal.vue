<script setup lang="ts">
import type { Routine, TaskPriority, RepeatDay } from '~/types'
import { ALL_DAYS, DAY_LABELS } from '~/types'
import { useRoutinesStore } from '~/stores/routines'

const props = defineProps<{ show: boolean; routine?: Routine | null }>()
const emit  = defineEmits<{ close: []; saved: [Routine] }>()
const store = useRoutinesStore()
const { t } = useI18n()

const form = reactive({
  title: '', category: '',
  repeatDays: [...ALL_DAYS] as RepeatDay[],
  preferredTime: '', notifyAt: '', priority: 'medium' as TaskPriority, active: true,
})

watch(() => props.show, (v) => {
  if (!v) return
  if (props.routine) {
    Object.assign(form, {
      title: props.routine.title, category: props.routine.category,
      repeatDays: [...props.routine.repeatDays], preferredTime: props.routine.preferredTime || '',
      notifyAt: props.routine.notifyAt || '',
      priority: props.routine.priority, active: props.routine.active,
    })
  } else {
    Object.assign(form, {
      title: '', category: '', repeatDays: [...ALL_DAYS],
      preferredTime: '', notifyAt: '', priority: 'medium', active: true,
    })
  }
}, { immediate: true })

function toggleDay(day: RepeatDay) {
  const idx = form.repeatDays.indexOf(day)
  if (idx !== -1) form.repeatDays.splice(idx, 1)
  else form.repeatDays.push(day)
}

async function save() {
  if (!form.title.trim() || form.repeatDays.length === 0) return
  let saved: Routine
  if (props.routine) {
    await store.update(props.routine.id, {
      title: form.title.trim(), category: form.category.trim() || 'General',
      repeatDays: [...form.repeatDays], preferredTime: form.preferredTime || undefined,
      notifyAt: form.notifyAt || undefined,
      priority: form.priority, active: form.active,
    })
    saved = store.byId(props.routine.id)!
  } else {
    saved = await store.add({
      title: form.title.trim(), category: form.category.trim() || 'General',
      repeatDays: [...form.repeatDays], preferredTime: form.preferredTime || undefined,
      notifyAt: form.notifyAt || undefined,
      priority: form.priority, active: form.active,
    })
  }
  emit('saved', saved)
  emit('close')
}

async function deleteRoutine() {
  if (props.routine) { await store.remove(props.routine.id); emit('close') }
}

const selectCls = 'h-10 w-full rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
</script>

<template>
  <UiModal :title="routine ? t('routine.edit') : t('routine.new')" :show="show" @close="emit('close')">
    <div class="space-y-3">
      <div>
        <label class="text-xs font-medium text-muted-foreground">{{ t('routine.title_label') }}</label>
        <UiInput v-model="form.title" :placeholder="t('routine.title_placeholder')" class="mt-1" @keydown.enter="save" />
      </div>

      <div>
        <label class="text-xs font-medium text-muted-foreground">{{ t('routine.category') }}</label>
        <UiInput v-model="form.category" :placeholder="t('routine.category_placeholder')" class="mt-1" />
      </div>

      <div>
        <label class="text-xs font-medium text-muted-foreground">{{ t('routine.days') }}</label>
        <div class="flex gap-1.5 mt-1">
          <button
            v-for="day in ALL_DAYS"
            :key="day"
            class="flex-1 h-9 rounded-lg text-xs font-semibold transition-colors"
            :class="form.repeatDays.includes(day)
              ? 'bg-primary text-white'
              : 'bg-secondary text-secondary-foreground hover:bg-muted'"
            @click="toggleDay(day)"
          >{{ DAY_LABELS[day] }}</button>
        </div>
        <p v-if="form.repeatDays.length === 0" class="text-xs text-destructive mt-1">{{ t('routine.at_least_one_day') }}</p>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="text-xs font-medium text-muted-foreground">{{ t('routine.time') }}</label>
          <select v-model="form.preferredTime" :class="selectCls + ' mt-1'">
            <option value="">{{ t('routine.times.any') }}</option>
            <option value="morning">{{ t('routine.times.morning') }}</option>
            <option value="afternoon">{{ t('routine.times.afternoon') }}</option>
            <option value="evening">{{ t('routine.times.evening') }}</option>
            <option value="night">{{ t('routine.times.night') }}</option>
          </select>
        </div>
        <div>
          <label class="text-xs font-medium text-muted-foreground">{{ t('routine.priority') }}</label>
          <select v-model="form.priority" :class="selectCls + ' mt-1'">
            <option value="low">{{ t('task.priorities.low') }}</option>
            <option value="medium">{{ t('task.priorities.medium') }}</option>
            <option value="high">{{ t('task.priorities.high') }}</option>
          </select>
        </div>
      </div>

      <!-- Notification time -->
      <div>
        <label class="text-xs font-medium text-muted-foreground">{{ t('routine.notify_at') }}</label>
        <div class="flex items-center gap-2 mt-1">
          <UiInput
            v-model="form.notifyAt"
            type="time"
            class="flex-1"
            :placeholder="t('routine.notify_at_placeholder')"
          />
          <button
            v-if="form.notifyAt"
            class="text-xs text-muted-foreground hover:text-foreground"
            @click="form.notifyAt = ''"
          >{{ t('common.cancel') }}</button>
        </div>
        <p class="text-xs text-muted-foreground mt-1">{{ t('routine.notify_at_hint') }}</p>
      </div>
    </div>

    <template #footer>
      <div class="flex items-center gap-2">
        <UiButton v-if="routine" variant="destructive" size="sm" @click="deleteRoutine">{{ t('common.delete') }}</UiButton>
        <div class="flex-1" />
        <UiButton variant="ghost" size="sm" @click="emit('close')">{{ t('common.cancel') }}</UiButton>
        <UiButton size="sm" :disabled="!form.title.trim() || form.repeatDays.length === 0" @click="save">
          {{ routine ? t('common.save') : t('routine.add') }}
        </UiButton>
      </div>
    </template>
  </UiModal>
</template>
