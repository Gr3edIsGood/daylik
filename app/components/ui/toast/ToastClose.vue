<script setup lang="ts">
import type { ToastCloseProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { reactiveOmit } from "@vueuse/core"
import { ToastClose } from "reka-ui"
import { X } from "@lucide/vue"
import { cn } from "@/lib/utils"

const props = defineProps<ToastCloseProps & { class?: HTMLAttributes["class"] }>()

const delegatedProps = reactiveOmit(props, "class")
</script>

<template>
  <ToastClose
    :class="cn(
      'inline-flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground',
      'transition-colors hover:bg-secondary hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring',
      props.class,
    )"
    v-bind="delegatedProps"
  >
    <X :size="16" />
  </ToastClose>
</template>
