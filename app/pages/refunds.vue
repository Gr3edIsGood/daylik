<script setup lang="ts">
import { LEGAL_PUBLISHED } from '#shared/legal'
import { PLUS_API, type PlusPublicResponse } from '#shared/plus'

definePageMeta({ layout: false })

const { t, locale, setLocale } = useI18n()
useHead({
  title: computed(() => `${t('legal.refunds.title')} — Daylik`),
})
useLegalHead('/refunds')

const { data: plus } = useFetch<PlusPublicResponse>(PLUS_API.public.path, { lazy: true })
const providerLinks = computed(() => [
  { href: 'https://lava.top/wiki/finances/for-customer', label: t('legal.refunds.help') },
  { href: 'https://lava.top/docs/terms', label: t('legal.refunds.provider_terms') },
  { href: 'mailto:support@lava.top', label: t('legal.refunds.provider_support') },
])
const details = computed(() => [
  { label: t('legal.seller'), value: plus.value?.seller.name },
  { label: t('legal.inn'), value: plus.value?.seller.inn },
  { label: t('legal.support'), value: plus.value?.supportContact },
])
</script>

<template>
  <div class="min-h-screen bg-background text-foreground">
    <header class="sticky top-0 z-20 border-b border-border bg-background">
      <div class="mx-auto flex h-16 w-full max-w-[760px] items-center px-6">
        <NuxtLink to="/welcome" class="text-xl font-semibold tracking-[-0.02em]" :aria-label="t('legal.back')">daylik</NuxtLink>
        <div class="ml-auto flex" role="group" :aria-label="t('legal.language')">
          <button
            v-for="code in (['ru', 'en'] as const)"
            :key="code"
            class="min-h-11 min-w-11 uppercase transition-colors"
            :class="locale === code ? 'font-semibold' : 'text-muted-foreground hover:text-foreground'"
            :aria-pressed="locale === code"
            @click="setLocale(code)"
          >{{ code }}</button>
        </div>
      </div>
    </header>

    <main class="mx-auto w-full max-w-[760px] space-y-8 px-6 py-10 text-[15px] leading-[1.65]">
      <p v-if="!LEGAL_PUBLISHED" class="rounded-md border-2 border-destructive px-4 py-3 font-semibold text-destructive">{{ t('legal.draft') }}</p>
      <h1 class="text-title font-semibold">{{ t('legal.refunds.title') }}</h1>
      <p>{{ t('legal.refunds.cancel') }}</p>
      <p>{{ t('legal.refunds.request') }}</p>
      <p>{{ t('legal.refunds.fee') }}</p>
      <ul class="space-y-1">
        <li v-for="link in providerLinks" :key="link.href">
          <a :href="link.href" class="underline underline-offset-4" rel="noopener" target="_blank">{{ link.label }}</a>
        </li>
      </ul>
      <dl class="grid gap-x-4 gap-y-1 border-t border-border pt-6 text-sm min-[520px]:grid-cols-[auto_1fr]">
        <template v-for="item in details" :key="item.label">
          <dt class="text-muted-foreground">{{ item.label }}</dt>
          <dd class="break-words">{{ item.value ?? t('legal.missing') }}</dd>
        </template>
      </dl>
    </main>
  </div>
</template>
