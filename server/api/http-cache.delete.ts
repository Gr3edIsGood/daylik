/**
 * Empties the browser's HTTP cache for this site, and only it: Cache Storage,
 * localStorage and cookies stay. Called once per installation, see
 * app/lib/httpCacheCleanup.ts.
 */
export default defineEventHandler((event) => {
  setResponseHeader(event, 'Clear-Site-Data', '"cache"')
  return sendNoContent(event)
})
