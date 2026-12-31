<script setup lang="ts">
import type { ProjectShare } from '~/types'
import { usePendingDeletions } from '~/stores/pendingDeletions'

const props = defineProps<{ show: boolean; projectId: string; projectName: string }>()
const emit  = defineEmits<{ close: [] }>()

const { t } = useI18n()

// ── State ─────────────────────────────────────────────────────────────────────
const permission = ref<'view' | 'edit'>('edit')
// Shared by every opening of this project's dialog: a revoke may finish after
// the page that started it is gone.
const shares     = useState<ProjectShare[]>(`project-shares:${props.projectId}`, () => [])
const pending    = usePendingDeletions()
const generating = ref(false)
const copied     = ref(false)
const loading    = ref(false)

const pendingShare = computed(() =>
  shares.value.find(s => s.status === 'pending' && s.permission === permission.value),
)
const acceptedMembers = computed(() =>
  shares.value.filter(s => s.status === 'accepted' && !pending.hidden.has(`share:${s.id}`)))

// ── Load ──────────────────────────────────────────────────────────────────────
watch(() => props.show, async (v) => {
  if (!v) return
  loading.value = true
  try {
    shares.value = await $fetch<ProjectShare[]>(`/api/share/project/${props.projectId}`)
  } finally {
    loading.value = false
  }
})

// ── Generate invite link ──────────────────────────────────────────────────────
async function generateLink() {
  generating.value = true
  try {
    const res = await $fetch<{ token: string; link: string }>('/api/share/invite', {
      method: 'POST',
      body:   { projectId: props.projectId, permission: permission.value },
    })
    // Refresh shares list to show the new pending token
    shares.value = await $fetch<ProjectShare[]>(`/api/share/project/${props.projectId}`)
    // Auto-copy
    await copyText(res.link)
  } finally {
    generating.value = false
  }
}

// ── Copy ─────────────────────────────────────────────────────────────────────
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    setTimeout(() => { copied.value = false }, 2000)
  } catch { /* ignore */ }
}

function linkUrl(token: string) {
  return `${window.location.origin}/join/${token}`
}

// ── Revoke ───────────────────────────────────────────────────────────────────
/** Hides the member; the request goes out after the undo window. */
function revoke({ id: shareId, sharedWithName }: ProjectShare) {
  const { projectId } = props
  pending.schedule({
    kind: 'share', id: shareId, label: sharedWithName ?? t('share.unknown_user'),
    url: `/api/share/${shareId}`, method: 'DELETE',
    settle: () => { shares.value = shares.value.filter(s => s.id !== shareId) },
    exists: async () => (await $fetch<ProjectShare[]>(`/api/share/project/${projectId}`)).some(s => s.id === shareId),
  })
}
</script>

<template>
  <UiModal :title="t('share.title')" :show="show" @close="emit('close')">
    <div class="space-y-5">

      <!-- Permission toggle -->
      <div>
        <label class="text-xs text-muted-foreground mb-2 block">
          {{ t('share.permission_label') }}
        </label>
        <div class="flex gap-2">
          <button
            v-for="p in (['edit', 'view'] as const)"
            :key="p"
            class="flex-1 flex flex-col items-start gap-1 px-3 py-2.5 rounded-xl border text-left transition-all"
            :class="permission === p
              ? 'bg-primary/8 border-primary text-foreground'
              : 'border-border text-muted-foreground hover:border-border/80 hover:bg-secondary'"
            @click="permission = p"
          >
            <div class="flex items-center gap-1.5 w-full">
              <!-- radio dot -->
              <span class="w-3.5 h-3.5 rounded-full border-2 flex-none flex items-center justify-center"
                :class="permission === p ? 'border-primary' : 'border-muted-foreground/40'">
                <span v-if="permission === p" class="w-1.5 h-1.5 rounded-full bg-primary" />
              </span>
              <span class="text-xs font-semibold">{{ t(`share.permission.${p}`) }}</span>
            </div>
            <p class="text-xs leading-snug pl-5 text-muted-foreground">{{ t(`share.permission.${p}_desc`) }}</p>
          </button>
        </div>
      </div>

      <!-- Invite link section -->
      <div>
        <label class="text-xs text-muted-foreground mb-2 block">
          {{ t('share.invite_link') }}
        </label>

        <!-- Existing pending token -->
        <div v-if="pendingShare" class="flex gap-2">
          <div class="flex-1 min-w-0 flex items-center gap-2 px-3 py-2.5 rounded-xl border border-border bg-secondary text-xs font-mono text-muted-foreground overflow-hidden">
            <span class="truncate">{{ linkUrl(pendingShare.token) }}</span>
          </div>
          <button
            class="shrink-0 h-10 px-3 rounded-xl border border-border bg-card text-base font-semibold hover:bg-muted transition-colors"
            @click="copyText(linkUrl(pendingShare.token))"
          >
            {{ copied ? t('share.copied') : t('share.copy') }}
          </button>
          <button
            class="shrink-0 h-10 px-3 rounded-xl border border-border bg-card text-xs text-muted-foreground hover:bg-muted transition-colors"
            :title="t('share.regenerate')"
            @click="generateLink"
          >↻</button>
        </div>

        <!-- Generate button (no pending link yet) -->
        <button
          v-else
          class="w-full flex items-center justify-center gap-2 h-10 rounded-xl border border-dashed border-primary/50 text-primary text-base font-semibold hover:bg-primary/5 transition-colors"
          :disabled="generating"
          @click="generateLink"
        >
          <svg v-if="!generating" xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
          </svg>
          <span v-if="generating" class="spinner" />
          {{ generating ? '' : t('share.generate_link') }}
        </button>
      </div>

      <!-- Members list -->
      <div v-if="acceptedMembers.length || loading">
        <label class="text-xs text-muted-foreground mb-2 block">
          {{ t('share.members') }}
        </label>

        <div v-if="loading" class="flex items-center justify-center py-4">
          <span class="spinner" />
        </div>

        <div v-else class="space-y-1.5">
          <div
            v-for="s in acceptedMembers"
            :key="s.id"
            class="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-secondary"
          >
            <!-- Avatar placeholder -->
            <div class="w-8 h-8 rounded-full bg-primary/15 flex items-center justify-center text-primary text-base font-semibold flex-none">
              {{ (s.sharedWithName ?? '?').slice(0, 1).toUpperCase() }}
            </div>
            <div class="flex-1 min-w-0">
              <p class="text-base font-semibold truncate">{{ s.sharedWithName ?? t('share.unknown_user') }}</p>
              <p class="text-xs text-muted-foreground">{{ t(`share.permission.${s.permission}`) }}</p>
            </div>
            <button
              class="shrink-0 text-xs text-muted-foreground hover:text-destructive transition-colors px-2 py-1 rounded-lg hover:bg-destructive/10"
              @click="revoke(s)"
            >{{ t('share.revoke') }}</button>
          </div>
        </div>
      </div>

      <p v-if="!loading && !acceptedMembers.length" class="text-base text-muted-foreground text-center py-1">
        {{ t('share.no_members') }}
      </p>

    </div>
  </UiModal>
</template>
