export function usePushNotifications() {
  const isSupported = ref(false)
  const isEnabled   = ref(false)
  const isLoading   = ref(false)
  const errorMsg    = ref('')

  onMounted(async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return
    isSupported.value = true

    try {
      const reg = await navigator.serviceWorker.getRegistration('/')
      if (!reg) return
      const sub = await reg.pushManager.getSubscription()
      isEnabled.value = !!sub
      if (sub) {
        // Re-sync on every app open: heals Android endpoint rotation
        // (server upserts by endpoint) and keeps the device timezone fresh.
        $fetch('/api/push/subscribe', {
          method: 'POST',
          body: {
            subscription: sub.toJSON(),
            tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
        }).catch(() => {})
      }
    }
    catch (e) {
      console.warn('[push] getSubscription failed:', e)
    }
  })

  async function getVapidKey(): Promise<string> {
    const res = await $fetch<{ publicKey: string }>('/api/push/vapid-key')
    return res.publicKey
  }

  function urlBase64ToUint8Array(base64: string): Uint8Array {
    const pad = '='.repeat((4 - (base64.length % 4)) % 4)
    const b64 = (base64 + pad).replace(/-/g, '+').replace(/_/g, '/')
    const raw = atob(b64)
    return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
  }

  function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return Promise.race([
      promise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Timeout after ${ms}ms: ${label}`)), ms),
      ),
    ])
  }

  async function enable(taskNotifyMinsBefore = 30): Promise<boolean> {
    isLoading.value = true
    errorMsg.value = ''
    try {
      // 1. Permission
      console.log('[push] requesting permission…')
      const permission = await withTimeout(
        Notification.requestPermission(),
        8000,
        'requestPermission',
      )
      console.log('[push] permission:', permission)
      if (permission !== 'granted') {
        errorMsg.value = `Permission: ${permission}`
        return false
      }

      // 2. Get SW registration — getRegistration() works even if SW is still installing.
      //    We intentionally avoid serviceWorker.ready because on iOS it can hang if
      //    the SW just updated and the page hasn't been reloaded under the new SW yet.
      console.log('[push] getting SW registration…')
      let reg = await withTimeout(
        navigator.serviceWorker.getRegistration('/'),
        5000,
        'getRegistration',
      )
      if (!reg) {
        console.log('[push] no registration found, registering sw.js…')
        reg = await withTimeout(
          navigator.serviceWorker.register('/sw.js', { scope: '/' }),
          8000,
          'register sw.js',
        )
      }
      console.log('[push] SW:', reg.active?.state ?? reg.installing?.state ?? reg.waiting?.state ?? 'no SW')

      // 3. Get VAPID key
      const vapidKey = await withTimeout(getVapidKey(), 5000, 'getVapidKey')
      console.log('[push] VAPID key ok, subscribing…')

      // 4. Subscribe to push
      let sub: PushSubscription
      try {
        sub = await withTimeout(
          reg.pushManager.subscribe({
            userVisibleOnly:      true,
            applicationServerKey: urlBase64ToUint8Array(vapidKey),
          }),
          10000,
          'pushManager.subscribe',
        )
      }
      catch (subErr: any) {
        const msg = subErr?.message ?? String(subErr)
        console.error('[push] subscribe() failed:', subErr)
        errorMsg.value = `Subscribe: ${msg}`
        return false
      }
      console.log('[push] subscribed:', sub.endpoint.slice(-30))

      // 5. Save subscription to server
      await withTimeout(
        $fetch('/api/push/subscribe', {
          method: 'POST',
          body: {
            subscription: sub.toJSON(),
            taskNotifyMinsBefore,
            tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
        }),
        8000,
        'save subscription',
      )

      isEnabled.value = true
      return true
    }
    catch (e: any) {
      const msg = e?.data?.message ?? e?.message ?? String(e)
      console.error('[push] enable() error:', e)
      errorMsg.value = msg
      return false
    }
    finally {
      isLoading.value = false
    }
  }

  async function disable() {
    isLoading.value = true
    errorMsg.value = ''
    try {
      const reg = await navigator.serviceWorker.getRegistration('/')
      const sub = await reg?.pushManager.getSubscription()
      if (sub) {
        await $fetch('/api/push/unsubscribe', {
          method: 'POST',
          body: { endpoint: sub.endpoint },
        })
        await sub.unsubscribe()
      }
      isEnabled.value = false
    }
    catch (e: any) {
      console.error('[push] disable() failed:', e)
      errorMsg.value = e?.message ?? String(e)
    }
    finally {
      isLoading.value = false
    }
  }

  async function sendTestNotification() {
    try {
      await $fetch('/api/push/test', { method: 'POST' })
    }
    catch (e: any) {
      errorMsg.value = e?.data?.message ?? e?.message ?? 'test failed'
    }
  }

  return { isSupported, isEnabled, isLoading, errorMsg, enable, disable, sendTestNotification }
}
