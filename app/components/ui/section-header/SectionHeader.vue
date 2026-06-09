<script setup lang="ts">
defineProps<{
  count?:       number | string
  actionLabel?: string
}>()
defineEmits<{ action: [] }>()
</script>

<template>
  <div class="flex items-center gap-2 min-w-0">
    <span class="text-[13px] font-bold tracking-[.02em] text-foreground truncate">
      <slot />
    </span>
    <span
      v-if="count !== undefined"
      class="text-xs font-bold text-muted-foreground bg-secondary rounded-full px-[9px] py-0.5 border border-border flex-shrink-0"
    >{{ count }}</span>
    <div class="flex-1" />
    <button
      v-if="actionLabel"
      class="text-xs font-semibold text-primary flex-shrink-0 hover:opacity-75 transition-opacity"
      @click="$emit('action')"
    >{{ actionLabel }}</button>
  </div>
</template>
