/** Where to go once signed in. Only invite links are honoured, so a crafted `next` cannot send anyone off-site. */
export function pathAfterAuth(next: unknown): string {
  return typeof next === 'string' && /^\/join\/[\w-]+$/.test(next) ? next : '/'
}

/** Channel that brought this visit: campaign tags, then an invite link, then the referring site. Null when direct. */
export function signupSource(url: URL, referrer: string): string | null {
  const campaign = [url.searchParams.get('utm_source'), url.searchParams.get('utm_campaign')].filter(Boolean).join('/')
  if (campaign) return campaign
  if (url.pathname.startsWith('/join/')) return 'invite'
  const host = URL.canParse(referrer) ? new URL(referrer).hostname : ''
  return host && host !== url.hostname ? host : null
}
