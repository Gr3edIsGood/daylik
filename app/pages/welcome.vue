<script setup lang="ts">
import { Check, Sparkles, Mic, History, ArrowRight } from '@lucide/vue'

definePageMeta({ layout: false })   // marketing page: none of the app chrome

const { t, locale, setLocale } = useI18n()

// The landing renders outside the default layout, which is the only place that
// wires the persisted/system colour scheme — call it here or dark mode never
// reaches <html> for visitors who land here first.
useTheme()

// `scroll-behavior` and the canonical URL live on elements no page markup can
// reach, so the anchor navigation below needs useHead to stay smooth.
useHead({
  title: computed(() => `Daylik — ${t('landing.footer_tagline')}`),
  htmlAttrs: { class: 'scroll-smooth' },
  link: [{ rel: 'canonical', href: 'https://dayliker.com/welcome' }],
})

const navLinks = computed(() => [
  { href: '#why',   label: t('landing.nav_why') },
  { href: '#views', label: t('landing.nav_views') },
  { href: '#how',   label: t('landing.nav_how') },
  { href: '#plus',  label: t('landing.nav_plus') },
])

const whyCards = computed(() => [
  { icon: Sparkles, title: t('landing.why_one_title'),      body: t('landing.why_one_body') },
  { icon: Mic,      title: t('landing.why_talk_title'),     body: t('landing.why_talk_body') },
  { icon: History,  title: t('landing.why_together_title'), body: t('landing.why_together_body') },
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
  t('landing.plus_item_sync'),
  t('landing.plus_item_voice'),
  t('landing.plus_item_digest'),
])
</script>

