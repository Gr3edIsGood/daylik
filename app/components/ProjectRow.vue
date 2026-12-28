<script setup lang="ts">
import { MoreHorizontal } from '@lucide/vue'
import type { Project } from '~/types'

defineProps<{ project: Project; open: number; done: number; editable?: boolean }>()
const emit = defineEmits<{ edit: [] }>()

const { t } = useI18n()
const projectLabel = useProjectLabel()
</script>

<template>
  <li class="flex items-center gap-1">
    <NuxtLink :to="`/projects/${project.id}`" class="flex min-w-0 flex-1 items-center gap-3 py-3">
      <span class="w-6 flex-none text-center" aria-hidden="true">{{ project.icon }}</span>
      <span class="min-w-0 flex-1">
        <span class="block [overflow-wrap:anywhere]">{{ projectLabel(project) }}</span>
        <span v-if="project.description && !isInbox(project)" class="mt-0.5 block truncate text-xs text-muted-foreground">{{ project.description }}</span>
      </span>
      <span class="w-28 flex-none text-right">
        <span class="block text-xs text-muted-foreground">
          {{ open + done ? t('projects.progress', { done, total: open + done }) : t('projects.no_tasks') }}
        </span>
        <span v-if="done" class="mt-1.5 block h-1 overflow-hidden rounded-full bg-[var(--track)]" aria-hidden="true">
          <span class="block h-full rounded-full" :style="{ width: `${(done / (open + done)) * 100}%`, background: project.color }" />
        </span>
      </span>
    </NuxtLink>
    <button v-if="editable" class="icon-btn -mr-2.5" :aria-label="t('project.edit')" :title="t('project.edit')" @click="emit('edit')">
      <MoreHorizontal :size="20" />
    </button>
    <!-- Keeps the progress column aligned with rows that do have the button. -->
    <span v-else class="-mr-2.5 w-11 flex-none" />
  </li>
</template>
