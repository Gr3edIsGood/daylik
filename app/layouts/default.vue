<script setup lang="ts">
import { Bell, BellOff, LogOut, Users, BookOpen, Wallet, Fingerprint, Trash2 } from '@lucide/vue'
import { useProjectsStore } from '~/stores/projects'
import { useTasksStore }    from '~/stores/tasks'
import { useRoutinesStore } from '~/stores/routines'
import { useContactsStore } from '~/stores/contacts'
import { useLibraryStore }  from '~/stores/library'
import { useFinanceStore }  from '~/stores/finance'
import { SUPPORTED_CURRENCIES } from '~/lib/money'
import { ACCENT_COLORS }    from '~/composables/useAccent'
import type { AccentColor } from '~/composables/useAccent'
import { UI_PRESETS, preloadPresetFonts } from '~/composables/useUiPreset'

const projectsStore = useProjectsStore()
const tasksStore    = useTasksStore()
const routinesStore = useRoutinesStore()
const contactsStore = useContactsStore()
const libraryStore  = useLibraryStore()
const financeStore  = useFinanceStore()

const { clear: clearSession, session, loggedIn } = useUserSession()
const { isDark, toggleDark }  = useTheme()
const { locale, setLocale, t } = useI18n()

const { showSettings, showVoice, showNewTask } = useAppState()
const { navConfig, toggle: toggleNav } = useNavConfig()
const { currency, setCurrency } = useCurrency()
const push = reactive(usePushNotifications())
const passkeys = reactive(usePasskeys())

const isDesktop = useIsDesktop()

// Real-time cross-device sync
useSync()

// UI preset (shape + font + surface combined)
const { currentPreset, setPreset } = useUiPreset()

// Pre-load all preset fonts when settings panel opens so previews render
watch(() => showSettings.value, (open) => { if (open) preloadPresetFonts() })

// Passkeys are only visible inside the sheet — fetch when it opens rather than
// on layout mount, so logged-out visitors never hit the endpoint.
watch(() => showSettings.value, (open) => { if (open && loggedIn.value) passkeys.refresh() })

