<script setup lang="ts">
defineProps<{ title: string; hint?: string }>()
</script>

<template>
  <div class="max-w-[44ch] py-8">
    <p class="section-title">{{ title }}</p>
    <p v-if="hint" class="mt-1 text-muted-foreground">{{ hint }}</p>
    <div v-if="$slots.default" class="mt-5"><slot /></div>
  </div>
</template>
