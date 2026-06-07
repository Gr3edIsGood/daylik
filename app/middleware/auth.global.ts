export default defineNuxtRouteMiddleware(async (to) => {
  const { loggedIn, fetch: refreshSession } = useUserSession()

  // With ssr: false (SPA), the session hasn't been fetched yet on initial page load.
  // Always await the session when loggedIn is false so we don't redirect logged-in
  // users who just haven't had their session loaded yet.
  if (!loggedIn.value) {
    await refreshSession()
  }

  if (!loggedIn.value && to.path !== '/auth') {
    return navigateTo('/auth')
  }

  // Already logged in → skip the auth page
  if (loggedIn.value && to.path === '/auth') {
    return navigateTo('/')
  }
})
