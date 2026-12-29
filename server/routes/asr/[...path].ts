/**
 * Speech-model files that don't exist must 404, not fall through to the SPA
 * page: '/asr/**' responses are cached as immutable, and an HTML page cached for
 * a year under a model URL would break that TinyASR version for good. Existing
 * files never reach this handler — Nitro serves them as static assets first.
 */
export default defineEventHandler((event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  throw createError({ statusCode: 404, statusMessage: 'Not Found' })
})
