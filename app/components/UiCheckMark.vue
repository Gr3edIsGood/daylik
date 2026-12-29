<script setup lang="ts">
withDefaults(defineProps<{
  done?: boolean
  /** What gets checked off — read out by screen readers. */
  label: string
  /** Round marks repeat every day (routines), square ones are done once (tasks). */
  round?: boolean
  disabled?: boolean
}>(), { done: false, round: false, disabled: false })

const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <button
    type="button"
    role="checkbox"
    class="check"
    :class="{ round }"
    :aria-checked="done"
    :aria-label="label"
    :disabled="disabled"
    @click.stop="emit('toggle')"
  >
    <span class="box">
      <svg v-if="done" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 10 17 19 7" /></svg>
    </span>
  </button>
</template>

<style scoped>
/* The box is 20px; the button around it is the 44px touch target. */
.check { flex: none; display: grid; place-items: center; width: 44px; height: 48px; }
.check:disabled { opacity: 0.5; }
.box {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 1.5px solid var(--control);
  border-radius: var(--radius-sm);
  transition: background-color 120ms ease, border-color 120ms ease, transform 140ms var(--ease-out);
}
.round .box { border-radius: 50%; }
.check[aria-checked="true"] .box { background: var(--primary); border-color: var(--primary); }
.check:not(:disabled):active .box { transform: scale(0.9); }
svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: var(--primary-foreground);
  stroke-width: 3.2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
@media (hover: hover) and (pointer: fine) {
  .check:not(:disabled):hover .box { border-color: var(--primary); }
}
@media (prefers-reduced-motion: reduce) {
  .box { transition-property: background-color, border-color; }
  .check:not(:disabled):active .box { transform: none; }
}
</style>
