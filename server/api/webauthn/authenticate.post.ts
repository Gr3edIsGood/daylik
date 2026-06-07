export default defineWebAuthnAuthenticateEventHandler({
  async allowCredentials() {
    const storage = useStorage('passkeys')
    const creds: any[] = (await storage.getItem('credentials')) ?? []
    return creds.map(c => ({ id: c.id }))
  },

  async getCredential(event, credentialId) {
    const storage = useStorage('passkeys')
    const creds: any[] = (await storage.getItem('credentials')) ?? []
    const cred = creds.find(c => c.id === credentialId)
    if (!cred) throw createError({ statusCode: 400, message: 'Credential not found' })
    return cred
  },

  async onSuccess(event, { credential, authenticationInfo }) {
    // Update counter to prevent replay attacks
    const storage = useStorage('passkeys')
    const creds: any[] = (await storage.getItem('credentials')) ?? []
    const idx = creds.findIndex(c => c.id === credential.id)
    if (idx !== -1) {
      creds[idx].counter = authenticationInfo.newCounter
      await storage.setItem('credentials', creds)
    }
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
