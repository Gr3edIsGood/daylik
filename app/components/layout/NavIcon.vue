<script setup lang="ts">
const props = defineProps<{ name: string; active?: boolean; size?: number; strokeWidth?: number }>()
</script>

<template>
  <svg
    :width="props.size ?? 23" :height="props.size ?? 23" viewBox="0 0 24 24" fill="none"
    stroke="currentColor"
    :stroke-width="props.strokeWidth ?? (props.active ? 2.4 : 2)"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <!-- today (calendar) -->
    <template v-if="name === 'today'">
      <rect x="3" y="4" width="18" height="17" rx="3" />
      <path d="M3 9h18M8 2v4M16 2v4" />
    </template>
    <!-- projects (4-square grid) -->
    <template v-else-if="name === 'projects'">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </template>
    <!-- routines (refresh + clock) -->
    <template v-else-if="name === 'routines'">
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v4h4" />
      <path d="M12 8v4l3 2" />
    </template>
    <!-- mic -->
    <template v-else-if="name === 'mic'">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </template>
    <!-- settings (gear) -->
    <template v-else-if="name === 'settings'">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M22 12h-3M5 12H2M19 5l-2 2M7 17l-2 2M19 19l-2-2M7 7 5 5" />
    </template>
    <!-- people (users) -->
    <template v-else-if="name === 'people'">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/>
      <circle cx="9" cy="7" r="4"/>
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>
    </template>
    <!-- library (book open) -->
    <template v-else-if="name === 'library'">
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
    </template>
    <!-- finance (wallet) -->
    <template v-else-if="name === 'finance'">
      <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/>
      <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>
    </template>
  </svg>
</template>
