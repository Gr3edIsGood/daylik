<script setup lang="ts">
import { ArrowUp, Mic, Plus } from '@lucide/vue'
import { ASSISTANT_LIMITS } from '#shared/assistant'

// The one way to add anything, on every screen. Text and speech both go to the
// assistant; the plus opens the plain task form, which also works without it.
const { t } = useI18n()
const { openVoice, showNewTask, pageWidth } = useAppState()

const text = ref('')

function submit() {
  const input = text.value.trim()
  if (!input) return
  text.value = ''
  openVoice({ text: input })
}
</script>

<template>
  <form class="composer" :style="{ '--page-width': `${pageWidth}px` }" @submit.prevent="submit">
    <button type="button" class="action" :aria-label="t('act.newTask')" :title="t('act.newTask')" @click="showNewTask = true">
      <Plus :size="22" aria-hidden="true" />
    </button>
    <input
      v-model="text"
      class="field"
      :maxlength="ASSISTANT_LIMITS.maxInputChars"
      :aria-label="t('composer.label')"
      :placeholder="t('composer.placeholder')"
      enterkeyhint="send"
      autocomplete="off"
    >
    <button v-if="text.trim()" type="submit" class="action" :aria-label="t('voice.send')">
      <ArrowUp :size="22" aria-hidden="true" />
    </button>
    <button v-else type="button" class="action" :aria-label="t('voice.mic_start')" :title="t('voice.mic_start')" @click="openVoice({ listen: true })">
      <Mic :size="22" aria-hidden="true" />
    </button>
  </form>
</template>

<style scoped>
.composer {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 8px 12px;
  padding: 0 4px;
  border-radius: var(--radius-2xl);
  background: var(--secondary);
}
.composer:has(.field:focus) { box-shadow: inset 0 0 0 2px var(--ring); }
.field {
  flex: 1;
  min-width: 0;
  height: 52px;
  background: none;
  outline: none;
}
.field::placeholder { color: var(--muted-foreground); opacity: 1; }
.action {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: var(--radius-md);
  color: var(--primary);
}
@media (min-width: 900px) {
  /* The same column as the page above it. */
  .composer { width: min(var(--page-width), 100% - 112px); margin: 12px auto 24px; }
}
</style>
