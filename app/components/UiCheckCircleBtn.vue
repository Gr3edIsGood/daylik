<script setup lang="ts">
const props = withDefaults(defineProps<{
  done?: boolean
  size?: number
  color?: string
  disabled?: boolean
}>(), {
  done: false,
  size: 24,
  color: 'var(--primary)',
  disabled: false,
})

const emit = defineEmits<{ toggle: [] }>()
const bounce = ref(false)

function onClick(e: MouseEvent) {
  e.stopPropagation()
  if (props.disabled) return
  bounce.value = true
  emit('toggle')
}
</script>

<template>
  <button
    aria-label="toggle done"
    :disabled="props.disabled"
    :style="{
      width: size + 'px',
      height: size + 'px',
      borderRadius: '999px',
      flexShrink: 0,
      display: 'grid',
      placeItems: 'center',
      border: `2px solid ${done ? color : 'var(--border)'}`,
      background: done ? color : 'transparent',
      color: '#fff',
      transition: 'border-color .2s, background .2s',
      animation: bounce ? 'check-bounce .35s' : 'none',
    }"
    @click="onClick"
    @animationend="bounce = false"
  >
    <svg
      v-if="done"
      :width="size * 0.62"
      :height="size * 0.62"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="3"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M5 12.5 10 17 19 7" />
    </svg>
  </button>
</template>
