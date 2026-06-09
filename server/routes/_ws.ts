/**
 * WebSocket endpoint: /_ws?t=TOKEN
 *
 * Clients authenticate by passing a short-lived token obtained from
 * GET /api/sync/token.  On successful auth the peer is registered in
 * syncManager and receives { type: 'sync', resource } messages whenever
 * any data for their user changes on the server.
 */
import { defineWebSocketHandler } from 'h3'

// Keep the normalised peer wrapper so we can unregister by reference on close
const normPeers = new WeakMap<object, { id: string; send(m: string): void; close(): void }>()
let nextId = 0

export default defineWebSocketHandler({
  open(peer: any) {
    try {
      const raw: string = peer.request?.url ?? ''
      const url = raw.startsWith('http') ? new URL(raw) : new URL(raw, 'http://localhost')
      const token = url.searchParams.get('t') ?? ''
      const userId = consumeToken(token)

      if (!userId) {
        peer.send(JSON.stringify({ type: 'error', message: 'Unauthorized' }))
        peer.close()
        return
      }

      const normPeer = {
        id:    String(++nextId),
        send:  (m: string) => peer.send(m),
        close: () => peer.close(),
      }
      normPeers.set(peer, normPeer)
      registerPeer(userId, normPeer)
      peer.send(JSON.stringify({ type: 'connected' }))
    } catch {
      try { peer.close() } catch { /* ignore */ }
    }
  },

  close(peer: any) {
    const normPeer = normPeers.get(peer)
    if (normPeer) {
      unregisterPeer(normPeer)
      normPeers.delete(peer)
    }
  },

  error(peer: any) {
    const normPeer = normPeers.get(peer)
    if (normPeer) {
      unregisterPeer(normPeer)
      normPeers.delete(peer)
    }
  },
})
