import { db } from '../../db/index'
import { users, webauthnCredentials } from '../../db/schema'
import { eq } from 'drizzle-orm'
import type { WebAuthnUser } from '#auth-utils'

// Must stay assignable to WebAuthnUser (which carries an index signature), so
// this is an intersection rather than an interface.
type PasskeyUser = WebAuthnUser & {
  displayName: string
  userId:      string
  label:       string
}

/**
 * Register a passkey for the CURRENTLY SIGNED-IN user.
 *
 * A passkey is an additional credential on an existing account, never a way to
 * create one — so this endpoint requires a session and derives the identity from
 * it. Anything the client sends in `body.user` is advisory and is overwritten,
 * otherwise a caller could bind a passkey to somebody else's username.
 */
export default defineWebAuthnRegisterEventHandler<PasskeyUser>({
  ...challengeStore,

  async validateUser(userBody, event) {
    const userId = await requireUserId(event)
    const user = db.select().from(users).where(eq(users.id, userId)).get()
    if (!user) {
      throw createError({ statusCode: 401, message: 'Not authenticated' })
    }

    const label = typeof userBody.label === 'string' ? userBody.label.trim().slice(0, 40) : ''

    return {
      userName:    user.username,
      displayName: user.displayName || user.username,
      userId:      user.id,
      label:       label || 'Passkey',
    }
  },

  getOptions() {
    return {
      authenticatorSelection: {
        // A discoverable (resident) credential is what makes username-less
        // sign-in possible — without it the browser has nothing to offer on the
        // login screen until a username is typed.
        residentKey:      'required',
        requireResidentKey: true,
        userVerification: 'preferred',
      },
    }
  },

  // Stops the authenticator from silently creating a second credential for an
  // account it already holds one for.
  async excludeCredentials(event) {
    const userId = await requireUserId(event)
    return db.select().from(webauthnCredentials)
      .where(eq(webauthnCredentials.userId, userId)).all()
      .map(c => ({ id: c.id, transports: JSON.parse(c.transports) }))
  },

  async onSuccess(event, { user, credential }) {
    const existing = db.select().from(webauthnCredentials)
      .where(eq(webauthnCredentials.id, credential.id)).get()

    if (existing && existing.userId !== user.userId) {
      throw createError({ statusCode: 409, message: 'This passkey is already registered to another account' })
    }

    const values = {
      publicKey:  credential.publicKey,
      counter:    credential.counter,
      backedUp:   credential.backedUp,
      transports: JSON.stringify(credential.transports ?? []),
      aaguid:     credential.aaguid ?? null,
      name:       user.label,
    }

    if (existing) {
      db.update(webauthnCredentials).set(values)
        .where(eq(webauthnCredentials.id, credential.id)).run()
      return
    }

    db.insert(webauthnCredentials).values({
      id:        credential.id,
      userId:    user.userId,
      createdAt: new Date().toISOString(),
      ...values,
    }).run()
  },
})
