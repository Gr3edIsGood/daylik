<script setup lang="ts">
// The eyebrow + heading + lead triple opens every landing section; keeping the
// typography in one place stops the four copies from drifting apart.
defineProps<{ eyebrow: string, title: string, lead?: string }>()
</script>

<template>
  <div>
    <p class="mb-4 text-[12.5px] font-bold uppercase tracking-[0.11em] text-primary">{{ eyebrow }}</p>
    <h2 class="text-balance text-[clamp(26px,3vw,34px)] font-extrabold leading-[1.12] tracking-[-0.03em]">
      {{ title }}
    </h2>
    <p v-if="lead" class="mt-3.5 max-w-[35ch] text-pretty text-[18.5px] leading-[1.62] text-muted-foreground">
      {{ lead }}
    </p>
  </div>
</template>
