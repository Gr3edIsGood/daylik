<script setup lang="ts">
import {
  PLUS_API, type AccountDataCollection, type PlusState, type BackupCreateResponse, type BackupInfo, type BackupListResponse,
  type BackupRestoreRequest, type BackupRestoreResponse, type BackupSummaryResponse,
} from '#shared/plus'

const props = defineProps<{ state: PlusState }>()
/** New backups need a started trial or a subscription; existing ones stay restorable. */
const canCreate = computed(() => props.state === 'trial' || props.state === 'active' || props.state === 'cancelled')
const emit = defineEmits<{ restored: [] }>()
const { t, locale } = useI18n()
const { formatDateTime } = useDate()
const backups = ref<BackupInfo[]>([])
const loading = ref(true)
const busy = ref(false)
const error = ref('')
const notice = ref('')
const summary = shallowRef<BackupSummaryResponse | null>(null)
const summaryTitleId = useId()
const summaryRef = ref<HTMLElement | null>(null)
const listRef = ref<HTMLElement | null>(null)
const collections: AccountDataCollection[] = [
  'projects', 'tasks', 'routines', 'routineCompletions', 'routineStreaks', 'contacts', 'contactNotes',
  'libraryItems', 'financeAccounts', 'financeCategories', 'transactions',
]
const ERRORS: Record<string, string> = {
  plus_required: 'plus.backup_error.plus_required',
  backup_not_found: 'plus.backup_error.not_found',
  backup_restore_conflict: 'plus.backup_error.conflict',
  backups_unavailable: 'plus.backup_error.unavailable',
}

function backupPath(path: string, id: string) {
  return path.replace(':id', encodeURIComponent(id))
}

function size(bytes: number) {
  return new Intl.NumberFormat(locale.value, { style: 'unit', unit: bytes < 1_000_000 ? 'kilobyte' : 'megabyte', maximumFractionDigits: 1 })
    .format(bytes / (bytes < 1_000_000 ? 1_000 : 1_000_000))
}

function fail(err: unknown) {
  const code = (err as { data?: { message?: string } } | null)?.data?.message ?? ''
  error.value = ERRORS[code] ?? 'plus.backup_error.generic'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const res = await $fetch<BackupListResponse>(PLUS_API.listBackups.path, { method: PLUS_API.listBackups.method })
    backups.value = res.backups
  }
  catch (err) { fail(err) }
  finally { loading.value = false }
}

onMounted(load)

async function create() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const { backup } = await $fetch<BackupCreateResponse>(PLUS_API.createBackup.path, { method: PLUS_API.createBackup.method })
    backups.value = [backup, ...backups.value.filter(b => b.id !== backup.id)]
    notice.value = 'plus.backup_created'
  }
  catch (err) { fail(err) }
  finally { busy.value = false }
}

async function review(backup: BackupInfo) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    summary.value = await $fetch<BackupSummaryResponse>(backupPath(PLUS_API.backupSummary.path, backup.id), {
      method: PLUS_API.backupSummary.method,
    })
    await nextTick()
    summaryRef.value?.focus()
  }
  catch (err) { fail(err) }
  finally { busy.value = false }
}

function closeSummary() {
  const id = summary.value?.backup.id
  summary.value = null
  nextTick(() => listRef.value?.querySelector<HTMLElement>(`[data-backup="${CSS.escape(id ?? '')}"]`)?.focus())
}

async function restore() {
  const target = summary.value?.backup
  if (!target || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const { safetyBackup } = await $fetch<BackupRestoreResponse>(backupPath(PLUS_API.restoreBackup.path, target.id), {
      method: PLUS_API.restoreBackup.method,
      body: { confirm: true } satisfies BackupRestoreRequest,
    })
    backups.value = [safetyBackup, ...backups.value.filter(b => b.id !== safetyBackup.id)]
    summary.value = null
    notice.value = 'plus.restored'
    emit('restored')
  }
  catch (err) { fail(err) }
  finally { busy.value = false }
}
</script>

<template>
  <div class="space-y-2">
    <p class="text-sm font-semibold">{{ t('plus.backups') }}</p>
    <div
      v-if="summary"
      ref="summaryRef"
      tabindex="-1"
      role="group"
      :aria-labelledby="summaryTitleId"
      class="space-y-3 rounded-xl border border-border bg-card p-3 outline-none"
      @keydown.esc.stop="closeSummary"
    >
      <p :id="summaryTitleId" class="font-semibold">
        {{ t('plus.restore_title', { date: formatDateTime(summary.backup.createdAt) }) }}
      </p>
      <dl class="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
        <template v-for="key in collections" :key="key">
          <dt class="text-muted-foreground">{{ t(`plus.collections.${key}`) }}</dt>
          <dd class="text-right tabular-nums">{{ summary.counts[key] }}</dd>
        </template>
      </dl>
      <p class="text-sm">{{ t('plus.restore_hint') }}</p>
      <div class="grid gap-2 sm:grid-cols-2">
        <UiButton variant="outline" :disabled="busy" @click="closeSummary">{{ t('plus.back') }}</UiButton>
        <UiButton variant="destructive" :disabled="busy" @click="restore">{{ t('plus.confirm_restore') }}</UiButton>
      </div>
    </div>

    <template v-else>
      <p v-if="loading" class="text-sm text-muted-foreground" role="status">{{ t('plus.loading') }}</p>
      <ul v-else-if="backups.length" ref="listRef" class="space-y-2" :aria-label="t('plus.backups')">
        <li v-for="backup in backups" :key="backup.id" class="flex items-center gap-3 rounded-xl bg-secondary px-3 py-2">
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold">
              {{ formatDateTime(backup.createdAt) }}
              <span v-if="backup.isSafety" class="ml-1 rounded-md bg-primary/10 px-1.5 py-0.5 text-xs text-primary">{{ t('plus.safety_backup') }}</span>
            </p>
            <p class="text-xs text-muted-foreground">
              {{ t('plus.backup_meta', { size: size(backup.sizeBytes), date: formatDateTime(backup.expiresAt) }) }}
            </p>
          </div>
          <UiButton
            :data-backup="backup.id"
            variant="outline"
            class="h-10 shrink-0"
            :disabled="busy"
            :aria-label="t('plus.restore_label', { date: formatDateTime(backup.createdAt) })"
            @click="review(backup)"
          >
            {{ t('plus.restore') }}
          </UiButton>
        </li>
      </ul>
      <p v-else-if="!error" class="text-sm text-muted-foreground">{{ t('plus.no_backups') }}</p>
      <UiButton v-if="canCreate" variant="outline" class="w-full" :disabled="busy || loading" @click="create">
        {{ t('plus.create_backup') }}
      </UiButton>
      <p v-else class="text-xs text-muted-foreground">
        {{ t(props.state === 'trial_available' ? 'plus.backups_after_trial' : 'plus.backups_expired') }}
      </p>
    </template>
    <p v-if="notice" role="status" class="text-sm">{{ t(notice) }}</p>
    <p v-if="error" role="alert" class="text-sm text-destructive">{{ t(error) }}</p>
  </div>
</template>
