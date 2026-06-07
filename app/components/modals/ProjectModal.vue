<script setup lang="ts">
import type { Project, ProjectStatus, ProjectType } from '~/types'
import { PROJECT_COLORS, PROJECT_ICONS } from '~/types'
import { useProjectsStore } from '~/stores/projects'

const props = defineProps<{ show: boolean; project?: Project | null }>()
const emit  = defineEmits<{ close: []; saved: [Project] }>()
const store = useProjectsStore()

const form = reactive({
  name: '', description: '',
  color: PROJECT_COLORS[0], icon: PROJECT_ICONS[0],
  status: 'active' as ProjectStatus, type: 'project' as ProjectType,
})

watch(() => props.show, (v) => {
  if (!v) return
  if (props.project) {
    Object.assign(form, {
      name: props.project.name, description: props.project.description || '',
      color: props.project.color, icon: props.project.icon,
      status: props.project.status, type: props.project.type ?? 'project',
    })
  } else {
    Object.assign(form, {
      name: '', description: '', color: PROJECT_COLORS[0],
      icon: PROJECT_ICONS[0], status: 'active', type: 'project',
    })
  }
}, { immediate: true })

function save() {
  if (!form.name.trim()) return
  let saved: Project
  if (props.project && props.project.id !== 'inbox') {
    store.update(props.project.id, {
      name: form.name.trim(), description: form.description.trim() || undefined,
      color: form.color, icon: form.icon, status: form.status, type: form.type,
    })
    saved = store.byId(props.project.id)!
  } else {
    saved = store.add({
      name: form.name.trim(), description: form.description.trim() || undefined,
      color: form.color, icon: form.icon, status: form.status, type: form.type,
    })
  }
  emit('saved', saved)
  emit('close')
}

const selectCls = 'h-10 w-full rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
</script>

<template>
  <UiModal
    :title="project && project.id !== 'inbox' ? 'Edit Project' : 'New Project'"
    :show="show"
    @close="emit('close')"
  >
    <div class="space-y-3">
      <div>
        <label class="text-xs font-medium text-muted-foreground">Name *</label>
        <UiInput v-model="form.name" placeholder="Project name" class="mt-1" @keydown.enter="save" />
      </div>

      <div>
        <label class="text-xs font-medium text-muted-foreground">Description</label>
        <UiTextarea v-model="form.description" placeholder="What is this project about?" :rows="2" class="mt-1" />
      </div>

      <!-- Type -->
      <div>
        <label class="text-xs font-medium text-muted-foreground">Type</label>
        <div class="flex gap-2 mt-1">
          <button
            v-for="t in ['project', 'retainer']"
            :key="t"
            class="flex-1 py-1.5 rounded-lg border text-xs font-medium transition-colors capitalize"
            :class="form.type === t ? 'bg-primary text-white border-primary' : 'bg-card border-border'"
            @click="form.type = t as ProjectType"
          >{{ t }}</button>
        </div>
      </div>

      <!-- Color picker -->
      <div>
        <label class="text-xs font-medium text-muted-foreground">Color</label>
        <div class="flex flex-wrap gap-2 mt-1">
          <button
            v-for="c in PROJECT_COLORS"
            :key="c"
            class="w-8 h-8 rounded-full transition-transform"
            :class="form.color === c ? 'scale-125 ring-2 ring-offset-2 ring-foreground/20' : ''"
            :style="{ background: c }"
            @click="form.color = c"
          />
        </div>
      </div>

      <!-- Icon picker -->
      <div>
        <label class="text-xs font-medium text-muted-foreground">Icon</label>
        <div class="flex flex-wrap gap-1 mt-1">
          <button
            v-for="ic in PROJECT_ICONS"
            :key="ic"
            class="w-9 h-9 rounded-lg text-lg flex items-center justify-center transition-colors"
            :class="form.icon === ic ? 'bg-primary/15 ring-1 ring-primary' : 'hover:bg-muted'"
            @click="form.icon = ic"
          >{{ ic }}</button>
        </div>
      </div>

      <div>
        <label class="text-xs font-medium text-muted-foreground">Status</label>
        <select v-model="form.status" :class="selectCls + ' mt-1'">
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="completed">Completed</option>
        </select>
      </div>
    </div>

    <template #footer>
      <div class="flex gap-2">
        <UiButton variant="ghost" size="sm" @click="emit('close')">Cancel</UiButton>
        <UiButton size="sm" class="flex-1" :disabled="!form.name.trim()" @click="save">
          {{ project && project.id !== 'inbox' ? 'Save' : 'Create Project' }}
        </UiButton>
      </div>
    </template>
  </UiModal>
</template>
