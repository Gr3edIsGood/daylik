import type { Passkey } from '~/types'

function errorMessage(e: unknown): string {
  if (e && typeof e === 'object') {
    const data = 'data' in e ? e.data : undefined
    if (data && typeof data === 'object' && 'message' in data && typeof data.message === 'string') {
      return data.message
    }
    if ('message' in e && typeof e.message === 'string') return e.message
  }
  return String(e)
}

export function usePasskeys() {
  const { register, authenticate, isSupported: apiSupported } = useWebAuthn()
  const { session } = useUserSession()
  const { t }       = useI18n()

  const isSupported     = ref(false)
  // Optimistic until mounted: `!isSupported && isSecureContext` renders nothing,
  // so the first paint can't flash the "you're on plain HTTP" warning at users
  // who are in fact on HTTPS.
  const isSecureContext = ref(true)
  const items           = ref<Passkey[]>([])
  const isLoading       = ref(false)
  const errorMsg        = ref('')

  onMounted(() => {
    // WebAuthn only exists in a secure context (HTTPS or localhost). Served over
    // plain HTTP on a LAN IP, `window.PublicKeyCredential` is simply undefined —
    // that is not "your browser is too old", so callers get both flags and can
    // tell the two situations apart in the UI.
    isSecureContext.value = window.isSecureContext
    isSupported.value     = apiSupported.value && window.PublicKeyCredential !== undefined
  })

  async function refresh() {
    try {
      items.value = await $fetch<Passkey[]>('/api/webauthn/credentials')
    }
    catch (e: unknown) {
      console.warn('[passkeys] refresh failed:', e)
      errorMsg.value = errorMessage(e)
    }
  }

  async function add(): Promise<boolean> {
    isLoading.value = true
    errorMsg.value = ''
    try {
      // nuxt-auth-utils ships `User` as an empty interface for apps to augment;
      // this one doesn't, so name the shape the login endpoint actually stores.
      const user = session.value?.user as { username?: string, displayName?: string } | undefined
      const ok = await register({
        userName:    user?.username ?? '',
        displayName: user?.displayName ?? user?.username ?? '',
        label:       guessDeviceName(),
      })
      if (!ok) return false
      await refresh()
      return true
    }
    catch (e: unknown) {
      const name = e && typeof e === 'object' && 'name' in e ? e.name : ''
      // Dismissing the OS passkey sheet rejects with NotAllowedError — a
      // deliberate user action, not a failure worth painting red.
      if (name === 'NotAllowedError') return false
      // excludeCredentials did its job: this authenticator already holds a
      // passkey for the account. Say so instead of leaking the spec wording.
      if (name === 'InvalidStateError') {
        errorMsg.value = t('settings.passkey_duplicate')
        return false
      }
      console.error('[passkeys] add() error:', e)
      errorMsg.value = errorMessage(e)
      return false
    }
    finally {
      isLoading.value = false
    }
  }

  async function remove(id: string) {
    isLoading.value = true
    errorMsg.value = ''
    try {
      await $fetch(`/api/webauthn/credentials/${encodeURIComponent(id)}`, { method: 'DELETE' })
      await refresh()
    }
    catch (e: unknown) {
      console.error('[passkeys] remove() error:', e)
      errorMsg.value = errorMessage(e)
    }
    finally {
      isLoading.value = false
    }
  }

  async function signIn(userName?: string): Promise<boolean> {
    isLoading.value = true
    errorMsg.value = ''
    try {
      // No userName → discoverable credential: the browser picks the passkey.
      return await authenticate(userName)
    }
    catch (e: unknown) {
      if (e && typeof e === 'object' && 'name' in e && e.name === 'NotAllowedError') return false
      console.error('[passkeys] signIn() error:', e)
      errorMsg.value = errorMessage(e)
      return false
    }
    finally {
      isLoading.value = false
    }
  }

  return { isSupported, isSecureContext, items, isLoading, errorMsg, refresh, add, remove, signIn }
}

function guessDeviceName(): string {
  const ua = navigator.userAgent
  if (ua.includes('iPhone'))  return 'iPhone'
  if (ua.includes('iPad'))    return 'iPad'
  if (ua.includes('Android')) return 'Android'
  if (ua.includes('Mac'))     return 'Mac'
  if (ua.includes('Windows')) return 'Windows'
  if (ua.includes('Linux'))   return 'Linux'
  return 'Passkey'
}
