<script setup lang="ts">
import type { TaskPriority } from '~/types'
import { PRIORITY_COLORS } from '~/types'
defineProps<{ priority: TaskPriority }>()
</script>
<template>
  <span
    class="inline-block w-2 h-2 rounded-full flex-shrink-0"
    :style="{ background: PRIORITY_COLORS[priority] }"
    :title="priority"
  />
</template>
