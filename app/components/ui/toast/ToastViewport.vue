<script setup lang="ts">
import type { ToastViewportProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { reactiveOmit } from "@vueuse/core"
import { watch } from "vue"
import { injectToastProviderContext, ToastViewport } from "reka-ui"
import { cn } from "@/lib/utils"

const props = defineProps<ToastViewportProps & { class?: HTMLAttributes["class"] }>()
const emit = defineEmits<{ pause: [paused: boolean] }>()

defineOptions({ inheritAttrs: false })

const delegatedProps = reactiveOmit(props, "class")

// reka stops listening for focus and pointer once the last toast is gone, so a
// pause that was on at that moment (F8, then Escape) would freeze the next
// toast. An empty region holds nothing to pause: release it and its focus.
const { isClosePausedRef, toastCount, viewport } = injectToastProviderContext()
watch(toastCount, (count) => {
  if (count > 0) return
  isClosePausedRef.value = false
  if (viewport.value && viewport.value === document.activeElement) viewport.value.blur()
})
// Hover, focus or a blurred window: the owner of the timers pauses with reka.
watch(isClosePausedRef, paused => emit("pause", paused))
</script>

<template>
  <ToastViewport
    :class="cn('undo-viewport', props.class)"
    v-bind="{ ...delegatedProps, ...$attrs }"
  />
</template>
