<script setup lang="ts">
/**
 * UndoToaster — the toasts of pending deletions and their outcomes.
 *
 * The store owns the timers; this only shows them and reports pauses (hover,
 * focus, blurred window). At most three toasts are on screen, the newest first:
 * an older deletion keeps counting without one.
 */
import { useIntervalFn, useNow } from '@vueuse/core'
import { UNDO_WINDOW_MS, usePendingDeletions } from '~/stores/pendingDeletions'

const NOTICE_MS = { restored: 1800, error: 5000, info: 6000 }

const { t } = useI18n()
const pending = usePendingDeletions()
const now = useNow({ scheduler: tick => useIntervalFn(tick, 100) })

const toasts = computed(() => [
  ...pending.entries.filter(e => !e.sending).map(entry => ({
    key: entry.key, entry, message: t(`undo.deleted_${entry.kind}`), label: entry.label, duration: Infinity,
  })),
  ...pending.notices.map(notice => ({
    key: notice.key, entry: null, message: t(notice.message, notice.params ?? {}), label: notice.label, duration: NOTICE_MS[notice.kind],
  })),
].sort((a, b) => b.key - a.key).slice(0, 3))

// Escape is heard page-wide: closing a modal with it must not also give up the
// undo. It counts only while the focus is inside the toast region (F8).
let foreignEscape = false
function onEscape() {
  foreignEscape = !document.activeElement?.closest('.undo-viewport')
}

function onClose(toast: { key: number; entry: unknown }) {
  if (foreignEscape) {
    foreignEscape = false
    return
  }
  // Closing the toast gives up the undo: delete right away.
  if (toast.entry) void pending.send(toast.key)
  else pending.dismiss(toast.key)
}

onBeforeUnmount(() => pending.setPaused(false))

const isDesktop = useIsDesktop()
const { showVoice } = useAppState()

// On the phone the toast clears the composer and the bottom nav; on the
// desktop it sits over the main column only, clear of the assistant panel
// (208 px nav on the left, the voice column on the right when open).
const viewportStyle = computed(() => isDesktop.value
  ? `left: 208px; right: ${showVoice.value ? 'min(400px, 36vw)' : '0'}; bottom: var(--undo-bottom-desktop);`
  : 'left: 0; right: 0; bottom: var(--undo-bottom-mobile);')
</script>

<template>
  <UiToastProvider :label="t('undo.toast_label')">
    <UiToast
      v-for="toast in toasts"
      :key="toast.key"
      open
      :duration="toast.duration"
      type="background"
      class="undo-toast"
      @escape-key-down="onEscape"
      @close="onClose(toast)"
    >
      <div class="flex items-start gap-2">
        <div class="min-w-0 flex-1">
          <UiToastTitle class="pr-1 text-sm leading-5 font-medium [overflow-wrap:anywhere]">
            <template v-if="toast.entry">{{ toast.message }}</template>
            <span v-else role="alert">{{ toast.message }}</span>
          </UiToastTitle>
          <p v-if="toast.label" class="truncate pr-1 text-sm leading-5" :title="toast.label">{{ toast.label }}</p>
        </div>
        <!-- Capture: the undo must run before reka's own click handler closes the toast -->
        <UiToastAction
          v-if="toast.entry"
          :alt-text="t('undo.button')"
          :aria-label="toast.label ? `${t('undo.button')}: ${toast.label}` : undefined"
          class="shrink-0"
          @click.capture="pending.undo(toast.entry)"
        >{{ t('undo.button') }}</UiToastAction>
        <UiToastClose :aria-label="t('common.close')" />
      </div>
      <!-- Visual countdown only; the seconds are hidden from screen readers -->
      <div v-if="toast.entry" class="mt-2 flex items-center gap-2" aria-hidden="true">
        <div class="h-1 flex-1 overflow-hidden rounded-full bg-secondary">
          <div
            class="undo-timer-fill h-full w-full origin-left rounded-full bg-primary"
            :style="{ transform: `scaleX(${pending.remaining(toast.entry, now.getTime()) / UNDO_WINDOW_MS})` }"
          />
        </div>
        <span class="w-6 text-right text-xs tabular-nums text-muted-foreground">
          {{ Math.ceil(pending.remaining(toast.entry, now.getTime()) / 1000) }}
        </span>
      </div>
    </UiToast>
    <UiToastViewport
      class="z-[60]"
      :style="viewportStyle"
      :label="key => t('undo.region_label', { key })"
      @pause="pending.setPaused"
    />
  </UiToastProvider>
</template>
