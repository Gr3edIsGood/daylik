<script setup lang="ts">
import { Mic, Plus, Settings } from '@lucide/vue'
import type { DayEntry } from '~/composables/useToday'
import type { Routine } from '~/types'

// The Today screen on sample data, built from the app's own rows.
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

function toggle(entry: DayEntry) {
  if (!doneKeys.value.delete(entry.key)) doneKeys.value.add(entry.key)
}
</script>

<template>
  <div class="phone" role="group" :aria-label="`Daylik — ${t('nav.today')}`">
    <div class="screen">
      <div class="flex min-h-0 flex-1 flex-col px-5 pt-3.5">
        <div class="flex min-h-11 flex-none items-center gap-3">
          <p class="section-title min-w-0 flex-1">{{ dateLabel }}</p>
          <p class="flex-none text-muted-foreground">{{ t('today.progress', { done: doneKeys.size, total: entries.length }) }}</p>
          <span class="-mr-2.5 grid size-11 flex-none place-items-center text-muted-foreground" aria-hidden="true"><Settings :size="20" /></span>
        </div>

        <div class="mt-4 min-h-0 flex-1 overflow-clip">
          <ol>
            <TodayEntryRow
              v-for="entry in passed"
              :key="entry.key"
              :entry="entry"
              past
              @toggle="toggle(entry)"
            />
            <li class="mark" aria-hidden="true"><span class="mark-time">{{ CLOCK }}</span><span class="mark-line" /></li>
            <TodayEntryRow
              v-for="entry in upcoming"
              :key="entry.key"
              :entry="entry"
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
</style>
