<script setup lang="ts">
import { useIntersectionObserver } from '@vueuse/core'
import { Mic, Plus, Settings } from '@lucide/vue'
import type { DayEntry } from '~/composables/useToday'
import type { Routine } from '~/types'

// The Today screen on sample data, built from the app's own rows. It finishes one
// entry by itself to show the idea, then it is the visitor's to play with.
const { t, locale } = useI18n()

const CLOCK = '13:40'

const dateLabel = computed(() => {
  const label = new Date().toLocaleDateString(locale.value === 'ru' ? 'ru-RU' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric' })
  return label.charAt(0).toUpperCase() + label.slice(1)
})

function habit(id: string, title: string): Routine {
  return { id, title, category: '', repeatDays: [], priority: 'medium', active: true, createdAt: '', updatedAt: '' }
}

const doneKeys = ref(new Set(['warmup', 'parcel']))
/** What "now" offers, first to last. */
const order = ref(['script', 'warmup', 'english', 'parcel', 'countertop', 'call'])

const entries = computed(() => {
  const entry = (key: string, title: string, at: string, note = '', routine = false): DayEntry => ({
    key, title, note, at,
    time:    routine ? t('today.slot.morning') : at,
    done:    doneKeys.value.has(key),
    locked:  false,
    routine: routine ? habit(key, title) : undefined,
  })
  const important = t('today.important')
  return [
    entry('warmup',     t('landing.demo.warmup'),     '09:00', t('today.streak_days', { n: 12 }, 12), true),
    entry('english',    t('landing.demo.english'),    '09:00', t('today.streak_times', { n: 4 }, 4), true),
    entry('parcel',     t('landing.demo.parcel'),     '10:00'),
    entry('countertop', t('landing.demo.countertop'), '12:00', `${t('landing.demo.kitchen')} · ${important}`),
    entry('script',     t('landing.demo.script'),     '15:30', `${t('landing.demo.channel')} · ${important}`),
    entry('call',       t('landing.demo.call'),       '19:00'),
  ]
})
const passed   = computed(() => entries.value.filter(e => e.at <= CLOCK))
const upcoming = computed(() => entries.value.filter(e => e.at > CLOCK))

const queue   = computed(() => order.value.filter(key => !doneKeys.value.has(key)))
const current = computed(() => entries.value.find(e => e.key === queue.value[0]) ?? null)
const currentNote = computed(() => {
  const entry = current.value
  if (!entry) return ''
  return [entry.note, entry.routine ? entry.time : t('today.until', { time: entry.time })].filter(Boolean).join(' · ')
})

function toggle(entry: DayEntry) {
  stopDemo()
  if (!doneKeys.value.delete(entry.key)) doneKeys.value.add(entry.key)
}

let finishFrom = 0
function finish(entry: DayEntry) {
  // A double tap must not finish the entry that has just replaced the first one.
  if (performance.now() < finishFrom) return
  toggle(entry)
}

function postpone(entry: DayEntry) {
  stopDemo()
  order.value = [...order.value.filter(key => key !== entry.key), entry.key]
}

// ── Swapping the current entry ───────────────────────────────────────────────
const screenEl   = ref<HTMLElement | null>(null)
const headlineEl = ref<HTMLElement | null>(null)
const actionsEl  = ref<HTMLElement | null>(null)
const dayEl      = ref<HTMLElement | null>(null)
let running: Animation[] = []

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

// The new text rises into place; the buttons and the day slide to where its height puts them.
watch(() => current.value?.key, async (key) => {
  finishFrom = performance.now() + 400

  const before = new Map<HTMLElement, number>()
  for (const el of [actionsEl.value, dayEl.value]) {
    if (el) before.set(el, el.getBoundingClientRect().top)
  }

  await nextTick()
  running.forEach(animation => animation.cancel())
  running = []
  const screen   = screenEl.value
  const headline = headlineEl.value
  if (!screen || !headline) return

  const still  = reducedMotion()
  const easing = getComputedStyle(screen).getPropertyValue('--ease-out').trim()
  const rise   = still ? 0 : key ? 8 : 12
  Array.from(headline.children).forEach((el, i) => {
    running.push(el.animate(
      [{ opacity: 0, transform: `translateY(${rise}px)` }, { opacity: 1, transform: 'none' }],
      { duration: key ? 180 : 300, delay: key ? 0 : i * 60, easing, fill: 'backwards' },
    ))
  })
  if (still) return

  // The screen is drawn scaled down, and transforms inside it are in its own pixels.
  const scale = screen.getBoundingClientRect().width / screen.offsetWidth
  for (const [el, top] of before) {
    const shift = el.isConnected ? (top - el.getBoundingClientRect().top) / scale : 0
    if (Math.abs(shift) < 1) continue
    running.push(el.animate([{ transform: `translateY(${shift}px)` }, { transform: 'none' }], { duration: 200, easing }))
  }
})

// ── The demo step ────────────────────────────────────────────────────────────
let demoTimer: ReturnType<typeof setTimeout> | undefined

const { stop: stopWatching } = useIntersectionObserver(screenEl, ([seen]) => {
  if (!seen?.isIntersecting) return
  stopWatching()
  if (!reducedMotion()) demoTimer = setTimeout(pressDone, 1400)
}, { threshold: 0.4 })

function stopDemo() {
  stopWatching()
  clearTimeout(demoTimer)
}
onBeforeUnmount(stopDemo)

function pressDone() {
  const pressed = { transform: 'translateY(var(--btn-press-depth))', boxShadow: '0 0 0 0 var(--primary-press)' }
  actionsEl.value?.firstElementChild?.animate(
    [{}, { ...pressed, offset: 0.35 }, { ...pressed, offset: 0.6 }, {}],
    { duration: 320, easing: 'ease' },
  )
  demoTimer = setTimeout(() => { if (current.value) toggle(current.value) }, 180)
}
</script>

<template>
  <div class="phone" role="group" :aria-label="`Daylik — ${t('nav.today')}`">
    <div ref="screenEl" class="screen">
      <div class="flex min-h-0 flex-1 flex-col px-5 pt-3.5">
        <div class="flex min-h-11 flex-none items-center gap-3">
          <p class="section-title min-w-0 flex-1">{{ dateLabel }}</p>
          <p class="flex-none text-muted-foreground">{{ t('today.progress', { done: doneKeys.size, total: entries.length }) }}</p>
          <span class="-mr-2.5 grid size-11 flex-none place-items-center text-muted-foreground" aria-hidden="true"><Settings :size="20" /></span>
        </div>

        <div class="flex-none pb-[30px] pt-[22px]">
          <div ref="headlineEl">
            <p class="text-balance text-title font-semibold">{{ current ? current.title : t('today.all_done') }}</p>
            <p class="mt-2 text-muted-foreground">
              {{ current ? currentNote : t('today.all_done_hint', { done: doneKeys.size, total: entries.length }) }}
            </p>
          </div>
          <div v-if="current" ref="actionsEl" class="mt-[18px] flex items-center gap-5">
            <UiButton class="h-11 px-[22px]" @click="finish(current)">{{ t('board.act.finish') }}</UiButton>
            <button v-if="queue.length > 1" type="button" class="later" @click="postpone(current)">{{ t('today.later') }}</button>
          </div>
        </div>

        <div class="min-h-0 flex-1 overflow-clip">
          <ol ref="dayEl">
            <TodayEntryRow
              v-for="entry in passed"
              :key="entry.key"
              :entry="entry"
              past
              :current="entry.key === current?.key"
              @toggle="toggle(entry)"
            />
            <li class="mark" aria-hidden="true"><span class="mark-time">{{ CLOCK }}</span><span class="mark-line" /></li>
            <TodayEntryRow
              v-for="entry in upcoming"
              :key="entry.key"
              :entry="entry"
              :current="entry.key === current?.key"
              @toggle="toggle(entry)"
            />
          </ol>
        </div>
      </div>

      <!-- The rest of the screen is scenery -->
      <div class="flex-none" aria-hidden="true">
        <div class="mx-3 my-2 flex h-[52px] items-center gap-1 rounded-2xl bg-secondary px-1 text-primary">
          <span class="grid size-11 place-items-center"><Plus :size="22" /></span>
          <span class="flex-1 text-muted-foreground">{{ t('composer.placeholder') }}</span>
          <span class="grid size-11 place-items-center"><Mic :size="22" /></span>
        </div>
        <div class="tabs">
          <span class="tab active">{{ t('nav.today') }}</span>
          <span class="tab">{{ t('nav.projects') }}</span>
          <span class="tab">{{ t('nav.routines') }}</span>
          <span class="tab">{{ t('nav.finance') }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* A 390×844 phone drawn --drawn px wide, plus the border. */
.phone {
  --drawn: 298;
  width: calc(var(--drawn) * 1px + 2px);
  height: calc(var(--drawn) * 844 / 390 * 1px + 2px);
  overflow: clip;
  border: 1px solid var(--border);
  border-radius: var(--radius-3xl);
  background: var(--background);
}
.screen {
  display: flex;
  flex-direction: column;
  width: 390px;
  height: 844px;
  transform: scale(calc(var(--drawn) / 390));
  transform-origin: 0 0;
}

/* The narrowest phones leave 280px between the page gutters. */
@media (max-width: 339px) {
  .phone { --drawn: 278; }
}

.later { min-height: 44px; color: var(--muted-foreground); transition: color 150ms ease; }

.mark { display: grid; grid-template-columns: 64px 1fr; height: 20px; }
.mark-time { font-size: var(--text-xs); line-height: 20px; font-weight: 600; color: var(--primary); }
.mark-line { position: relative; border-left: 2px solid var(--foreground); }
.mark-line::after {
  content: "";
  position: absolute;
  left: -6px;
  top: 5px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--primary);
}

.tabs { display: flex; border-top: 1px solid var(--border); }
.tab {
  flex: 1 0 auto;
  display: grid;
  place-items: center;
  min-height: 50px;
  font-size: var(--text-xs);
  color: var(--muted-foreground);
}
.tab.active { color: var(--foreground); font-weight: 600; box-shadow: inset 0 2px 0 var(--foreground); }

@media (hover: hover) and (pointer: fine) {
  .later:hover { color: var(--foreground); }
}
</style>
