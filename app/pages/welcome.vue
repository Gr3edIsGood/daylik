<script setup lang="ts">
import { LEGAL_PUBLISHED } from '#shared/legal'
import { PLUS_API, PLUS_LIMITS, type PlusPublicResponse } from '#shared/plus'

definePageMeta({ layout: false })   // marketing page: none of the app chrome

const { t, locale, setLocale } = useI18n()
const { data: plus } = useFetch<PlusPublicResponse>(PLUS_API.public.path, { lazy: true })
const plusEnabled = computed(() => plus.value?.enabled === true)
const trialDays = PLUS_LIMITS.trialMs / (24 * 60 * 60 * 1000)

// `scroll-behavior` and the canonical URL live on elements no page markup can
// reach, so the anchor navigation below needs useHead to stay smooth.
useHead({
  title: computed(() => `Daylik — ${t('landing.footer_tagline')}`),
  htmlAttrs: { class: 'motion-safe:scroll-smooth' },
  link: [{ rel: 'canonical', href: 'https://dayliker.com/welcome' }],
})

const navLinks = computed(() => [
  { href: '#why',   label: t('landing.nav_why') },
  { href: '#views', label: t('landing.nav_views') },
  { href: '#how',   label: t('landing.nav_how') },
  ...(plusEnabled.value ? [{ href: '#plus', label: 'Daylik+' }] : []),
])

const reasons = computed(() => [
  { title: t('landing.why_one_title'),      body: t('landing.why_one_body') },
  { title: t('landing.why_together_title'), body: t('landing.why_together_body') },
])

// View names come from the in-app labels so marketing and product never drift.
const views = computed(() => [
  { kind: 'flow'  as const, title: t('board.view.flow'),  body: t('landing.views_flow_body') },
  { kind: 'path'  as const, title: t('board.view.path'),  body: t('landing.views_path_body') },
  { kind: 'board' as const, title: t('board.view.board'), body: t('landing.views_board_body') },
])

const steps = computed(() => [
  { title: t('landing.how_1_title'), body: t('landing.how_1_body') },
  { title: t('landing.how_2_title'), body: t('landing.how_2_body') },
  { title: t('landing.how_3_title'), body: t('landing.how_3_body') },
])

const plusItems = computed(() => [
  t('landing.plus_item_assistant', { count: PLUS_LIMITS.assistantTurns }),
  t('landing.plus_item_backups'),
])
</script>