const localeMap: Record<string, string> = { en: 'en-US', ru: 'ru-RU' }
function formatPasskeyDate(str: string) {
  return new Date(str).toLocaleDateString(localeMap[locale.value] ?? 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

// Accent color
const currentAccent = ref<AccentColor>('blue')
onMounted(() => {
  const stored = localStorage.getItem('daylik:accent') as AccentColor | null
  if (stored && ACCENT_COLORS.some(a => a.id === stored)) {
    currentAccent.value = stored
  }
  document.documentElement.setAttribute('data-accent', currentAccent.value)
})
function setAccent(id: AccentColor) {
  currentAccent.value = id
  localStorage.setItem('daylik:accent', id)
  document.documentElement.setAttribute('data-accent', id)
}

async function logout() {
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
  <div class="bg-background" style="min-height: 100dvh;">
    <!-- PWA offline / update banners -->
    <PwaBanner />
    <!-- ── Desktop layout (≥900px): sidebar + main ── -->
    <template v-if="isDesktop">
      <div style="display: flex; height: 100dvh; overflow: hidden;">
        <LayoutDesktopSidebar />
        <main style="flex: 1; min-width: 0; height: 100%; overflow-y: auto; position: relative;">
          <slot />
        </main>
      </div>
    </template>

    <!-- ── Mobile layout (<900px): bounded scroll + fixed bottom nav ── -->
    <template v-else>
      <div style="height: 100dvh; overflow: hidden;">
        <div style="height: 100%; overflow-y: auto; -webkit-overflow-scrolling: touch;">
          <slot />
        </div>
      </div>
      <LayoutBottomNav />
    </template>

    <!-- ── Global overlays (both breakpoints) ── -->
    <Teleport to="body">
      <!-- Voice capture sheet -->
      <Transition
        enter-active-class="transition-all duration-300 ease-out"
        enter-from-class="opacity-0"
        enter-to-class="opacity-100"
        leave-active-class="transition-all duration-200 ease-in"
        leave-from-class="opacity-100"
        leave-to-class="opacity-0"
      >
        <div
          v-if="showVoice"
          class="fixed inset-0 z-50 flex flex-col justify-end"
          style="background: var(--scrim); backdrop-filter: blur(2px)"
          @click.self="showVoice = false"
        >
          <div
            class="bg-card rounded-t-3xl"
            style="max-height: 92dvh; animation: sheet-up .32s cubic-bezier(.2,.85,.25,1)"
          >
            <div class="w-10 h-1.5 rounded-full bg-border mx-auto mt-3 mb-1" />
            <VoiceCapture @done="showVoice = false" />
          </div>
        </div>
      </Transition>

      <!-- Global new task modal (for desktop sidebar button) -->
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
          <p v-if="session?.user?.displayName" class="text-sm text-muted-foreground">
            {{ session.user.displayName }}
          </p>
        </UiSheetHeader>

        <div class="overflow-y-auto flex-1 space-y-6 py-4 pr-1">

          <!-- Theme -->
          <div>
            <p class="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3">
              {{ t('settings.appearance') }}
            </p>
            <div class="flex gap-3">
              <button
                class="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-sm font-semibold transition-colors"
                :class="!isDark ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border text-foreground'"
                @click="isDark && toggleDark()"
              >
                ☀️ {{ t('settings.theme_light') }}
              </button>
              <button
                class="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-sm font-semibold transition-colors"
                :class="isDark ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border text-foreground'"
                @click="!isDark && toggleDark()"
              >
                🌙 {{ t('settings.theme_dark') }}
              </button>
            </div>
          </div>

          <!-- Accent color -->
          <div>
            <p class="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3">
              {{ t('settings.accent') }}
            </p>
            <div class="flex gap-3 flex-wrap">
              <button
                v-for="ac in ACCENT_COLORS"
                :key="ac.id"
                :aria-label="ac.label"
                :title="ac.label"
                class="w-9 h-9 rounded-full grid place-items-center transition-transform active:scale-90"
                :style="{
                  background: ac.preview,
                  border: currentAccent === ac.id ? '3px solid var(--card)' : '3px solid transparent',
                  boxShadow: currentAccent === ac.id ? `0 0 0 2px ${ac.preview}` : 'none'
                }"
                @click="setAccent(ac.id)"
              >
                <span v-if="currentAccent === ac.id" class="text-white font-bold text-sm">✓</span>
              </button>
            </div>
          </div>

          <!-- UI Preset -->
          <div>
            <p class="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3">
              {{ t('settings.style') }}
            </p>
            <div class="grid grid-cols-2 gap-2.5">
              <button
                v-for="p in UI_PRESETS"
                :key="p.id"
                class="flex flex-col gap-2.5 p-3 rounded-xl border transition-all text-left"
                :class="currentPreset === p.id
                  ? 'bg-primary/10 border-primary'
                  : 'bg-secondary border-transparent hover:border-border'"
                @click="setPreset(p.id)"
              >
                <!-- Mini card: shows radius + shadow + font all at once -->
                <div
                  class="w-full h-11 flex items-center justify-center border"
                  :class="currentPreset === p.id ? 'bg-primary/15 border-primary/30' : 'bg-card border-border'"
                  :style="`
                    border-radius: ${p.cardRadius};
                    box-shadow: ${p.shadowCard};
                    font-family: ${p.fontFamily};
                  `"
                >
                  <span
                    class="text-[19px] font-bold leading-none"
                    :class="currentPreset === p.id ? 'text-primary' : 'text-foreground'"
                  >Aa</span>
                </div>
                <!-- Name + meta -->
                <div>
                  <p
                    class="text-[12px] font-semibold leading-none mb-1"
                    :class="currentPreset === p.id ? 'text-primary' : 'text-foreground'"
                  >{{ t(`settings.presets.${p.id}`) }}</p>
                  <p class="text-[10px] text-muted-foreground leading-none">
                    {{ p.fontFamily.split(',')[0].replace(/"/g, '') }} · {{ p.radius }}
                  </p>
                </div>
              </button>
            </div>
          </div>

          <!-- Language -->
          <div>
            <p class="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3">
              {{ t('settings.language') }}
            </p>
            <div class="flex gap-3">
              <button
                class="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-sm font-semibold transition-colors"
                :class="locale === 'en' ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border text-foreground'"
                @click="setLocale('en')"
              >
                🇬🇧 {{ t('settings.lang_en') }}
              </button>
              <button
                class="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-sm font-semibold transition-colors"
                :class="locale === 'ru' ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border text-foreground'"
                @click="setLocale('ru')"
              >
                🇷🇺 {{ t('settings.lang_ru') }}
              </button>
            </div>
          </div>

          <!-- Push notifications -->
          <div>
            <p class="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3">
              {{ t('push.title') }}
            </p>
            <template v-if="push.isSupported">
              <button
                class="w-full flex items-center justify-between h-11 rounded-xl border px-4 text-sm font-semibold transition-colors"
                :class="push.isEnabled ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border text-foreground'"
                :disabled="push.isLoading"
                @click="push.isEnabled ? push.disable() : push.enable()"
              >
                <span class="flex items-center gap-2">
                  <div v-if="push.isLoading" class="spinner w-4 h-4" />
                  <Bell v-else-if="push.isEnabled" :size="16" />
                  <BellOff v-else :size="16" />
                  {{ push.isLoading ? t('voice.saving') : push.isEnabled ? t('push.enabled') : t('push.disabled') }}
                </span>
                <span v-if="!push.isLoading" class="text-xs opacity-60">{{ push.isEnabled ? 'ON' : 'OFF' }}</span>
              </button>
              <p v-if="push.errorMsg" class="text-xs text-destructive mt-1.5 break-all">{{ push.errorMsg }}</p>
              <button
                v-if="push.isEnabled"
                class="mt-2 w-full h-9 rounded-xl border border-border text-xs text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
                @click="push.sendTestNotification()"
              >
                {{ t('push.test') }}
              </button>
            </template>
            <template v-else>
              <div class="rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
                {{ t('push.not_supported') }}
              </div>
            </template>
          </div>

          <!-- Passkeys -->
          <div>
            <p class="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3">
              {{ t('settings.passkeys') }}
            </p>
            <div
              v-if="!passkeys.isSupported"
              class="rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground"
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
                    <p class="flex items-center gap-2 text-sm font-semibold">
                      <span class="truncate">{{ pk.name }}</span>
                      <span
                        v-if="pk.backedUp"
                        class="flex-none px-1.5 py-0.5 rounded-md bg-primary/10 text-primary text-[10px] font-bold uppercase tracking-wider"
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
              <p v-else class="text-sm text-muted-foreground">{{ t('settings.passkey_none') }}</p>
              <button
                class="mt-2 w-full flex items-center justify-center gap-2 h-11 rounded-xl border border-border bg-card text-sm font-semibold text-foreground transition-colors"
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
            <p class="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3">
              {{ t('settings.nav_tabs') }}
            </p>
            <div class="space-y-2">
              <!-- People toggle -->
              <div class="flex items-center gap-3 px-4 py-3 rounded-xl bg-secondary">
                <Users :size="16" class="text-primary flex-none" />
                <span class="flex-1 text-sm font-semibold">{{ t('nav.people') }}</span>
                <button
                  class="rounded-full transition-all flex-none"
                  :style="{
                    width: '46px', height: '28px', padding: '3px',
                    background: navConfig.showPeople ? 'var(--primary)' : 'var(--border)',
                    display: 'flex',
                    justifyContent: navConfig.showPeople ? 'flex-end' : 'flex-start',
                  }"
                  @click="toggleNav('showPeople')"
                >
                  <span class="rounded-full bg-white w-[22px] h-[22px]" style="box-shadow: 0 1px 3px rgba(0,0,0,.25); transition: all .2s" />
                </button>
              </div>
              <!-- Library toggle -->
              <div class="flex items-center gap-3 px-4 py-3 rounded-xl bg-secondary">
                <BookOpen :size="16" class="text-primary flex-none" />
                <span class="flex-1 text-sm font-semibold">{{ t('nav.library') }}</span>
                <button
                  class="rounded-full transition-all flex-none"
                  :style="{
                    width: '46px', height: '28px', padding: '3px',
                    background: navConfig.showLibrary ? 'var(--primary)' : 'var(--border)',
                    display: 'flex',
                    justifyContent: navConfig.showLibrary ? 'flex-end' : 'flex-start',
                  }"
                  @click="toggleNav('showLibrary')"
                >
                  <span class="rounded-full bg-white w-[22px] h-[22px]" style="box-shadow: 0 1px 3px rgba(0,0,0,.25); transition: all .2s" />
                </button>
              </div>
              <!-- Finance toggle -->
              <div class="flex items-center gap-3 px-4 py-3 rounded-xl bg-secondary">
                <Wallet :size="16" class="text-primary flex-none" />
                <span class="flex-1 text-sm font-semibold">{{ t('nav.finance') }}</span>
                <button
                  class="rounded-full transition-all flex-none"
                  :style="{
                    width: '46px', height: '28px', padding: '3px',
                    background: navConfig.showFinance ? 'var(--primary)' : 'var(--border)',
                    display: 'flex',
                    justifyContent: navConfig.showFinance ? 'flex-end' : 'flex-start',
                  }"
                  @click="toggleNav('showFinance')"
                >
                  <span class="rounded-full bg-white w-[22px] h-[22px]" style="box-shadow: 0 1px 3px rgba(0,0,0,.25); transition: all .2s" />
                </button>
              </div>
            </div>
          </div>

          <!-- Currency -->
          <div>
            <p class="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3">
              {{ t('settings.currency') }}
            </p>
            <div class="grid grid-cols-4 gap-2">
              <button
                v-for="code in SUPPORTED_CURRENCIES"
                :key="code"
                class="flex items-center justify-center h-11 rounded-xl border text-sm font-semibold transition-colors"
                :class="currency === code ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border text-foreground'"
                @click="setCurrency(code)"
              >
                {{ code }}
              </button>
            </div>
            <p class="text-xs text-muted-foreground mt-2">{{ t('settings.currency_hint') }}</p>
          </div>

          <!-- Sign out -->
          <UiButton variant="outline" class="w-full gap-2 text-destructive hover:text-destructive" @click="logout">
            <LogOut :size="15" /> {{ t('settings.logout') }}
          </UiButton>
        </div>
      </UiSheetContent>
    </UiSheet>
  </div>
</template>
