<script setup lang="ts">
import type { ToastViewportProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { reactiveOmit } from "@vueuse/core"
import { ToastViewport } from "reka-ui"
import { cn } from "@/lib/utils"

const props = defineProps<ToastViewportProps & { class?: HTMLAttributes["class"] }>()

defineOptions({ inheritAttrs: false })

const delegatedProps = reactiveOmit(props, "class")
</script>

<template>
  <ToastViewport
    :class="cn('undo-viewport', props.class)"
    v-bind="{ ...delegatedProps, ...$attrs }"
  />
</template>
