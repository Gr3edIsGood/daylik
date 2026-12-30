<script setup lang="ts">
const { t } = useI18n()
</script>

<template>
  <div class="flex h-full flex-col">
    <div class="shrink-0 border-b border-border px-4 pt-safe pb-4">
      <h1 class="text-title font-semibold">{{ t('voice.title') }}</h1>
    </div>
    <VoiceCapture class="min-h-0 flex-1" :autofocus="false" @done="navigateTo('/')" @cancel="navigateTo('/')" />
  </div>
</template>
