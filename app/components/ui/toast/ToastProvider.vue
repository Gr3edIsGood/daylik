<script setup lang="ts">
import type { ToastProviderProps } from "reka-ui"
import { ToastProvider } from "reka-ui"

// App-wide defaults: stack of three, 10 s visible window, right swipe dismisses.
const props = withDefaults(defineProps<ToastProviderProps>(), {
  duration: 10_000,
  limit: 3,
  swipeDirection: 'right',
})
</script>

<template>
  <ToastProvider v-bind="{ ...props, ...$attrs }">
    <slot />
  </ToastProvider>
</template>
