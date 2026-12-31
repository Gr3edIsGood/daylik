<script setup lang="ts">
import type { ToastRootEmits, ToastRootProps } from "reka-ui"
import { ToastRoot, useForwardPropsEmits } from "reka-ui"

// reka does not export the event type itself.
type SwipeEvent = ToastRootEmits["swipeStart"][0]

const props = defineProps<ToastRootProps>()
const emits = defineEmits<{
  open: [boolean: boolean]
  close: []
  swipeStart: [event: SwipeEvent]
  swipeMove: [event: SwipeEvent]
  swipeCancel: [event: SwipeEvent]
  swipeEnd: [event: SwipeEvent]
  escapeKeyDown: [event: KeyboardEvent]
}>()

const forwarded = useForwardPropsEmits(props, emits)
</script>

<template>
  <ToastRoot v-bind="forwarded">
    <!-- reka gives the countdown as scoped slot props; pass them on -->
    <template #default="slotProps">
      <slot v-bind="slotProps" />
    </template>
  </ToastRoot>
</template>
