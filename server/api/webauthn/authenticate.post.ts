import { db } from '../../db/index'
import { users, webauthnCredentials } from '../../db/schema'
import { eq } from 'drizzle-orm'
import type { WebAuthnCredential } from '#auth-utils'

type StoredCredential = WebAuthnCredential & { userId: string }

/**
 * Sign in with a passkey. Public by necessity — this is a login endpoint.
 *
 * Credentials registered here are discoverable, so the usual path sends no
 * userName at all: the browser offers whatever passkeys it holds for this origin
 * and `getCredential` resolves the account from the credential id. Passing a
 * userName narrows the picker for people who typed one first.
 */
export default defineWebAuthnAuthenticateEventHandler<StoredCredential>({
  ...challengeStore,

  async allowCredentials(_event, userName) {
    const user = db.select().from(users)
      .where(eq(users.username, userName.trim().toLowerCase())).get()
    // Unknown username: return nothing rather than throwing, so a failed sign-in
    // looks the same whether or not the account exists.
    if (!user) return []

    return db.select().from(webauthnCredentials)
      .where(eq(webauthnCredentials.userId, user.id)).all()
      .map(c => ({ id: c.id, transports: JSON.parse(c.transports) }))
  },

  async getCredential(_event, credentialId) {
    const cred = db.select().from(webauthnCredentials)
      .where(eq(webauthnCredentials.id, credentialId)).get()
    if (!cred) {
      throw createError({ statusCode: 401, message: 'Unknown passkey' })
    }

    return {
      id:         cred.id,
      userId:     cred.userId,
      publicKey:  cred.publicKey,
      counter:    cred.counter,
      backedUp:   cred.backedUp,
      transports: JSON.parse(cred.transports),
    }
  },

  async onSuccess(event, { credential, authenticationInfo }) {
    const user = db.select().from(users).where(eq(users.id, credential.userId)).get()
    if (!user) {
      // Orphaned credential — the account was deleted out from under it.
      db.delete(webauthnCredentials).where(eq(webauthnCredentials.id, credential.id)).run()
      throw createError({ statusCode: 401, message: 'Unknown passkey' })
    }

    // Signature counter is the authenticator's replay guard; persist it or a
    // cloned credential would go unnoticed.
    db.update(webauthnCredentials).set({
      counter:    authenticationInfo.newCounter,
      backedUp:   authenticationInfo.credentialBackedUp,
      lastUsedAt: new Date().toISOString(),
    }).where(eq(webauthnCredentials.id, credential.id)).run()

    await setUserSession(event, {
      user: { id: user.id, username: user.username, displayName: user.displayName },
      loggedInAt: Date.now(),
    })
  },
})
