<script setup lang="ts">
const { t } = useI18n()
</script>

<template>
  <div class="flex h-full flex-col pb-nav">
    <div class="sticky top-0 z-30 shrink-0 bg-background/90 backdrop-blur border-b border-border px-4 pt-safe pb-4">
      <h1 class="text-xl font-semibold">{{ t('voice.title') }}</h1>
    </div>
    <VoiceCapture class="min-h-0 flex-1" @done="navigateTo('/')" @cancel="navigateTo('/')" />
  </div>
</template>
