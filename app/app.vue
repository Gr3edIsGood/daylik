<script setup lang="ts">
const { t, locale } = useI18n()

// Crawler-facing tags are baked into the static shell (nuxt.config `app.head`)
// because this app is client-rendered. The only thing worth doing at runtime is
// keeping the user-visible title/description in sync with the active locale.
useHead({
  htmlAttrs: { lang: () => locale.value },
})

useSeoMeta({
  title:         () => t('seo.title'),
  description:   () => t('seo.description'),
  ogTitle:       () => t('seo.title'),
  ogDescription: () => t('seo.description'),
  ogLocale:      () => (locale.value === 'ru' ? 'ru_RU' : 'en_US'),
})
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
