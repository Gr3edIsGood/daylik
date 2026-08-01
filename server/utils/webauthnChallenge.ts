import { db } from '../db/index'
import { webauthnChallenges } from '../db/schema'
import { eq, lt } from 'drizzle-orm'

/**
 * A WebAuthn ceremony is two round-trips: the server issues a challenge, the
 * authenticator signs it, the server verifies the signature against the
 * challenge it issued. That challenge has to survive between the two requests
 * and must be single-use, or a captured assertion could be replayed.
 *
 * It lives in SQLite rather than Nitro's default in-memory storage so it is not
 * lost when the process restarts mid-ceremony and does not silently break if the
 * app is ever run as more than one process.
 */
const TTL_MS = 60_000

/** Spread into a WebAuthn event handler to give it durable, single-use challenges. */
export const challengeStore = {
  storeChallenge(_event: unknown, challenge: string, attemptId: string) {
    // Opportunistic sweep — challenges are only ever read by attempt id, so
    // expired rows are dead weight and nothing else would ever remove them.
    db.delete(webauthnChallenges).where(lt(webauthnChallenges.expiresAt, Date.now())).run()

    db.insert(webauthnChallenges).values({
      attemptId,
      challenge,
      expiresAt: Date.now() + TTL_MS,
    }).run()
  },

  getChallenge(_event: unknown, attemptId: string): string {
    const row = db.select().from(webauthnChallenges)
      .where(eq(webauthnChallenges.attemptId, attemptId)).get()

    // Consume unconditionally: one issued challenge buys exactly one attempt,
    // successful or not.
    db.delete(webauthnChallenges).where(eq(webauthnChallenges.attemptId, attemptId)).run()

    if (!row || row.expiresAt < Date.now()) {
      throw createError({ statusCode: 400, message: 'Challenge expired or not found' })
    }
    return row.challenge
  },
}