<template>
  <div class="min-h-screen bg-background text-foreground">

    <!-- ── Header ─────────────────────────────────────────────────────────── -->
    <!-- 900px is the app-wide desktop threshold (globals.css / useIsDesktop),
         so the landing switches to a single column at the same width. -->
    <header class="sticky top-0 z-20 border-b border-border/60 bg-background/80 backdrop-blur-xl">
      <div class="mx-auto flex h-[70px] w-full max-w-[1080px] items-center gap-7 px-6 min-[900px]:px-7">
        <a href="#top" class="flex items-center gap-2.5 text-xl font-extrabold tracking-[-0.03em]">
          <span class="grid size-[30px] place-items-center rounded-[9px] bg-primary text-primary-foreground shadow-[var(--shadow-card)]">
            <Check :size="17" :stroke-width="3" />
          </span>
          Daylik
        </a>

        <nav class="ml-auto hidden gap-6 text-[14.5px] font-medium min-[900px]:flex">
          <a
            v-for="link in navLinks"
            :key="link.href"
            :href="link.href"
            class="text-muted-foreground transition-colors hover:text-foreground"
          >{{ link.label }}</a>
        </nav>

        <div class="ml-auto flex gap-1 rounded-xl border border-border bg-card p-1 min-[900px]:ml-0">
          <button
            class="rounded-lg px-2.5 py-1 text-sm font-medium transition-colors"
            :class="locale === 'en' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
            @click="setLocale('en')"
          >EN</button>
          <button
            class="rounded-lg px-2.5 py-1 text-sm font-medium transition-colors"
            :class="locale === 'ru' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
            @click="setLocale('ru')"
          >RU</button>
        </div>

        <!-- Hidden on phones: brand + language + full CTA label do not fit on a
             360px row, and the hero CTA sits right below the fold anyway. -->
        <UiButton as-child class="hidden rounded-xl px-4 text-[14.5px] min-[900px]:inline-flex">
          <NuxtLink to="/auth">{{ t('landing.cta_open') }}</NuxtLink>
        </UiButton>
      </div>
    </header>

    <main id="top">

      <!-- ── Hero ─────────────────────────────────────────────────────────── -->
      <div class="mx-auto grid w-full max-w-[1080px] items-center gap-11 px-6 pb-14 pt-12 min-[900px]:grid-cols-[1.05fr_0.95fr] min-[900px]:gap-14 min-[900px]:px-7 min-[900px]:pb-[92px] min-[900px]:pt-[84px]">
        <div>
          <p class="mb-4 text-[12.5px] font-bold uppercase tracking-[0.11em] text-primary">
            {{ t('landing.hero_eyebrow') }}
          </p>
          <h1 class="mb-5 text-balance text-[clamp(38px,5.4vw,62px)] font-extrabold leading-[1.03] tracking-[-0.035em]">
            {{ t('landing.hero_title') }}
          </h1>
          <p class="max-w-[35ch] text-pretty text-[18.5px] leading-[1.62] text-muted-foreground">
            {{ t('landing.hero_lead') }}
          </p>

          <div class="mt-8 flex flex-wrap items-center gap-3">
            <UiButton as-child size="lg" class="rounded-xl px-5 text-[14.5px]">
              <NuxtLink to="/auth">
                {{ t('landing.cta_try') }}
                <ArrowRight />
              </NuxtLink>
            </UiButton>
            <UiButton as-child variant="outline" size="lg" class="rounded-xl px-5 text-[14.5px] shadow-[var(--shadow-card)]">
              <a href="#why">{{ t('landing.cta_why') }}</a>
            </UiButton>
          </div>

          <p class="mt-[18px] text-[13px] leading-[1.6] text-muted-foreground">
            {{ t('landing.hero_note') }}
          </p>
        </div>

        <!-- Phone mock. The bezel is the one place with a literal colour: a
             device frame must stay black in both themes. -->
        <div class="mx-auto w-full max-w-[326px] rounded-[38px] bg-black p-[9px] shadow-[var(--shadow-card)]">
          <img
            src="/screenshots/today.png"
            :alt="`Daylik — ${t('nav.today')}`"
            width="430"
            height="900"
            loading="eager"
            decoding="async"
            class="block w-full rounded-[30px]"
          >
        </div>
      </div>

      <!-- ── Why ──────────────────────────────────────────────────────────── -->
      <section id="why" class="scroll-mt-[70px] py-16 min-[900px]:py-24">
        <div class="mx-auto w-full max-w-[1080px] px-6 min-[900px]:px-7">
          <LandingSectionIntro
            :eyebrow="t('landing.why_eyebrow')"
            :title="t('landing.why_title')"
            :lead="t('landing.why_lead')"
          />

          <div class="mt-10 grid gap-5 min-[900px]:grid-cols-3">
            <div
              v-for="card in whyCards"
              :key="card.title"
              class="rounded-[var(--radius-card)] border border-border bg-card p-6 shadow-[var(--shadow-card)]"
            >
              <span class="mb-4 grid size-[34px] place-items-center rounded-[11px] bg-primary/10 text-primary">
                <component :is="card.icon" :size="18" />
              </span>
              <h3 class="mb-1.5 text-[17px] font-bold tracking-[-0.01em]">{{ card.title }}</h3>
              <p class="text-pretty leading-[1.62] text-muted-foreground">{{ card.body }}</p>
            </div>
          </div>
        </div>
      </section>

      <!-- ── Three views ──────────────────────────────────────────────────── -->
      <section id="views" class="scroll-mt-[70px] border-y border-border bg-secondary py-16 min-[900px]:py-24">
        <div class="mx-auto w-full max-w-[1080px] px-6 min-[900px]:px-7">
          <LandingSectionIntro
            :eyebrow="t('landing.views_eyebrow')"
            :title="t('landing.views_title')"
            :lead="t('landing.views_lead')"
          />

          <div class="mt-9 grid gap-5 min-[900px]:grid-cols-3">
            <div
              v-for="view in views"
              :key="view.kind"
              class="rounded-[var(--radius-card)] border border-border bg-card p-6 shadow-[var(--shadow-card)]"
            >
              <LandingViewVisual :kind="view.kind" class="mb-[18px]" />
              <h3 class="mb-1.5 text-[17px] font-bold tracking-[-0.01em]">{{ view.title }}</h3>
              <p class="text-pretty leading-[1.62] text-muted-foreground">{{ view.body }}</p>
            </div>
          </div>
        </div>
      </section>

      <!-- ── How it works ─────────────────────────────────────────────────── -->
      <section id="how" class="scroll-mt-[70px] py-16 min-[900px]:py-24">
        <div class="mx-auto w-full max-w-[760px] px-6 min-[900px]:px-7">
          <LandingSectionIntro
            :eyebrow="t('landing.how_eyebrow')"
            :title="t('landing.how_title')"
          />

          <ol class="mt-8 grid gap-[22px]">
            <li v-for="(step, i) in steps" :key="step.title" class="flex items-start gap-[18px]">
              <span class="grid size-[29px] flex-none place-items-center rounded-full border border-input bg-card text-[13px] font-bold text-muted-foreground">
                {{ i + 1 }}
              </span>
              <div>
                <h3 class="mb-1.5 text-[17px] font-bold tracking-[-0.01em]">{{ step.title }}</h3>
                <p class="text-pretty leading-[1.62] text-muted-foreground">{{ step.body }}</p>
              </div>
            </li>
          </ol>
        </div>
      </section>

      <!-- ── Free vs Daylik+ ──────────────────────────────────────────────── -->
      <section id="plus" class="scroll-mt-[70px] pb-16 min-[900px]:pb-24">
        <div class="mx-auto w-full max-w-[1080px] px-6 min-[900px]:px-7">
          <div class="grid items-start gap-8 rounded-[var(--radius-card)] border border-border bg-card p-7 shadow-[var(--shadow-card)] min-[900px]:grid-cols-2 min-[900px]:gap-[34px] min-[900px]:p-9">
            <div>
              <h3 class="mb-2.5 text-xl font-bold tracking-[-0.02em]">{{ t('landing.plus_free_title') }}</h3>
              <p class="text-pretty text-[14.5px] leading-[1.62] text-muted-foreground">
                {{ t('landing.plus_free_body') }}
              </p>
              <UiButton as-child variant="outline" class="mt-5 rounded-xl px-4 text-[14.5px]">
                <NuxtLink to="/auth">{{ t('landing.cta_open') }}</NuxtLink>
              </UiButton>
            </div>

            <div>
              <p class="mb-3 text-[15px] font-semibold">{{ t('landing.plus_price') }}</p>
              <ul class="list-disc space-y-2 pl-5 text-[14.5px] leading-[1.5] text-muted-foreground">
                <li v-for="item in plusItems" :key="item">{{ item }}</li>
              </ul>
              <p class="mt-3.5 text-[13px] leading-[1.6] text-muted-foreground">{{ t('landing.plus_note') }}</p>
            </div>
          </div>
        </div>
      </section>
    </main>

    <!-- ── Footer ───────────────────────────────────────────────────────────── -->
    <footer class="border-t border-border pb-14 pt-8 text-[13.5px] text-muted-foreground">
      <div class="mx-auto flex w-full max-w-[1080px] flex-wrap items-center gap-5 px-6 min-[900px]:px-7">
        <span class="font-bold tracking-[-0.02em] text-foreground">Daylik</span>
        <span>{{ t('landing.footer_tagline') }}</span>
        <NuxtLink to="/licenses" class="transition-colors hover:text-foreground min-[900px]:ml-auto">
          {{ t('landing.footer_licenses') }}
        </NuxtLink>
        <NuxtLink to="/auth" class="text-primary transition-colors hover:text-foreground">
          {{ t('landing.cta_open') }}
        </NuxtLink>
      </div>
    </footer>
  </div>
</template>
