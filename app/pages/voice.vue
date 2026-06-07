<script setup lang="ts">
const { t } = useI18n()
</script>

<template>
  <div class="pb-nav">
    <div class="sticky top-0 z-30 bg-background/90 backdrop-blur border-b border-border px-4 pt-safe pb-4">
      <h1 class="text-xl font-semibold">{{ t('voice.title') }}</h1>
    </div>
    <VoiceCapture @done="navigateTo('/')" @cancel="navigateTo('/')" />
  </div>
</template>
