import { useLocalStorage } from '@vueuse/core'

/** First known channel that brought this visitor, kept until they create an account. */
export const useSignupSource = () => useLocalStorage<string | null>('daylik_signup_source', null)
