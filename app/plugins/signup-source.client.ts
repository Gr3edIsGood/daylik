import { signupSource } from '~/lib/signup'

// A plugin, not a page: the guest redirect from `/` to `/welcome` drops the query string.
export default defineNuxtPlugin(() => {
  const source = useSignupSource()
  source.value ??= signupSource(new URL(window.location.href), document.referrer)
})
