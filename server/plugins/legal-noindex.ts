import { LEGAL_PUBLISHED, LEGAL_ROUTES } from '../../shared/legal'

// Every route is served the same HTML shell, which allows indexing and names the
// home page as canonical. Draft legal pages must not say either, even to
// crawlers that run no scripts.
export default defineNitroPlugin((nitro) => {
  if (LEGAL_PUBLISHED) return
  nitro.hooks.hook('render:html', (html, { event }) => {
    const path = event.path.replace(/\/?(\?.*)?$/, '')
    if (!LEGAL_ROUTES.some(route => route === path)) return
    html.head = html.head.map(chunk => chunk
      .replace(/<link rel="canonical"[^>]*>\n?/, '')
      .replace(/(<meta name="robots" content=")[^"]*/, '$1noindex, nofollow'))
  })
})
