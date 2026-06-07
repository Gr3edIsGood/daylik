<script setup lang="ts">
import { Sun, Moon, LogOut, Bell, BellOff } from '@lucide/vue'
import { useProjectsStore } from '~/stores/projects'
import { useTasksStore }    from '~/stores/tasks'
import { useRoutinesStore } from '~/stores/routines'
import { useContactsStore } from '~/stores/contacts'
import { useLibraryStore }  from '~/stores/library'

const projectsStore = useProjectsStore()
const tasksStore    = useTasksStore()
const routinesStore = useRoutinesStore()
const contactsStore = useContactsStore()
const libraryStore  = useLibraryStore()

const { clear: clearSession, session } = useUserSession()
const { isDark, toggleDark }  = useTheme()
const { locale, setLocale, t } = useI18n()

const showSettings = ref(false)
// reactive() unwraps nested refs so push.isEnabled gives boolean, not Ref object
const push = reactive(usePushNotifications())

async function logout() {
  await clearSession()
  await navigateTo('/auth')
}

if (import.meta.client) {
  await Promise.all([
    projectsStore.hydrate().catch((e: unknown) => console.warn('projects hydration failed', e)),
    tasksStore.hydrate().catch((e: unknown) => console.warn('tasks hydration failed', e)),
    routinesStore.hydrate().catch((e: unknown) => console.warn('routines hydration failed', e)),
    contactsStore.hydrate().catch((e: unknown) => console.warn('contacts hydration failed', e)),
    libraryStore.hydrate().catch((e: unknown) => console.warn('library hydration failed', e)),
  ])
}
</script>

<template>
  <div class="min-h-screen bg-background">
    <slot />
    <LayoutBottomNav @open-settings="showSettings = true" />
    <VoiceBubble />

    <!-- Settings sheet -->
    <UiSheet :open="showSettings" @update:open="showSettings = $event">
      <UiSheetContent side="bottom" class="flex flex-col" style="max-height: 85dvh; padding-bottom: env(safe-area-inset-bottom)">
        <UiSheetHeader class="flex-shrink-0 pb-2">
          <UiSheetTitle>{{ t('settings.title') }}</UiSheetTitle>
          <p v-if="session?.user?.displayName" class="text-sm text-muted-foreground">
            {{ session.user.displayName }}
          </p>
        </UiSheetHeader>

        <!-- Scrollable content -->
        <div class="overflow-y-auto flex-1 space-y-6 py-4 pr-1">
          <!-- Theme -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
              {{ t('settings.appearance') }}
            </p>
            <div class="flex gap-3">
              <button
                class="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-sm font-medium transition-colors"
                :class="!isDark ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border text-foreground'"
                @click="isDark && toggleDark()"
              >
                <Sun :size="16" /> {{ t('settings.theme_light') }}
              </button>
              <button
                class="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-sm font-medium transition-colors"
                :class="isDark ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border text-foreground'"
                @click="!isDark && toggleDark()"
              >
                <Moon :size="16" /> {{ t('settings.theme_dark') }}
              </button>
            </div>
          </div>

          <!-- Language -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
              {{ t('settings.language') }}
            </p>
            <div class="flex gap-3">
              <button
                class="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-sm font-medium transition-colors"
                :class="locale === 'en' ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border text-foreground'"
                @click="setLocale('en')"
              >
                🇬🇧 {{ t('settings.lang_en') }}
              </button>
              <button
                class="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-sm font-medium transition-colors"
                :class="locale === 'ru' ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border text-foreground'"
                @click="setLocale('ru')"
              >
                🇷🇺 {{ t('settings.lang_ru') }}
              </button>
            </div>
          </div>

          <!-- Push notifications -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
              {{ t('push.title') }}
            </p>
            <template v-if="push.isSupported">
              <button
                class="w-full flex items-center justify-between h-11 rounded-xl border px-4 text-sm font-medium transition-colors"
                :class="push.isEnabled ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border text-foreground'"
                :disabled="push.isLoading"
                @click="push.isEnabled ? push.disable() : push.enable()"
              >
                <span class="flex items-center gap-2">
                  <div v-if="push.isLoading" class="spinner w-4 h-4" />
                  <Bell v-else-if="push.isEnabled" :size="16" />
                  <BellOff v-else :size="16" />
                  {{ push.isLoading ? t('common.saving') : push.isEnabled ? t('push.enabled') : t('push.disabled') }}
                </span>
                <span v-if="!push.isLoading" class="text-xs opacity-60">{{ push.isEnabled ? 'ON' : 'OFF' }}</span>
              </button>
              <!-- Show any error -->
              <p v-if="push.errorMsg" class="text-xs text-destructive mt-1.5 break-all">{{ push.errorMsg }}</p>
              <!-- Test button when enabled -->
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

          <!-- Sign out -->
          <UiButton variant="outline" class="w-full gap-2 text-destructive hover:text-destructive" @click="logout">
            <LogOut :size="15" /> {{ t('settings.logout') }}
          </UiButton>
        </div>
      </UiSheetContent>
    </UiSheet>
  </div>
</template>
