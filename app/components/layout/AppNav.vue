<script setup lang="ts">
// One list of sections for both breakpoints: a bar under the page on phones,
// a column beside it from 900px.
const route = useRoute()
const { t } = useI18n()
const { showSettings } = useAppState()
const { navConfig } = useNavConfig()

const items = computed(() => [
  { to: '/',         label: t('nav.today') },
  { to: '/projects', label: t('nav.projects') },
  { to: '/routines', label: t('nav.routines') },
  ...(navConfig.value.showPeople  ? [{ to: '/people',  label: t('nav.people') }]  : []),
  ...(navConfig.value.showLibrary ? [{ to: '/library', label: t('nav.library') }] : []),
  ...(navConfig.value.showFinance ? [{ to: '/finance', label: t('nav.finance') }] : []),
])

function isActive(path: string) {
  return path === '/' ? route.path === '/' : route.path.startsWith(path)
}
</script>

<template>
  <nav class="nav" :aria-label="t('nav.label')">
    <div class="brand">daylik</div>
    <NuxtLink
      v-for="item in items"
      :key="item.to"
      :to="item.to"
      class="item"
      :aria-current="isActive(item.to) ? 'page' : undefined"
    >{{ item.label }}</NuxtLink>
    <button class="item settings" @click="showSettings = true">{{ t('settings.title') }}</button>
  </nav>
</template>

<style scoped>
.nav {
  display: flex;
  overflow-x: auto;
  scrollbar-width: none;
  border-top: 1px solid var(--border);
  padding-bottom: env(safe-area-inset-bottom);
}
.item {
  flex: 1 0 auto;
  display: grid;
  place-items: center;
  min-height: 50px;
  padding: 0 3px;
  font-size: var(--text-xs);
  color: var(--muted-foreground);
  transition: color 150ms ease;
}
.item[aria-current] {
  color: var(--foreground);
  font-weight: 600;
  box-shadow: inset 0 2px 0 var(--foreground);
}
.item:focus-visible { outline-offset: -2px; }
.brand, .settings { display: none; }

@media (min-width: 900px) {
  .nav {
    flex-direction: column;
    border-top: 0;
    border-right: 1px solid var(--border);
    padding: 32px 0 20px;
  }
  .item {
    flex: none;
    place-items: center start;
    min-height: 44px;
    padding: 0 16px 0 28px;
    font-size: 1rem;
  }
  .item[aria-current] { box-shadow: inset 2px 0 0 var(--foreground); }
  .brand { display: block; padding: 0 0 26px 28px; font-size: 1.25rem; font-weight: 600; letter-spacing: -0.02em; }
  .settings { display: grid; margin-top: auto; }
}
@media (hover: hover) and (pointer: fine) {
  .item:hover { color: var(--foreground); }
}
</style>
