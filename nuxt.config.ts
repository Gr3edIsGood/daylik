import tailwindcss from '@tailwindcss/vite'

export default defineNuxtConfig({
  ssr: false,

  modules: ['nuxt-auth-utils', '@nuxtjs/i18n', '@pinia/nuxt', '@vite-pwa/nuxt', 'shadcn-nuxt'],

  app: {
    head: {
      link: [
        { rel: 'manifest', href: '/manifest.webmanifest' },
        { rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png' },
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400&display=swap' },
      ],
      meta: [
        { name: 'theme-color', content: '#5B5BD6' },
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
        { name: 'apple-mobile-web-app-title', content: 'Daylik' },
        { name: 'mobile-web-app-capable', content: 'yes' },
      ],
    },
  },

  auth: {
    webAuthn: true,
  },

  i18n: {
    locales: [
      { code: 'en', language: 'en-US', file: 'en.json' },
      { code: 'ru', language: 'ru-RU', file: 'ru.json' },
    ],
    defaultLocale: 'en',
    langDir: '.',
    strategy: 'no_prefix',
    detectBrowserLanguage: {
      useCookie:       false,
      storageKey:      'daylik:locale',
      redirectOn:      'root',
    },
  },

  runtimeConfig: {
    session: {
      // Without maxAge h3 sets no `expires` on the cookie, making it a *browser
      // session* cookie. A standalone PWA counts as a fresh browser session every
      // time the OS evicts it from memory → login lost roughly daily. 30 days,
      // slid forward on activity by server/middleware/session-refresh.ts.
      maxAge: 60 * 60 * 24 * 30,
      // The app is served over plain HTTP (no TLS termination proxy).
      // h3 defaults secure:true in NODE_ENV=production which causes the browser
      // to silently drop the cookie over HTTP → every request gets a brand-new
      // anonymous session. Set secure:false so the cookie is sent over HTTP.
      cookie: {
        secure: false,
        sameSite: 'lax',
        httpOnly: true,
      },
    },
  },

  nitro: {
    experimental: {
      websocket: true,
    },
    routeRules: {
      // Service worker must never be cached — Cloudflare or any CDN
      '/sw.js': { headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' } },
    },
  },

  css: ['~/assets/css/tailwind.css'],

  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: {
      include: ['workbox-window'],
    },
  },

  shadcn: {
    prefix: 'Ui',
    componentDir: './app/components/ui',
  },

  pwa: {
    strategies: 'injectManifest',
    srcDir: '../public',
    filename: 'sw.js',
    manifest: {
      name: 'Daylik',
      short_name: 'Daylik',
      description: 'Personal productivity — routines, tasks, projects, people.',
      theme_color: '#5B5BD6',
      background_color: '#f8f9fb',
      display: 'standalone',
      orientation: 'portrait',
      start_url: '/',
      icons: [
        { src: '/icons/icon-192.png',  sizes: '192x192',  type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png',  sizes: '512x512',  type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png',  sizes: '512x512',  type: 'image/png', purpose: 'maskable' },
        { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      ],
    },
    injectManifest: {
      globPatterns: ['**/*.{js,css,html,ico,png,svg,json,woff2}'],
      injectionPoint: '__WB_MANIFEST',
    },
    devOptions: { enabled: true, suppressWarnings: true, type: 'module' },
  },

  devtools: { enabled: false },
  compatibilityDate: '2026-06-01',
})
