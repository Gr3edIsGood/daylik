export default defineWebAuthnRegisterEventHandler({
  async validateUser(userBody) {
    // Single-user app — always the same user
    return { userName: 'me', displayName: 'Daylik' }
  },

  async onSuccess(event, { credential }) {
    // Store the credential in Nitro filesystem storage
    const storage = useStorage('passkeys')
    const existing: any[] = (await storage.getItem('credentials')) ?? []
    existing.push({
      id: credential.id,
      publicKey: credential.publicKey,
      counter: credential.counter,
      backedUp: credential.backedUp,
      transports: credential.transports ?? [],
      createdAt: Date.now(),
    })
    await storage.setItem('credentials', existing)
    await setUserSession(event, { user: { id: 'me' }, loggedInAt: Date.now() })
  },

  async storeChallenge(event, challenge, attemptId) {
    await useStorage().setItem(`challenge:${attemptId}`, challenge, { ttl: 60 })
  },

  async getChallenge(event, attemptId) {
    const challenge = await useStorage().getItem<string>(`challenge:${attemptId}`)
    await useStorage().removeItem(`challenge:${attemptId}`)
    if (!challenge) throw createError({ statusCode: 400, message: 'Challenge expired or not found' })
    return challenge
  },
})