<template>
  <div class="min-h-screen bg-background text-foreground">
    <!-- ── Header ─────────────────────────────────────────────────────────── -->
    <!-- 900px is the app-wide desktop threshold (useIsDesktop), so the landing
         switches to a single column at the same width. -->
    <header class="sticky top-0 z-20 border-b border-border bg-background">
      <div class="wrap flex h-16 items-center gap-7">
        <a href="#top" class="text-xl font-semibold tracking-[-0.02em]">daylik</a>

        <nav class="ml-auto hidden gap-6 min-[900px]:flex">
          <a
            v-for="link in navLinks"
            :key="link.href"
            :href="link.href"
            class="text-muted-foreground transition-colors hover:text-foreground"
          >{{ link.label }}</a>
        </nav>

        <div class="ml-auto flex min-[900px]:ml-0">
          <button
            v-for="code in (['ru', 'en'] as const)"
            :key="code"
            class="min-h-11 min-w-11 uppercase transition-colors"
            :class="locale === code ? 'font-semibold' : 'text-muted-foreground hover:text-foreground'"
            :aria-pressed="locale === code"
            @click="setLocale(code)"
          >{{ code }}</button>
        </div>

        <!-- Hidden on phones: brand + language + full label do not fit on a
             360px row, and the same button sits right below in the hero. -->
        <UiButton as-child variant="outline" class="hidden min-[900px]:inline-flex">
          <NuxtLink to="/auth">{{ t('landing.cta_open') }}</NuxtLink>
        </UiButton>
      </div>
    </header>

    <main id="top">
      <!-- ── Hero ─────────────────────────────────────────────────────────── -->
      <div class="wrap grid items-start gap-12 pb-16 pt-12 min-[900px]:grid-cols-[minmax(0,1fr)_300px] min-[900px]:gap-20 min-[900px]:pb-24 min-[900px]:pt-20">
        <div>
          <h1 class="rise text-balance text-[clamp(2.5rem,6vw,4.5rem)] font-semibold leading-[1.02] tracking-[-0.03em]">
            {{ t('landing.hero_title') }}
          </h1>
          <p class="rise mt-6 max-w-[46ch] text-pretty text-xl leading-normal text-muted-foreground">
            {{ t('landing.hero_lead') }}
          </p>
          <div class="rise mt-8">
            <UiButton as-child class="h-12 px-6">
              <NuxtLink to="/auth?mode=register">{{ t('landing.cta_try') }}</NuxtLink>
            </UiButton>
            <p class="mt-5 text-xs text-muted-foreground">{{ t('landing.hero_note') }}</p>
          </div>
        </div>

        <LandingTodayPhone class="rise" />
      </div>

      <!-- ── Why ──────────────────────────────────────────────────────────── -->
      <section id="why" class="section border-t border-border">
        <div class="wrap">
          <LandingSectionIntro :title="t('landing.why_title')" :lead="t('landing.why_lead')" />
          <dl class="rows mt-10 border-t border-border">
            <div v-for="reason in reasons" :key="reason.title" class="grid gap-x-12 gap-y-1 py-6 min-[900px]:grid-cols-[300px_minmax(0,1fr)]">
              <dt class="font-semibold">{{ reason.title }}</dt>
              <dd class="max-w-[60ch] text-pretty text-muted-foreground">{{ reason.body }}</dd>
            </div>
          </dl>
        </div>
      </section>

      <!-- ── Three views ──────────────────────────────────────────────────── -->
      <section id="views" class="section bg-secondary">
        <div class="wrap">
          <LandingSectionIntro :title="t('landing.views_title')" :lead="t('landing.views_lead')" />
          <div class="mt-10 grid gap-10 min-[900px]:grid-cols-3">
            <div v-for="(view, i) in views" :key="view.kind">
              <LandingViewVisual :kind="view.kind" :delay="200 + i * 400" />
              <h3 class="section-title mt-4">{{ view.title }}</h3>
              <p class="mt-1 max-w-[60ch] text-pretty text-muted-foreground">{{ view.body }}</p>
            </div>
          </div>
        </div>
      </section>

      <!-- ── How it works ─────────────────────────────────────────────────── -->
      <section id="how" class="section">
        <div class="wrap">
          <LandingSectionIntro :title="t('landing.how_title')" />
          <ol class="mt-10 grid max-w-[680px] gap-8">
            <li v-for="(step, i) in steps" :key="step.title" class="grid grid-cols-[40px_minmax(0,1fr)]">
              <span class="font-semibold text-muted-foreground">{{ i + 1 }}</span>
              <div>
                <h3 class="section-title">{{ step.title }}</h3>
                <p class="mt-1 text-pretty text-muted-foreground">{{ step.body }}</p>
              </div>
            </li>
          </ol>
        </div>
      </section>

      <!-- ── Free vs Daylik+ ──────────────────────────────────────────────── -->
      <section id="plus" class="section border-t border-border">
        <div class="wrap grid gap-12 min-[900px]:grid-cols-2 min-[900px]:gap-20">
          <div>
            <h2 class="text-title font-semibold">{{ t('landing.plus_free_title') }}</h2>
            <p class="mt-3 max-w-[60ch] text-pretty text-muted-foreground">{{ t('landing.plus_free_body') }}</p>
            <UiButton as-child variant="outline" class="mt-6">
              <NuxtLink to="/auth">{{ t('landing.cta_open') }}</NuxtLink>
            </UiButton>
          </div>
          <div v-if="plusEnabled">
            <h2 class="text-title font-semibold">Daylik+</h2>
            <p class="mt-3 font-semibold">{{ t('landing.plus_price', PLUS_LIMITS.monthlyPrices) }}</p>
            <ul class="rows mt-3">
              <li v-for="item in plusItems" :key="item" class="py-3">{{ item }}</li>
            </ul>
            <p class="mt-3 max-w-[60ch] text-muted-foreground">{{ t('landing.plus_note', { days: trialDays }) }}</p>
          </div>
        </div>
      </section>
    </main>

    <!-- ── Footer ───────────────────────────────────────────────────────────── -->
    <footer class="border-t border-border py-8 text-muted-foreground">
      <div class="wrap flex flex-wrap items-center gap-x-5 gap-y-2">
        <span class="font-semibold text-foreground">daylik</span>
        <span>{{ t('landing.footer_tagline') }}</span>
        <NuxtLink to="/licenses" class="transition-colors hover:text-foreground min-[900px]:ml-auto">{{ t('landing.footer_licenses') }}</NuxtLink>
        <template v-if="LEGAL_PUBLISHED">
          <NuxtLink to="/terms" class="transition-colors hover:text-foreground">{{ t('legal.terms.title') }}</NuxtLink>
          <NuxtLink to="/privacy" class="transition-colors hover:text-foreground">{{ t('legal.privacy.title') }}</NuxtLink>
          <NuxtLink to="/refunds" class="transition-colors hover:text-foreground">{{ t('legal.refunds.title') }}</NuxtLink>
        </template>
        <NuxtLink to="/auth" class="text-foreground underline underline-offset-4">{{ t('landing.cta_open') }}</NuxtLink>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.wrap { width: 100%; max-width: 1080px; margin: 0 auto; padding-left: 20px; padding-right: 20px; }
.section { scroll-margin-top: 64px; padding: 56px 0; }
@media (min-width: 900px) {
  .wrap { padding-left: 28px; padding-right: 28px; }
  .section { padding: 88px 0; }
}

/* The first screen arrives in reading order; the button works from the first frame. */
@media (prefers-reduced-motion: no-preference) {
  .rise { animation: rise 500ms var(--ease-out) backwards; }
  p.rise { animation-delay: 60ms; }
  div.rise { animation-delay: 120ms; }
  .phone.rise { animation-delay: 180ms; }
}
@keyframes rise { from { opacity: 0; transform: translateY(12px); } }
</style>
