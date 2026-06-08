<script setup lang="ts">
defineProps<{
  count?: string | number
  actionLabel?: string
}>()

const emit = defineEmits<{ action: [] }>()
</script>

<template>
  <div class="flex items-center gap-2">
    <h3 class="text-[13.5px] font-bold uppercase tracking-[0.04em] text-muted-foreground">
      <slot />
    </h3>
    <span
      v-if="count != null"
      class="text-xs font-bold text-muted-foreground bg-secondary rounded-full px-2 py-0.5 border border-border"
    >{{ count }}</span>
    <div class="flex-1" />
    <button
      v-if="actionLabel"
      class="text-xs font-semibold text-primary"
      @click="emit('action')"
    >
      {{ actionLabel }}
    </button>
    <slot name="action" />
  </div>
</template>
