<script setup lang="ts">
/**
 * UndoToaster — the delete-undo toasts.
 *
 * One 10 s toast per deletion, stacked (max 3, the oldest becomes inert via
 * reka's limit; `expand` keeps the whole stack visible). The countdown and the
 * shrinking bar pause on hover, focus and when the window loses focus — reka
 * behavior, and the server-side snapshot (60 s) outlives those pauses.
 */
import { useUndo } from '~/composables/useUndo'

const { t } = useI18n()
const { items, undo, remove } = useUndo()

const isDesktop = useIsDesktop()
const { showVoice } = useAppState()

// On the phone the toast clears the composer and the bottom nav; on the
// desktop it sits over the main column only, clear of the assistant panel
// (208 px nav on the left, the voice column on the right when open).
const viewportStyle = computed(() => isDesktop.value
  ? `left: 208px; right: ${showVoice.value ? 'min(400px, 36vw)' : '0'}; bottom: var(--undo-bottom-desktop);`
  : 'left: 0; right: 0; bottom: var(--undo-bottom-mobile);')

function progress(remaining: number | undefined, duration: number) {
  return `transform: scaleX(${Math.max(0, (remaining ?? 0) / duration)})`
}
</script>

<template>
  <UiToastProvider :expand="true">
    <UiToast
      v-for="item in items"
      :key="item.id"
      open
      :duration="item.duration"
      type="background"
      class="undo-toast"
      @close="remove(item.id)"
    >
      <template #default="{ remaining }">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <UiToastTitle class="pr-1 text-sm leading-5 font-medium [overflow-wrap:anywhere]">
              <template v-if="item.state === 'counting' || item.state === 'retry'">{{ item.message }}</template>
              <!-- One-shot announcement for screen readers, for both text forms -->
              <span v-else role="alert">{{ item.message }}</span>
            </UiToastTitle>
            <UiToastDescription v-if="item.note" class="pr-1 text-xs text-destructive [overflow-wrap:anywhere]">
              {{ item.note }}
            </UiToastDescription>
          </div>
          <UiToastAction
            v-if="item.undoId && (item.state === 'counting' || item.state === 'retry')"
            :alt-text="t('undo.button')"
            class="shrink-0"
            @click.stop="undo(item.id)"
          >{{ t('undo.button') }}</UiToastAction>
          <UiToastClose />
        </div>
        <!-- Visual countdown only; the seconds are hidden from screen readers -->
        <div
          v-if="item.state === 'counting' || item.state === 'retry'"
          class="mt-2 flex items-center gap-2"
        >
          <div class="h-1 flex-1 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
            <div
              class="undo-timer-fill h-full w-full origin-left rounded-full bg-primary"
              :style="progress(remaining, item.duration)"
            />
          </div>
          <span class="w-6 text-right text-xs tabular-nums text-muted-foreground" aria-hidden="true">
            {{ Math.ceil((remaining ?? 0) / 1000) }}
          </span>
        </div>
      </template>
    </UiToast>
    <UiToastViewport class="z-[60]" :style="viewportStyle" />
  </UiToastProvider>
</template>
