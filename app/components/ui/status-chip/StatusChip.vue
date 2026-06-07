<script setup lang="ts">
import type { TaskStatus } from '~/types'
import { TASK_STATUS_LABELS, TASK_STATUS_COLORS } from '~/types'
const props = defineProps<{ status: TaskStatus }>()
</script>
<template>
  <span
    class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold text-white"
    :style="{ background: TASK_STATUS_COLORS[props.status] }"
  >{{ TASK_STATUS_LABELS[props.status] }}</span>
</template>
