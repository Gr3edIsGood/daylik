<script setup lang="ts">
import { cn } from '~/lib/utils'

const props = defineProps<{
  name?: string
  color?: string
  size?: 'xs' | 'sm' | 'md' | 'lg'
  class?: string
}>()

const initials = computed(() => {
  if (!props.name) return '?'
  const parts = props.name.trim().split(/\s+/)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
})

const sizes = { xs: 'h-7 w-7 text-xs', sm: 'h-8 w-8 text-xs', md: 'h-10 w-10 text-base', lg: 'h-12 w-12 text-base' }
</script>
<template>
  <div
    :class="cn('inline-flex items-center justify-center rounded-full font-semibold text-white flex-shrink-0', sizes[props.size ?? 'md'], props.class)"
    :style="{ background: props.color || '#5B5BD6' }"
  >
    {{ initials }}
  </div>
</template>
