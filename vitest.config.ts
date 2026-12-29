import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Nuxt aliases, so tests can import app modules such as stores.
export default defineConfig({
  resolve: {
    alias: {
      '~': fileURLToPath(new URL('./app', import.meta.url)),
      '#shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
})
