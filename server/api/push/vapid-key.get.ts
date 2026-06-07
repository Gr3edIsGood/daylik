// Returns the VAPID public key so the browser can subscribe to push notifications
export default defineEventHandler(() => {
  const key = process.env.VAPID_PUBLIC_KEY
  if (!key) throw createError({ statusCode: 503, message: 'Push notifications not configured' })
  return { publicKey: key }
})
