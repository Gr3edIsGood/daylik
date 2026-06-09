<script setup lang="ts">
const props = defineProps<{ title: string; show: boolean }>()
const emit  = defineEmits<{ close: [] }>()

// The redesign introduced a desktop "D-screen" look (centered cards, generous
// radius/shadow) — bottom sheets that stretch full-width make sense on mobile
// but look out of place on desktop, where the rest of the app now renders as
// centered floating surfaces. Mirror the same `isDesktop` split UiSheet uses.
const isDesktop = useIsDesktop()
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition-all duration-300"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition-all duration-200"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="props.show"
        class="fixed inset-0 z-50 flex"
        :class="isDesktop ? 'items-center justify-center p-6' : 'items-end'"
        style="background: var(--scrim, rgba(0,0,0,0.4)); backdrop-filter: blur(2px)"
        @click.self="emit('close')"
      >
        <Transition
          :enter-active-class="isDesktop ? 'transition-all duration-200 ease-out' : 'transition-transform duration-300 ease-out'"
          :enter-from-class="isDesktop ? 'opacity-0 scale-95' : 'translate-y-full'"
          :enter-to-class="isDesktop ? 'opacity-100 scale-100' : 'translate-y-0'"
        >
          <div
            v-if="props.show"
            class="d-modal-card flex flex-col bg-card border border-border"
            :class="isDesktop
              ? 'w-full max-w-[480px] max-h-[88vh] rounded-[20px] shadow-[var(--shadow-pop)]'
              : 'w-full max-h-[92vh] rounded-t-2xl border-b-0 shadow-xl'"
          >
            <div v-if="!isDesktop" class="flex justify-center pt-3 pb-1 flex-shrink-0">
              <div class="h-1 w-10 rounded-full bg-border" />
            </div>
            <div class="flex items-center justify-between px-5 pt-5 pb-3 flex-shrink-0" :class="isDesktop ? '' : 'px-4 pt-0'">
              <h2 class="text-lg font-bold tracking-tight">{{ props.title }}</h2>
              <button
                class="flex items-center justify-center w-8 h-8 rounded-lg hover:bg-muted transition-colors"
                @click="emit('close')"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
            <div class="flex-1 overflow-y-auto" :class="isDesktop ? 'px-5 pb-5' : 'px-4 pb-4'">
              <slot />
            </div>
            <div v-if="$slots.footer" class="flex-shrink-0 border-t border-border" :class="isDesktop ? 'px-5 py-4' : 'px-4 py-4'">
              <slot name="footer" />
            </div>
          </div>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.d-modal-card {
  box-shadow: var(--shadow-card);
}
</style>
