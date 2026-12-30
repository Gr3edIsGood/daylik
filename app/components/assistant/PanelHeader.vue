<script setup lang="ts">
import { ChevronDown } from '@lucide/vue'

defineEmits<{ collapse: [] }>()
const { t } = useI18n()
</script>

<template>
  <header class="flex shrink-0 items-center gap-2 px-3 pt-safe pb-2">
    <h2 class="flex-1 pt-2 text-base font-semibold">{{ t('voice.panel_title') }}</h2>
    <UiButton
      variant="ghost"
      class="mt-2 h-10 shrink-0 gap-1.5 px-3 text-sm text-muted-foreground"
      :aria-label="t('voice.collapse_aria')"
      :title="t('voice.collapse')"
      @click="$emit('collapse')"
    >
      <ChevronDown :size="18" aria-hidden="true" />
      {{ t('voice.collapse') }}
    </UiButton>
  </header>
</template>
