<script setup lang="ts">
import type { Project, ProjectStatus, ProjectType } from '~/types'
import { PROJECT_COLORS, PROJECT_ICONS } from '~/types'
import { useProjectsStore } from '~/stores/projects'
import { useUndo }          from '~/composables/useUndo'

const props = defineProps<{ show: boolean; project?: Project | null }>()
const emit  = defineEmits<{ close: []; saved: [Project] }>()
const store = useProjectsStore()
const undo  = useUndo()
const { t } = useI18n()

/** Only close on success: the store rolled the list back on a failed delete. */
async function deleteProject() {
  if (!props.project) return
  const result = await undo.track(
    'project',
    () => store.remove(props.project!.id),
    undoId => store.restore(undoId),
  )
  if (result) emit('close')
}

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

async function save() {
  if (!form.name.trim()) return
  let saved: Project
  if (props.project && props.project.id !== 'inbox') {
    await store.update(props.project.id, {
      name: form.name.trim(), description: form.description.trim() || undefined,
      color: form.color, icon: form.icon, status: form.status, type: form.type,
    })
    saved = store.byId(props.project.id)!
  } else {
    saved = await store.add({
      name: form.name.trim(), description: form.description.trim() || undefined,
      color: form.color, icon: form.icon, status: form.status, type: form.type,
    })
  }
  emit('saved', saved)
  emit('close')
}

const selectCls = 'h-10 w-full rounded-lg border border-input bg-card px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
</script>

<template>
  <UiModal
    :title="project && project.id !== 'inbox' ? t('project.edit') : t('project.new')"
    :show="show"
    @close="emit('close')"
  >
    <div class="space-y-3">
      <div>
        <label class="text-xs text-muted-foreground">{{ t('project.name') }} *</label>
        <UiInput v-model="form.name" :placeholder="t('project.name_placeholder')" class="mt-1" @keydown.enter="save" />
      </div>

      <div>
        <label class="text-xs text-muted-foreground">{{ t('project.description') }}</label>
        <UiTextarea v-model="form.description" :placeholder="t('project.description_placeholder')" :rows="2" class="mt-1" />
      </div>

      <!-- Type -->
      <div>
        <label class="text-xs text-muted-foreground">{{ t('project.type') }}</label>
        <div class="flex gap-2 mt-1">
          <button
            v-for="pt in (['project', 'retainer'] as ProjectType[])"
            :key="pt"
            class="flex-1 py-1.5 rounded-lg border text-xs transition-colors"
            :class="form.type === pt ? 'bg-foreground text-background border-foreground' : 'bg-card border-border'"
            @click="form.type = pt"
          >{{ pt === 'project' ? t('project.type_project') : t('project.type_retainer') }}</button>
        </div>
      </div>

      <!-- Color picker -->
      <div>
        <label class="text-xs text-muted-foreground">{{ t('project.color') }}</label>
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
        <label class="text-xs text-muted-foreground">{{ t('project.icon') }}</label>
        <div class="flex flex-wrap gap-1 mt-1">
          <button
            v-for="ic in PROJECT_ICONS"
            :key="ic"
            class="w-9 h-9 rounded-lg text-base flex items-center justify-center transition-colors"
            :class="form.icon === ic ? 'bg-primary/15 ring-1 ring-primary' : 'hover:bg-muted'"
            @click="form.icon = ic"
          >{{ ic }}</button>
        </div>
      </div>

      <div>
        <label class="text-xs text-muted-foreground">{{ t('project.status') }}</label>
        <select v-model="form.status" :class="selectCls + ' mt-1'">
          <option value="active">{{ t('project.statuses.active') }}</option>
          <option value="paused">{{ t('project.statuses.paused') }}</option>
          <option value="completed">{{ t('project.statuses.completed') }}</option>
        </select>
      </div>
    </div>

    <template #footer>
      <div class="flex gap-2">
        <UiButton
          v-if="project && !project.id.startsWith('inbox')"
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive hover:bg-destructive/10"
          @click="deleteProject"
        >{{ t('common.delete') }}</UiButton>
        <UiButton variant="ghost" size="sm" @click="emit('close')">{{ t('common.cancel') }}</UiButton>
        <UiButton size="sm" class="flex-1" :disabled="!form.name.trim()" @click="save">
          {{ project && !project.id.startsWith('inbox') ? t('project.save') : t('project.create') }}
        </UiButton>
      </div>
    </template>
  </UiModal>
</template>
