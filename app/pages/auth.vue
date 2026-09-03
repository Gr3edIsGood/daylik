<script setup lang="ts">
import { KeyRound, Lock, Eye, EyeOff, Loader2, UserPlus, LogIn, Fingerprint } from '@lucide/vue'

definePageMeta({ layout: false })

const { t, locale, setLocale } = useI18n()
const { loggedIn, fetch: refreshSession } = useUserSession()

const {
  isSupported:     passkeySupported,
  isSecureContext: passkeySecure,
  errorMsg:        passkeyError,
  signIn:          passkeySignIn,
} = usePasskeys()
const passkeyLoading = ref(false)

const { data: status } = await useFetch('/api/auth/password-status')
const hasUsers = computed(() => (status.value?.userCount ?? 0) > 0)

// Default to register if no users yet, otherwise login
const mode = ref<'login' | 'register'>(hasUsers.value ? 'login' : 'register')

const username    = ref('')
const displayName = ref('')
const password    = ref('')
const confirmPw   = ref('')
const showPw      = ref(false)
const loading     = ref(false)
const error       = ref('')

function clearError() { error.value = '' }
function switchMode(m: 'login' | 'register') {
  mode.value = m
  error.value = ''
  password.value = ''
  confirmPw.value = ''
}

async function submit() {
  error.value = ''
  if (!username.value.trim()) { error.value = t('auth.error_username_empty'); return }
  if (!password.value)        { error.value = t('auth.error_pw_empty'); return }

  if (mode.value === 'register') {
    if (password.value.length < 6)            { error.value = t('auth.error_pw_short'); return }
    if (password.value !== confirmPw.value)   { error.value = t('auth.error_pw_mismatch'); return }
  }

  loading.value = true
  try {
    const endpoint = mode.value === 'register' ? '/api/auth/register' : '/api/auth/login'
    await $fetch(endpoint, {
      method: 'POST',
      body: {
        username:    username.value.trim(),
        password:    password.value,
        displayName: displayName.value.trim() || undefined,
      },
    })
    await refreshSession()   // ← sync client session state before navigating
    await navigateTo('/')
  }
  catch (e: any) {
    error.value = e?.data?.message ?? t('auth.error_generic')
  }
  finally {
    loading.value = false
  }
}

async function signInWithPasskey() {
  error.value = ''
  passkeyLoading.value = true
  try {
    // No username: discoverable credential, the browser picks the passkey.
    const ok = await passkeySignIn()
    if (ok) {
      await refreshSession()   // ← sync client session state before navigating
      await navigateTo('/')
      return
    }
    // A false result with no message means the user dismissed the OS sheet.
    if (passkeyError.value) error.value = passkeyError.value
  }
  catch {
    error.value = passkeyError.value || t('auth.passkey_failed')
  }
  finally {
    passkeyLoading.value = false
  }
}

if (loggedIn.value) await navigateTo('/')
</script>

<template>
  <div class="min-h-screen bg-background flex flex-col items-center justify-center px-6">

    <!-- Language switcher – top right -->
    <div class="fixed top-4 right-4 flex gap-1 p-1 rounded-xl bg-card border border-border shadow-sm">
      <button
        class="px-2.5 py-1 rounded-lg text-sm font-medium transition-colors"
        :class="locale === 'en' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
        @click="setLocale('en')"
      >🇬🇧 EN</button>
      <button
        class="px-2.5 py-1 rounded-lg text-sm font-medium transition-colors"
        :class="locale === 'ru' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
        @click="setLocale('ru')"
      >🇷🇺 RU</button>
    </div>

    <div class="w-full max-w-sm space-y-6">

      <!-- Logo -->
      <div class="text-center space-y-2">
        <div class="w-20 h-20 rounded-3xl bg-primary/10 flex items-center justify-center mx-auto">
          <KeyRound :size="36" class="text-primary" />
        </div>
        <h1 class="text-2xl font-bold tracking-tight">Daylik</h1>
        <p class="text-sm text-muted-foreground">{{ t('auth.tagline') }}</p>
      </div>

      <!-- Mode tabs (only show if users already exist) -->
      <UiTabs v-if="hasUsers" :model-value="mode" @update:model-value="switchMode($event as any)">
        <UiTabsList class="w-full">
          <UiTabsTrigger value="login" class="flex-1">
            <span class="flex items-center gap-1.5 whitespace-nowrap">
              <LogIn :size="14" /> {{ t('auth.tab_login') }}
            </span>
          </UiTabsTrigger>
          <UiTabsTrigger value="register" class="flex-1">
            <span class="flex items-center gap-1.5 whitespace-nowrap">
              <UserPlus :size="14" /> {{ t('auth.tab_register') }}
            </span>
          </UiTabsTrigger>
        </UiTabsList>
      </UiTabs>

      <!-- Form -->
      <div class="space-y-3">
        <!-- Username -->
        <UiInput
          v-model="username"
          :placeholder="t('auth.username_placeholder')"
          autocomplete="username"
          @keyup.enter="submit"
        />

        <!-- Display name (register only) -->
        <UiInput
          v-if="mode === 'register'"
          v-model="displayName"
          :placeholder="t('auth.display_name_placeholder')"
          @keyup.enter="submit"
        />

        <!-- Password -->
        <div class="relative">
          <UiInput
            v-model="password"
            :type="showPw ? 'text' : 'password'"
            :placeholder="t('auth.pw_placeholder')"
            class="pr-10"
            :autocomplete="mode === 'register' ? 'new-password' : 'current-password'"
            @keyup.enter="submit"
          />
          <button
            type="button"
            class="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            @click="showPw = !showPw"
          >
            <EyeOff v-if="showPw" :size="16" />
            <Eye v-else :size="16" />
          </button>
        </div>

        <!-- Confirm password (register only) -->
        <UiInput
          v-if="mode === 'register'"
          v-model="confirmPw"
          :type="showPw ? 'text' : 'password'"
          :placeholder="t('auth.pw_confirm_placeholder')"
          autocomplete="new-password"
          @keyup.enter="submit"
        />

        <!-- Submit -->
        <UiButton class="w-full h-12 text-base gap-3" :disabled="loading" @click="submit">
          <Loader2 v-if="loading" :size="20" class="animate-spin" />
          <UserPlus v-else-if="mode === 'register'" :size="18" />
          <Lock v-else :size="18" />
          {{ mode === 'register' ? t('auth.register') : t('auth.login') }}
        </UiButton>

        <!-- Error -->
        <p v-if="error" class="text-sm text-destructive text-center">{{ error }}</p>

        <!-- Passkey sign-in (login only) -->
        <template v-if="mode === 'login'">
          <div v-if="passkeySupported" class="space-y-3">
            <div class="flex items-center gap-3">
              <div class="flex-1 border-t border-border" />
              <span class="text-xs uppercase tracking-wider text-muted-foreground">{{ t('auth.passkey_or') }}</span>
              <div class="flex-1 border-t border-border" />
            </div>
            <UiButton
              variant="secondary"
              class="w-full h-12 text-base gap-3"
              :disabled="passkeyLoading"
              @click="signInWithPasskey"
            >
              <Loader2 v-if="passkeyLoading" :size="20" class="animate-spin" />
              <Fingerprint v-else :size="18" />
              {{ t('auth.passkey_signin') }}
            </UiButton>
          </div>
          <p v-else-if="!passkeySecure" class="text-xs text-muted-foreground text-center">
            {{ t('auth.passkey_insecure') }}
          </p>
        </template>
      </div>

    </div>
  </div>
</template>
