<script setup lang="ts">
import { LogOut, Fingerprint, Trash2 } from '@lucide/vue'
import { useProjectsStore } from '~/stores/projects'
import { useTasksStore }    from '~/stores/tasks'
import { useRoutinesStore } from '~/stores/routines'
import { useContactsStore } from '~/stores/contacts'
import { useLibraryStore }  from '~/stores/library'
import { useFinanceStore }  from '~/stores/finance'
import { usePendingDeletions } from '~/stores/pendingDeletions'
import { SUPPORTED_CURRENCIES } from '~/lib/money'
import { pendingPlusPayment } from '~/lib/plusPayment'

const projectsStore = useProjectsStore()
const tasksStore    = useTasksStore()
const routinesStore = useRoutinesStore()
const contactsStore = useContactsStore()
const libraryStore  = useLibraryStore()
const financeStore  = useFinanceStore()
const pendingDeletions = usePendingDeletions()

const { clear: clearSession, session, loggedIn } = useUserSession()
const { isDark, toggleDark }  = useTheme()
const { locale, setLocale, t } = useI18n()

const { showSettings, showVoice, showNewTask } = useAppState()
const { navConfig, toggle: toggleNav } = useNavConfig()
const optionalTabs = computed(() => [
  { key: 'showPeople'  as const, label: t('nav.people') },
  { key: 'showLibrary' as const, label: t('nav.library') },
  { key: 'showFinance' as const, label: t('nav.finance') },
])
const { currency, setCurrency } = useCurrency()
const push = reactive(usePushNotifications())
const passkeys = reactive(usePasskeys())

const isDesktop = useIsDesktop()
const route = useRoute()

// When the voice panel closes, return the focus to whatever opened it.
let voiceOpener: HTMLElement | null = null
watch(showVoice, (open) => {
  if (!import.meta.client) return
  if (open) voiceOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  else {
    voiceOpener?.focus()
    voiceOpener = null
  }
})

// Real-time cross-device sync
useSync()

// While a just-started payment is pending, open settings so the Daylik+ section
// can wait for the server to confirm it. The provider's return URL is not trusted.
watch(loggedIn, (logged) => {
  if (logged && pendingPlusPayment()) showSettings.value = true
}, { immediate: true })

// Passkeys are only visible inside the sheet — fetch when it opens rather than
// on layout mount, so logged-out visitors never hit the endpoint.
watch(() => showSettings.value, (open) => { if (open && loggedIn.value) passkeys.refresh() })

