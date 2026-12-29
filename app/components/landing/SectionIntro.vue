<script setup lang="ts">
// Heading + lead opens every landing section; keeping the typography in one
// place stops the copies from drifting apart.
defineProps<{ title: string, lead?: string }>()
</script>

<template>
  <div>
    <h2 class="max-w-[24ch] text-balance text-[clamp(1.75rem,3.4vw,2.5rem)] font-semibold leading-[1.1] tracking-[-0.022em]">{{ title }}</h2>
    <p v-if="lead" class="mt-3 max-w-[60ch] text-pretty text-muted-foreground">{{ lead }}</p>
  </div>
</template>
