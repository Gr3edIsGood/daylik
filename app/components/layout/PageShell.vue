<script setup lang="ts">
const props = withDefaults(defineProps<{
  /** Omit to render the page without the standard header. */
  title?: string
  subtitle?: string
  /** Widest the content may grow, in px. */
  width?: number
}>(), { title: undefined, subtitle: undefined, width: 680 })

const { pageWidth } = useAppState()
watchEffect(() => { pageWidth.value = props.width })
</script>

<template>
  <div class="page" :style="{ '--page-width': `${width}px` }">
    <header v-if="title" class="page-head">
      <slot name="before" />
      <div class="flex items-start gap-2">
        <div class="min-w-0 flex-1">
          <h1 class="text-title font-semibold [overflow-wrap:anywhere]">{{ title }}</h1>
          <p v-if="subtitle" class="mt-1 text-muted-foreground">{{ subtitle }}</p>
        </div>
        <div v-if="$slots.actions" class="flex flex-none items-center gap-1">
          <slot name="actions" />
        </div>
      </div>
      <slot name="toolbar" />
    </header>
    <slot />
  </div>
</template>

<style scoped>
.page {
  --page-x: 20px;
  max-width: calc(var(--page-width) + 2 * var(--page-x));
  padding: max(14px, env(safe-area-inset-top)) var(--page-x) 28px;
}
.page-head { padding-bottom: 20px; }

@media (min-width: 900px) {
  .page { --page-x: 56px; margin-inline: auto; padding-top: 36px; padding-bottom: 40px; }
  .page-head { padding-bottom: 28px; }
}
</style>