const localeMap: Record<string, string> = { en: 'en-US', ru: 'ru-RU' }
function formatPasskeyDate(str: string) {
  return new Date(str).toLocaleDateString(localeMap[locale.value] ?? 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

async function logout() {
  // Deletions still in their undo window belong to this session: send them now.
  await pendingDeletions.flush()
  await clearSession()
  // Sign-out is only reachable from inside the settings sheet, so it is always
  // left open. useAppState's refs are module-level singletons that outlive the
  // route change, so without this the next session mounts with a stale open
  // overlay — and any watcher keyed on it never re-fires.
  showSettings.value = false
  showVoice.value    = false
  showNewTask.value  = false
  // Pinia stores are singletons that persist across client-side navigation in SPA
  // mode — without resetting them, the next user sees the previous user's cached
  // data (or a blank page until a hard reload re-hydrates everything).
  projectsStore.$reset()
  tasksStore.$reset()
  routinesStore.$reset()
  contactsStore.$reset()
  libraryStore.$reset()
  financeStore.$reset()
  pendingDeletions.$reset()
  await navigateTo('/auth')
}

async function hydrateAll() {
  await Promise.all([
    projectsStore.hydrate().catch((e: unknown) => console.warn('projects hydration failed', e)),
    tasksStore.hydrate().catch((e: unknown) => console.warn('tasks hydration failed', e)),
    routinesStore.hydrate().catch((e: unknown) => console.warn('routines hydration failed', e)),
    contactsStore.hydrate().catch((e: unknown) => console.warn('contacts hydration failed', e)),
    libraryStore.hydrate().catch((e: unknown) => console.warn('library hydration failed', e)),
    // The finance endpoint seeds a starter account + categories on its first
    // hit, so it is only touched for users who actually enabled the module.
    navConfig.value.showFinance
      ? financeStore.hydrate().catch((e: unknown) => console.warn('finance hydration failed', e))
      : Promise.resolve(),
  ])
}

if (import.meta.client) {
  await hydrateAll()
}

// Re-hydrate whenever the user logs in (handles: login after logout where
// layout stays mounted, or any case where initial hydration had no session)
watch(loggedIn, async (v) => {
  if (!v || !import.meta.client) return
  await hydrateAll()
})

// Enabling Finance mid-session: pull the data so Today's money line and the
// nav tab work without a reload.
watch(() => navConfig.value.showFinance, (on) => {
  if (!on || !import.meta.client) return
  financeStore.hydrate().catch((e: unknown) => console.warn('finance hydration failed', e))
})
</script>

<template>
  <div class="app bg-background">
    <!-- PWA offline / update banners -->
    <PwaBanner />

    <!-- Delete-undo toasts (10 s window, pause on hover/focus/blur) -->
    <UndoToaster />

    <main class="app-main"><slot /></main>
    <!-- /voice is the assistant itself, a second input there would compete with it -->
    <div v-if="route.path !== '/voice'" class="app-composer"><LayoutComposer /></div>
    <LayoutAppNav class="app-nav" />

    <!-- ── Assistant: a docked third column on desktop, fullscreen chat on phones ── -->
    <!-- Closing drops nothing (state is shared + persisted), so no surface here needs a scrim. -->
    <aside
      v-if="showVoice && isDesktop"
      class="voice-panel flex flex-col overflow-hidden border-l border-border bg-card"
      :aria-label="t('voice.panel_title')"
    >
      <AssistantPanelHeader @collapse="showVoice = false" />
      <VoiceCapture class="min-h-0 flex-1" @done="showVoice = false" @cancel="showVoice = false" />
    </aside>

    <Teleport to="body">
      <!-- Phone: the chat takes the whole screen — a fixed surface, not a dismissible sheet. -->
      <Transition name="voice" :duration="{ enter: 300, leave: 200 }">
        <div
          v-if="showVoice && !isDesktop"
          class="voice-full fixed inset-0 z-50 flex flex-col bg-card"
          style="padding-bottom: env(safe-area-inset-bottom)"
        >
          <AssistantPanelHeader @collapse="showVoice = false" />
          <VoiceCapture class="min-h-0 flex-1" @done="showVoice = false" @cancel="showVoice = false" />
        </div>
      </Transition>

      <!-- Global new task modal (opened from the composer) -->
      <ModalsTaskModal
        :show="showNewTask"
        :task="null"
        @close="showNewTask = false"
        @saved="showNewTask = false"
      />
    </Teleport>

    <!-- Settings sheet -->
    <UiSheet :open="showSettings" @update:open="showSettings = $event">
      <UiSheetContent
        :side="isDesktop ? 'right' : 'bottom'"
        class="flex flex-col"
        :style="isDesktop
          ? 'width: 360px; max-height: 100dvh; padding-bottom: 16px;'
          : 'max-height: 88dvh; padding-bottom: env(safe-area-inset-bottom)'"
      >
        <UiSheetHeader class="flex-shrink-0 pb-2">
          <UiSheetTitle>{{ t('settings.title') }}</UiSheetTitle>
          <p v-if="session?.user?.displayName" class="text-base text-muted-foreground">
            {{ session.user.displayName }}
          </p>
        </UiSheetHeader>

        <div class="overflow-y-auto flex-1 space-y-6 py-4 pr-1">

          <DaylikPlusSettings v-if="loggedIn" @restored="hydrateAll" />

          <!-- Theme -->
          <div>
            <p class="section-title mb-3">
              {{ t('settings.appearance') }}
            </p>
            <div class="flex gap-3">
              <button
                class="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-base font-semibold transition-colors"
                :class="!isDark ? 'bg-foreground text-background border-foreground' : 'bg-card border-border text-foreground'"
                @click="isDark && toggleDark()"
              >
                {{ t('settings.theme_light') }}
              </button>
              <button
                class="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-base font-semibold transition-colors"
                :class="isDark ? 'bg-foreground text-background border-foreground' : 'bg-card border-border text-foreground'"
                @click="!isDark && toggleDark()"
              >
                {{ t('settings.theme_dark') }}
              </button>
            </div>
          </div>

          <!-- Language -->
          <div>
            <p class="section-title mb-3">
              {{ t('settings.language') }}
            </p>
            <div class="flex gap-3">
              <button
                class="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-base font-semibold transition-colors"
                :class="locale === 'en' ? 'bg-foreground text-background border-foreground' : 'bg-card border-border text-foreground'"
                @click="setLocale('en')"
              >
                {{ t('settings.lang_en') }}
              </button>
              <button
                class="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-base font-semibold transition-colors"
                :class="locale === 'ru' ? 'bg-foreground text-background border-foreground' : 'bg-card border-border text-foreground'"
                @click="setLocale('ru')"
              >
                {{ t('settings.lang_ru') }}
              </button>
            </div>
          </div>

          <!-- Push notifications -->
          <div>
            <p class="section-title mb-3">
              {{ t('push.title') }}
            </p>
            <template v-if="push.isSupported">
              <label class="flex min-h-11 items-center gap-3">
                <span class="flex-1">{{ push.isLoading ? t('voice.saving') : t('push.toggle') }}</span>
                <UiSwitch
                  :model-value="push.isEnabled"
                  :disabled="push.isLoading"
                  @update:model-value="push.isEnabled ? push.disable() : push.enable()"
                />
              </label>
              <p v-if="push.errorMsg" class="text-xs text-destructive mt-1.5 break-all">{{ push.errorMsg }}</p>
            </template>
            <template v-else>
              <div class="rounded-xl border border-dashed border-border px-4 py-3 text-base text-muted-foreground">
                {{ t('push.not_supported') }}
              </div>
            </template>
          </div>

          <!-- Passkeys -->
          <div>
            <p class="section-title mb-3">
              {{ t('settings.passkeys') }}
            </p>
            <div
              v-if="!passkeys.isSupported"
              class="rounded-xl border border-dashed border-border px-4 py-3 text-base text-muted-foreground"
            >
              {{ passkeys.isSecureContext ? t('settings.passkey_unsupported') : t('settings.passkey_insecure') }}
            </div>
            <template v-else>
              <div v-if="passkeys.items.length" class="space-y-2">
                <div
                  v-for="pk in passkeys.items"
                  :key="pk.id"
                  class="flex items-center gap-3 px-4 py-3 rounded-xl bg-secondary"
                >
                  <div class="flex-1 min-w-0">
                    <p class="flex items-center gap-2 text-base font-semibold">
                      <span class="truncate">{{ pk.name }}</span>
                      <span
                        v-if="pk.backedUp"
                        class="flex-none px-1.5 py-0.5 rounded-md bg-primary/10 text-primary text-xs"
                      >{{ t('settings.passkey_synced') }}</span>
                    </p>
                    <p class="text-xs text-muted-foreground truncate">
                      {{ t('settings.passkey_added', { date: formatPasskeyDate(pk.createdAt) }) }} ·
                      {{ pk.lastUsedAt
                        ? t('settings.passkey_last_used', { date: formatPasskeyDate(pk.lastUsedAt) })
                        : t('settings.passkey_never_used') }}
                    </p>
                  </div>
                  <button
                    class="flex-none text-muted-foreground hover:text-destructive transition-colors"
                    :aria-label="t('settings.passkey_remove')"
                    :title="t('settings.passkey_remove')"
                    @click="passkeys.remove(pk.id)"
                  >
                    <Trash2 :size="16" />
                  </button>
                </div>
              </div>
              <p v-else class="text-base text-muted-foreground">{{ t('settings.passkey_none') }}</p>
              <button
                class="mt-2 w-full flex items-center justify-center gap-2 h-11 rounded-xl border border-border bg-card text-base font-semibold text-foreground transition-colors"
                :disabled="passkeys.isLoading"
                @click="passkeys.add()"
              >
                <div v-if="passkeys.isLoading" class="spinner w-4 h-4" />
                <Fingerprint v-else :size="16" />
                {{ passkeys.isLoading ? t('settings.passkey_adding') : t('settings.passkey_add') }}
              </button>
              <p v-if="passkeys.errorMsg" class="text-xs text-destructive mt-1.5 break-all">{{ passkeys.errorMsg }}</p>
            </template>
          </div>

          <!-- Nav tabs: People, Library & Finance toggles -->
          <div>
            <p class="section-title mb-1">
              {{ t('settings.nav_tabs') }}
            </p>
            <div class="rows">
              <label v-for="tab in optionalTabs" :key="tab.key" class="flex min-h-12 items-center gap-3">
                <span class="flex-1">{{ tab.label }}</span>
                <UiSwitch :model-value="navConfig[tab.key]" @update:model-value="toggleNav(tab.key)" />
              </label>
            </div>
          </div>

          <!-- Currency -->
          <div>
            <p class="section-title mb-3">
              {{ t('settings.currency') }}
            </p>
            <div class="grid grid-cols-4 gap-2">
              <button
                v-for="code in SUPPORTED_CURRENCIES"
                :key="code"
                class="flex items-center justify-center h-11 rounded-xl border text-base font-semibold transition-colors"
                :class="currency === code ? 'bg-foreground text-background border-foreground' : 'bg-card border-border text-foreground'"
                @click="setCurrency(code)"
              >
                {{ code }}
              </button>
            </div>
            <p class="text-xs text-muted-foreground mt-2">{{ t('settings.currency_hint') }}</p>
          </div>

          <!-- Open-source licenses: also the speech recognizer's GPLv3 legal notices -->
          <UiButton as-child variant="outline" class="w-full">
            <NuxtLink to="/licenses" @click="showSettings = false">{{ t('settings.licenses') }}</NuxtLink>
          </UiButton>

          <!-- Sign out -->
          <UiButton variant="outline" class="w-full gap-2 text-destructive hover:text-destructive" @click="logout">
            <LogOut :size="15" /> {{ t('settings.logout') }}
          </UiButton>
        </div>
      </UiSheetContent>
    </UiSheet>
  </div>
</template>

<style scoped>
.app {
  display: grid;
  grid-template: "main" minmax(0, 1fr) "composer" auto "nav" auto / minmax(0, 1fr);
  height: 100dvh;
  overflow: hidden;
}
.app-main { grid-area: main; position: relative; overflow-y: auto; overscroll-behavior: contain; }
.app-composer { grid-area: composer; }
.app-nav { grid-area: nav; }

@media (min-width: 900px) {
  .app { grid-template: "nav main voice" minmax(0, 1fr) "nav composer voice" auto / 208px 1fr auto; }
  /* Pages are centred: the same gutter on both keeps the composer's edges on the page's. */
  .app-main, .app-composer { scrollbar-gutter: stable both-edges; }
  .app-composer { overflow: hidden; }
  /* The voice panel is the app's third column: tasks stay visible and clickable. */
  .voice-panel { grid-area: voice; width: min(400px, 36vw); animation: panel-in 220ms var(--ease-out); }
}
@keyframes panel-in {
  from { opacity: 0; transform: translateX(16px); }
}

/* Phone: the chat is fullscreen — it slides up over the page, nothing behind it to misclick. */
.voice-enter-active.voice-full { transition: transform 300ms var(--ease-out), opacity 300ms var(--ease-out); }
.voice-leave-active.voice-full { transition: transform 200ms var(--ease-out), opacity 200ms var(--ease-out); }
.voice-enter-from.voice-full,
.voice-leave-to.voice-full { transform: translateY(100%); opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .voice-panel { animation: none; }
  .voice-enter-from.voice-full,
  .voice-leave-to.voice-full { opacity: 0; transform: none; }
}
</style>
