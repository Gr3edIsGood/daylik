<script setup lang="ts">
import type { ToastActionProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { reactiveOmit } from "@vueuse/core"
import { ToastAction } from "reka-ui"
import { cn } from "@/lib/utils"

const props = defineProps<ToastActionProps & { class?: HTMLAttributes["class"] }>()

const delegatedProps = reactiveOmit(props, "class")
</script>

<template>
  <ToastAction
    :class="cn(
      'inline-flex h-11 min-w-[44px] items-center justify-center rounded-lg px-3 text-sm font-medium',
      'text-primary hover:bg-primary/10 focus:outline-none focus:ring-2 focus:ring-ring',
      props.class,
    )"
    v-bind="delegatedProps"
  >
    <slot />
  </ToastAction>
</template>
