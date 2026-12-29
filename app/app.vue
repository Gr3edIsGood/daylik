<script setup lang="ts">
const { t, locale } = useI18n()
// Applies the saved or system colour scheme on every route, with or without a layout.
const { isDark } = useTheme()

// Crawler-facing tags are baked into the static shell (nuxt.config `app.head`)
// because this app is client-rendered. The only thing worth doing at runtime is
// keeping the user-visible title/description in sync with the active locale.
useHead({
  htmlAttrs: { lang: () => locale.value },
  // Set here and not in the static head: it follows the picked theme, not the system one.
  meta: [{ name: 'theme-color', content: () => (isDark.value ? '#111513' : '#ffffff') }],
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
