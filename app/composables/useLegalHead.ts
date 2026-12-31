import { LEGAL_PUBLISHED, type LEGAL_ROUTES } from '#shared/legal'

/** Search engine tags of a legal page: its canonical URL, or none and noindex while it is a draft. */
export function useLegalHead(path: typeof LEGAL_ROUTES[number]) {
  if (LEGAL_PUBLISHED) {
    useHead({ link: [{ rel: 'canonical', href: `https://dayliker.com${path}` }] })
    return
  }
  useHead({ meta: [{ name: 'robots', content: 'noindex, nofollow' }] })
  // The default canonical from nuxt.config names the home page. A page can
  // replace a default tag but not drop it, hence the hook.
  const restore = injectHead().hooks?.hook('tags:resolve', (ctx) => {
    ctx.tags = ctx.tags.filter(tag => tag.props.rel !== 'canonical')
  })
  if (restore) onScopeDispose(restore)
}
