import { pathAfterAuth } from '~/lib/signup'
import { LEGAL_ROUTES } from '#shared/legal'

// Signed-in users skip the marketing landing and sign-in page.
const PUBLIC_ROUTES = ['/welcome', '/auth']
// License notices and legal documents are open regardless of session.
const OPEN_ROUTES = ['/licenses', ...LEGAL_ROUTES]

export default defineNuxtRouteMiddleware(async (to) => {
  if (OPEN_ROUTES.includes(to.path)) return
  const { loggedIn, fetch: refreshSession } = useUserSession()

  // With ssr: false (SPA), the session hasn't been fetched yet on initial page load.
  // Always await the session when loggedIn is false so we don't redirect logged-in
  // users who just haven't had their session loaded yet.
  if (!loggedIn.value) {
    await refreshSession()
  }

  if (!loggedIn.value) {
    // Invites show who is inviting and where before asking for an account.
    if (PUBLIC_ROUTES.includes(to.path) || to.path.startsWith('/join/')) return
    // The app root is the one private route worth marketing: send anonymous
    // visitors to the pitch rather than to a bare login form.
    return navigateTo(to.path === '/' ? '/welcome' : '/auth')
  }

  // Already logged in → skip the public pages
  if (PUBLIC_ROUTES.includes(to.path)) {
    return navigateTo(pathAfterAuth(to.query.next))
  }
})
