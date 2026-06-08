<script setup lang="ts">
const props = withDefaults(defineProps<{
  value?: number
  size?: number
  stroke?: number
  color?: string
}>(), {
  value: 0,
  size: 80,
  stroke: 8,
  color: 'var(--primary)',
})

const r   = computed(() => (props.size - props.stroke) / 2)
const c   = computed(() => 2 * Math.PI * r.value)
const off = computed(() => c.value - (Math.min(100, Math.max(0, props.value)) / 100) * c.value)
</script>

<template>
  <div :style="{ position: 'relative', width: size + 'px', height: size + 'px', flexShrink: 0 }">
    <svg :width="size" :height="size" :style="{ transform: 'rotate(-90deg)' }">
      <circle
        :cx="size / 2" :cy="size / 2" :r="r"
        fill="none" stroke="var(--ring-track)" :stroke-width="stroke"
      />
      <circle
        :cx="size / 2" :cy="size / 2" :r="r"
        fill="none" :stroke="color" :stroke-width="stroke"
        stroke-linecap="round"
        :stroke-dasharray="c"
        :stroke-dashoffset="off"
        style="transition: stroke-dashoffset .8s cubic-bezier(.2,.8,.2,1)"
      />
    </svg>
    <div style="position: absolute; inset: 0; display: grid; place-items: center;">
      <slot />
    </div>
  </div>
</template>
