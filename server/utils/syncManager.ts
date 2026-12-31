/**
 * Real-time sync manager.
 *
 * Stores connected WebSocket peers keyed by userId.
 * API routes call broadcastSync(userId, resource) after mutations so
 * every other device for that user re-fetches the changed resource.
 *
 * Tokens: short-lived (30 s) UUIDs used for WS auth — the WS upgrade
 * request includes cookies but reading the sealed session there is awkward,
 * so the client fetches a token first via GET /api/sync/token.
 */

type Peer = { id: string; send(msg: string): void; close(): void }

// Connected peers per user
const userPeers = new Map<string, Set<Peer>>()

// peer.id → userId (for clean-up on close/error)
const peerUser  = new Map<string, string>()

// Auth tokens: token → { userId, expiresAt }
const authTokens = new Map<string, { userId: string; expiresAt: number }>()

// ── Token helpers ─────────────────────────────────────────────────────────────

export function issueToken(userId: string): string {
  const token = crypto.randomUUID()
  authTokens.set(token, { userId, expiresAt: Date.now() + 30_000 })
  return token
}

/** Consume a token (one-time use). Returns userId or null if invalid/expired. */
export function consumeToken(token: string): string | null {
  const entry = authTokens.get(token)
  authTokens.delete(token)
  if (!entry || entry.expiresAt < Date.now()) return null
  return entry.userId
}

// ── Peer registration ─────────────────────────────────────────────────────────

export function registerPeer(userId: string, peer: Peer) {
  if (!userPeers.has(userId)) userPeers.set(userId, new Set())
  userPeers.get(userId)!.add(peer)
  peerUser.set(peer.id, userId)
}

export function unregisterPeer(peer: Peer) {
  const userId = peerUser.get(peer.id)
  if (!userId) return
  userPeers.get(userId)?.delete(peer)
  peerUser.delete(peer.id)
}

// ── Broadcast ─────────────────────────────────────────────────────────────────

/**
 * Send { type: 'sync', resource } to every connected peer for this user.
 * Safe to call even when there are no active connections.
 */
export function broadcastSync(userId: string, resource: string) {
  const peers = userPeers.get(userId)
  if (!peers?.size) return
  const msg = JSON.stringify({ type: 'sync', resource })
  for (const peer of peers) {
    try { peer.send(msg) } catch { /* ignore stale peers */ }
  }
}

/**
 * Send a one-off event message ({ type: 'event', ...payload }) to every
 * connected peer for this user. Used where the client must show something
 * rather than only re-fetch: e.g. the owner deleted a shared project.
 */
export function sendUserMessage(userId: string, payload: Record<string, unknown>) {
  const peers = userPeers.get(userId)
  if (!peers?.size) return
  const msg = JSON.stringify({ type: 'event', ...payload })
  for (const peer of peers) {
    try { peer.send(msg) } catch { /* ignore stale peers */ }
  }
}
