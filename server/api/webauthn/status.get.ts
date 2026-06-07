export default defineEventHandler(async () => {
  const storage = useStorage('passkeys')
  const creds: any[] = (await storage.getItem('credentials')) ?? []
  return { registered: creds.length > 0 }
})
