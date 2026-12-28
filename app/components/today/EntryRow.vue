<script setup lang="ts">
import type { DayEntry } from '~/composables/useToday'

// A line of the day: time on the left, the entry on the right, and between them
// the day line itself, filled in up to the current minute.
defineProps<{ entry: DayEntry; past?: boolean; late?: boolean; current?: boolean }>()
const emit = defineEmits<{ toggle: []; open: [] }>()
</script>

<template>
  <li class="entry" :class="{ past }">
    <div class="time" :class="{ late }">{{ entry.time }}</div>
    <div class="body">
      <UiCheckMark
        :done="entry.done"
        :label="entry.title"
        :round="!!entry.routine"
        :disabled="entry.locked"
        @toggle="emit('toggle')"
      />
      <component
        :is="entry.task ? 'button' : 'div'"
        class="text"
        :type="entry.task ? 'button' : undefined"
        @click="entry.task ? emit('open') : emit('toggle')"
      >
        <span class="title" :class="{ done: entry.done, current }">{{ entry.title }}</span>
        <span v-if="entry.note" class="note">{{ entry.note }}</span>
      </component>
    </div>
  </li>
</template>

<style scoped>
.entry { display: grid; grid-template-columns: 64px minmax(0, 1fr); }
.time { padding-top: 13px; font-size: var(--text-xs); line-height: 22px; color: var(--muted-foreground); }
.time.late { color: var(--destructive); }
.body {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  min-width: 0;
  padding-left: 6px;
  border-left: 2px solid var(--border);
}
.past .body { border-left-color: var(--foreground); }
.text {
  flex: 1;
  min-width: 0;
  padding: 13px 0;
  text-align: left;
  cursor: pointer;
  border-bottom: 1px solid var(--border);
}
.entry:last-child .text { border-bottom-color: transparent; }
.title { display: block; line-height: 22px; overflow-wrap: anywhere; }
.title.done { color: var(--muted-foreground); }
.title.current { font-weight: 600; }
.note { display: block; margin-top: 2px; font-size: var(--text-xs); line-height: 18px; color: var(--muted-foreground); overflow-wrap: anywhere; }
</style>
