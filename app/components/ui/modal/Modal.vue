<script setup lang="ts">
const props = defineProps<{ title: string; show: boolean }>()
const emit  = defineEmits<{ close: [] }>()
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
        class="fixed inset-0 z-50 bg-black/40 flex items-end"
        @click.self="emit('close')"
      >
        <Transition
          enter-active-class="transition-transform duration-300 ease-out"
          enter-from-class="translate-y-full"
          enter-to-class="translate-y-0"
        >
          <div
            v-if="props.show"
            class="w-full max-h-[92vh] flex flex-col rounded-t-2xl bg-card border-t border-border shadow-xl"
          >
            <div class="flex justify-center pt-3 pb-1 flex-shrink-0">
              <div class="h-1 w-10 rounded-full bg-border" />
            </div>
            <div class="flex items-center justify-between px-4 pb-3 flex-shrink-0">
              <h2 class="text-lg font-semibold">{{ props.title }}</h2>
              <button
                class="flex items-center justify-center w-8 h-8 rounded-lg hover:bg-muted transition-colors"
                @click="emit('close')"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
            <div class="flex-1 overflow-y-auto px-4 pb-4">
              <slot />
            </div>
            <div v-if="$slots.footer" class="px-4 py-4 flex-shrink-0 border-t border-border">
              <slot name="footer" />
            </div>
          </div>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>
