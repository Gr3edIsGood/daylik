/**
 * useSync — real-time cross-device sync via WebSocket.
 *
 * How it works:
 *  1. Fetches a short-lived token from GET /api/sync/token
 *  2. Opens a WebSocket to /_ws?t=TOKEN
 *  3. When the server sends { type: 'sync', resource }, the matching
 *     Pinia store is force-refreshed (loaded = false → hydrate())
 *  4. Auto-reconnects on close; disconnects on logout
 */

import { useTasksStore }     from '~/stores/tasks'
import { useProjectsStore }  from '~/stores/projects'
import { useRoutinesStore }  from '~/stores/routines'
import { useContactsStore }  from '~/stores/contacts'
import { useLibraryStore }   from '~/stores/library'
import { useFinanceStore }   from '~/stores/finance'
import { usePendingDeletions } from '~/stores/pendingDeletions'

export function useSync() {
  if (!import.meta.client) return

  const { loggedIn } = useUserSession()

  const tasksStore    = useTasksStore()
  const projectsStore = useProjectsStore()
  const routinesStore = useRoutinesStore()
  const contactsStore = useContactsStore()
  const libraryStore  = useLibraryStore()
  const financeStore  = useFinanceStore()
  const pending       = usePendingDeletions()

  let ws: WebSocket | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null

  function storeFor(resource: string): { loaded: boolean; hydrate(): Promise<void> } | null {
    switch (resource) {
      case 'tasks':    return tasksStore
      case 'projects': return projectsStore
      case 'routines': return routinesStore
      case 'contacts': return contactsStore
      case 'library':  return libraryStore
      case 'finance':  return financeStore
      default:         return null
    }
  }

  async function connect() {
    if (!loggedIn.value) return
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return

    try {
      const { token } = await $fetch<{ token: string }>('/api/sync/token')
      const proto = location.protocol === 'https:' ? 'wss' : 'ws'
      ws = new WebSocket(`${proto}://${location.host}/_ws?t=${token}`)

      ws.onmessage = (e: MessageEvent) => {
        try {
          const msg = JSON.parse(e.data as string)
          // A one-off event carries something to show, not only to re-fetch.
          if (msg.type === 'event' && msg.event === 'project_deleted') {
            pending.notify('info', 'undo.project_deleted_by_owner', { params: { name: String(msg.name ?? '') } })
            return
          }
          if (msg.type !== 'sync') return
          const store = storeFor(msg.resource as string)
          if (!store) return
          store.loaded = false
          store.hydrate().catch(() => {})
        } catch { /* ignore malformed */ }
      }

      ws.onclose = () => {
        ws = null
        if (loggedIn.value) {
          reconnectTimer = setTimeout(connect, 4000)
        }
      }

      ws.onerror = () => {
        ws?.close()
      }
    } catch {
      // Token fetch or WS init failed — retry later
      if (loggedIn.value) {
        reconnectTimer = setTimeout(connect, 6000)
      }
    }
  }

  function disconnect() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
    ws?.close()
    ws = null
  }

  onMounted(connect)
  onUnmounted(disconnect)

  watch(loggedIn, (v) => {
    if (v) connect()
    else disconnect()
  })
}
