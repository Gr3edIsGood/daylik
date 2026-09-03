<script setup lang="ts">
// Decorative miniatures of the three project views for the landing page.
// Purely presentational: no text, no data, so screen readers skip them and the
// surrounding card copy carries the meaning.
const props = defineProps<{ kind: 'flow' | 'path' | 'board' }>()

// Flow: widths shrink downwards so the eye reads "now on top, later below".
const flowBars = [
  { width: '88%', class: 'h-3.5 bg-primary/60' },
  { width: '70%', class: 'h-[9px] bg-input' },
  { width: '54%', class: 'h-[9px] bg-input' },
  { width: '44%', class: 'h-[9px] bg-input opacity-60' },
]

// Path: walked stones behind, the current (enlarged) step under your feet, rest ahead.
const pathStones = [
  { done: true },
  { done: true },
  { done: true, current: true },
  { done: false },
  { done: false },
]

// Board: three status columns, the middle one holding the single active card.
const boardColumns = [
  { cards: 2, hi: false },
  { cards: 1, hi: true },
  { cards: 2, hi: false },
]
</script>

<template>
  <div class="h-[132px] rounded-[14px] border border-border bg-secondary p-3.5" aria-hidden="true">
    <div v-if="props.kind === 'flow'" class="flex h-full flex-col justify-center gap-2.5">
      <div
        v-for="(bar, i) in flowBars"
        :key="i"
        class="rounded-full"
        :class="bar.class"
        :style="{ width: bar.width }"
      />
    </div>

    <div v-else-if="props.kind === 'path'" class="flex h-full flex-col items-center justify-center gap-2.5">
      <span
        v-for="(stone, i) in pathStones"
        :key="i"
        class="rounded-full border-2"
        :class="[
          stone.done ? 'border-primary bg-primary' : 'border-input',
          stone.current ? 'size-[22px] ring-[5px] ring-primary/15' : 'size-[13px]',
        ]"
      />
    </div>

    <div v-else class="flex h-full gap-2">
      <div v-for="(col, i) in boardColumns" :key="i" class="flex flex-1 flex-col gap-[7px]">
        <div class="h-[9px] w-[60%] rounded-full bg-input" />
        <div
          v-for="n in col.cards"
          :key="n"
          class="h-[9px] rounded-full"
          :class="col.hi ? 'bg-primary/60' : 'bg-input'"
        />
      </div>
    </div>
  </div>
</template>
