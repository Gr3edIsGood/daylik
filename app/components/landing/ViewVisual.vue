<script setup lang="ts">
import { useIntersectionObserver } from '@vueuse/core'

// Decorative miniatures of the three project views for the landing page. No text
// and no data, so screen readers skip them and the card copy carries the meaning.
// Each one takes a step once it is seen, and another on every mouse visit.
const props = withDefaults(defineProps<{ kind: 'flow' | 'path' | 'board'; delay?: number }>(), { delay: 0 })

const step = ref(0)
function advance() {
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) step.value++
}

const root = ref<HTMLElement | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
const { stop } = useIntersectionObserver(root, ([seen]) => {
  if (!seen?.isIntersecting) return
  stop()
  timer = setTimeout(advance, props.delay)
}, { threshold: 0.8 })
onBeforeUnmount(() => clearTimeout(timer))

function onEnter(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  // Already on its way: a visit before the first step takes its place.
  stop()
  clearTimeout(timer)
  advance()
}

// Flow: the top bar is finished and leaves, the rest move up. The fifth place is
// out of sight, where a finished bar turns into the next one at the bottom.
const flowPlace = (bar: number) => (((bar - step.value) % 5) + 5) % 5

// Path: walked stones behind, the current one under your feet, the rest ahead.
const pathAt = computed(() => 1 + (step.value % 4))

// Board: the active card visits the columns and lands under the cards already there.
const COLUMN_CARDS = [1, 1, 2]
const boardAt = computed(() => step.value % 3)
</script>

<template>
  <div ref="root" class="h-[132px] rounded-2xl border border-border bg-background p-3.5" aria-hidden="true" @pointerenter="onEnter">
    <div v-if="props.kind === 'flow'" class="flow">
      <div v-for="(_, bar) in 5" :key="bar" class="bar" :class="`place-${flowPlace(bar)}`" />
    </div>

    <div v-else-if="props.kind === 'path'" class="path">
      <span class="halo" :style="{ transform: `translateY(${pathAt * 21}px)` }" />
      <span
        v-for="(_, i) in 5"
        :key="i"
        class="stone"
        :class="{ done: i <= pathAt }"
        :style="{ transform: `translateY(${i * 21}px) scale(${i === pathAt ? 1.6 : 1})` }"
      />
    </div>

    <div v-else class="board">
      <div v-for="(cards, i) in COLUMN_CARDS" :key="i" class="flex flex-1 flex-col gap-[7px]">
        <div class="h-[9px] w-[60%] rounded-full bg-input" />
        <div v-for="n in cards" :key="n" class="h-[9px] rounded-full bg-input" />
      </div>
      <div
        class="active-card"
        :style="{ transform: `translate(calc(${boardAt} * (100% + 8px)), ${(COLUMN_CARDS[boardAt]! + 1) * 16}px)` }"
      />
    </div>
  </div>
</template>

<style scoped>
/* ── Flow ── widths shrink downwards: now on top, later below. */
.flow { position: relative; height: 74px; margin-top: 14px; }
.bar {
  position: absolute;
  inset: 0 0 auto;
  height: 14px;
  background: var(--input);
  transition:
    transform 500ms var(--ease-in-out) 120ms,
    clip-path 500ms var(--ease-in-out) 120ms,
    background-color 500ms ease 120ms,
    opacity 300ms var(--ease-out) 120ms;
}
.place-0 { clip-path: inset(0 12% 0 0 round 99px); background: color-mix(in oklab, var(--primary) 60%, transparent); }
.place-1 { clip-path: inset(2.5px 30% 2.5px 0 round 99px); transform: translateY(21px); }
.place-2 { clip-path: inset(2.5px 46% 2.5px 0 round 99px); transform: translateY(40px); }
.place-3 { clip-path: inset(2.5px 56% 2.5px 0 round 99px); transform: translateY(59px); opacity: 0.6; }
/* Fades where it stands, then waits below for its turn. */
.place-4 {
  clip-path: inset(2.5px 56% 2.5px 0 round 99px);
  transform: translateY(78px);
  opacity: 0;
  transition: opacity 200ms var(--ease-out), transform 0s 200ms, clip-path 0s 200ms, background-color 0s 200ms;
}

/* ── Path ── */
.path { position: relative; width: 28px; height: 102px; margin: 0 auto; }
.stone, .halo { position: absolute; border-radius: 50%; }
.stone {
  left: 7.5px;
  top: 2.5px;
  width: 13px;
  height: 13px;
  border: 2px solid var(--input);
  background: var(--background);
  transition: transform 500ms var(--ease-in-out), background-color 300ms ease 200ms, border-color 300ms ease 200ms;
}
.stone.done { border-color: var(--primary); background: var(--primary); }
.halo {
  left: 0;
  top: -5px;
  width: 28px;
  height: 28px;
  background: color-mix(in oklab, var(--primary) 15%, transparent);
  transition: transform 500ms var(--ease-in-out);
}

/* ── Board ── */
.board { position: relative; display: flex; gap: 8px; height: 100%; }
.active-card {
  position: absolute;
  left: 0;
  top: 0;
  width: calc((100% - 16px) / 3);
  height: 9px;
  border-radius: 99px;
  background: color-mix(in oklab, var(--primary) 60%, transparent);
  transition: transform 600ms var(--ease-in-out);
}
</style>
