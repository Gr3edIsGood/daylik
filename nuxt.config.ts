import tailwindcss from '@tailwindcss/vite'
import { LEGAL_PUBLISHED, LEGAL_ROUTES } from './shared/legal'

// ─── SEO constants ───────────────────────────────────────────────────────────
// The app is a client-rendered SPA (ssr: false), so crawlers only ever see the
// static shell that Nuxt bakes at build time. Everything below therefore lives
// in `app.head` (baked into index.html) rather than in a runtime composable.
// The shell is Russian, the audience's language; app.vue swaps in English for
// visitors who use it. Keep the texts equal to `seo` in i18n/ru.json.
const SITE_URL   = 'https://dayliker.com'
const SITE_NAME  = 'Daylik'
const SITE_TITLE = 'Daylik — спокойный планировщик на каждый день'
const SITE_DESC  = 'Задачи, привычки и проекты в одном списке на день. Скажите обычными словами, что на вас висит, — Daylik разложит по местам. Бесплатно, в браузере.'
const OG_IMAGE   = `${SITE_URL}/og-image-ru.png`

// Authenticated surfaces. The SPA shell is byte-identical for every route, so
// letting crawlers index them would only create duplicate content.
const PRIVATE_ROUTES = [
  '/auth',
  '/finance',
  '/people',
  '/library',
  '/routines',
  '/voice',
  '/projects/**',
  '/join/**',
  '/api/**',
]

const noindexHeaders = Object.fromEntries(
  [...PRIVATE_ROUTES, ...(LEGAL_PUBLISHED ? [] : LEGAL_ROUTES)].map(route => [route, { headers: { 'X-Robots-Tag': 'noindex, nofollow' } }]),
)

export default defineNuxtConfig({
  ssr: false,

  modules: ['nuxt-auth-utils', '@nuxtjs/i18n', '@pinia/nuxt', '@vite-pwa/nuxt', 'shadcn-nuxt'],

  app: {
    head: {
      htmlAttrs: { lang: 'ru' },
      title: SITE_TITLE,
      link: [
        { rel: 'canonical', href: `${SITE_URL}/` },
        { rel: 'manifest', href: '/manifest.webmanifest' },
        { rel: 'icon', type: 'image/svg+xml', href: '/icons/icon.svg' },
        { rel: 'icon', type: 'image/png', sizes: '192x192', href: '/icons/icon-192.png' },
        { rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png' },
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Golos+Text:wght@400;600&display=swap' },
      ],
      meta: [
        { name: 'description', content: SITE_DESC },
        { name: 'robots', content: 'index, follow, max-image-preview:large, max-snippet:-1' },
        { name: 'color-scheme', content: 'light dark' },
        { name: 'format-detection', content: 'telephone=no' },
        { name: 'author', content: SITE_NAME },

        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
        { name: 'apple-mobile-web-app-title', content: SITE_NAME },
        { name: 'mobile-web-app-capable', content: 'yes' },
        { name: 'application-name', content: SITE_NAME },

        // Open Graph
        { property: 'og:type', content: 'website' },
        { property: 'og:site_name', content: SITE_NAME },
        { property: 'og:url', content: `${SITE_URL}/` },
        { property: 'og:title', content: SITE_TITLE },
        { property: 'og:description', content: SITE_DESC },
        { property: 'og:image', content: OG_IMAGE },
        { property: 'og:image:type', content: 'image/png' },
        { property: 'og:image:width', content: '1200' },
        { property: 'og:image:height', content: '630' },
        { property: 'og:image:alt', content: SITE_TITLE },
        { property: 'og:locale', content: 'ru_RU' },
        { property: 'og:locale:alternate', content: 'en_US' },

        // Twitter / X
        { name: 'twitter:card', content: 'summary_large_image' },
        { name: 'twitter:title', content: SITE_TITLE },
        { name: 'twitter:description', content: SITE_DESC },
        { name: 'twitter:image', content: OG_IMAGE },
        { name: 'twitter:image:alt', content: SITE_TITLE },
      ],
      script: [
        {
          type: 'application/ld+json',
          innerHTML: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'SoftwareApplication',
            name: SITE_NAME,
            url: `${SITE_URL}/`,
            description: SITE_DESC,
            applicationCategory: 'ProductivityApplication',
            operatingSystem: 'Web, iOS, Android',
            inLanguage: ['ru', 'en'],
            image: OG_IMAGE,
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'RUB' },
            featureList: [
              'Привычки со стриками',
              'Задачи и проекты',
              'Контакты с заметками',
              'Библиотека',
              'Голосовой ввод',
              'Учёт расходов',
            ],
          }),
        },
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
      // The cookie is what remembers a language picked by hand between visits.
      useCookie:  true,
      cookieKey:  'daylik_locale',
      redirectOn: 'root',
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
      // Speech recognizer files: the path carries the TinyASR version, so they never change.
      '/asr/**': { headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } },
      // Crawl directives are cheap to re-fetch but should not go stale for long.
      '/robots.txt': { headers: { 'Cache-Control': 'public, max-age=3600' } },
      '/sitemap.xml': { headers: { 'Cache-Control': 'public, max-age=3600' } },
      ...noindexHeaders,
    },
  },

  css: ['~/assets/css/tailwind.css'],

  vite: {
    plugins: [tailwindcss()],
  },

  shadcn: {
    prefix: 'Ui',
    componentDir: './app/components/ui',
  },

  // A new version is only offered (composables/usePwa.ts). By default Nuxt reloads
  // the window on the next navigation once it sees a newer build on the server.
  experimental: {
    checkOutdatedBuildInterval: false,
    emitRouteChunkError: 'manual',
  },

  pwa: {
    strategies: 'injectManifest',
    // plugins/pwa-register.client.ts registers the worker; the module's own plugin would reload on update.
    client: { registerPlugin: false },
    manifest: {
      id: '/',
      name: 'Daylik',
      short_name: 'Daylik',
      description: SITE_DESC,
      lang: 'ru',
      dir: 'ltr',
      categories: ['productivity', 'lifestyle', 'utilities'],
      theme_color: '#ffffff',
      background_color: '#ffffff',
      display: 'standalone',
      orientation: 'portrait',
      scope: '/',
      start_url: '/',
      icons: [
        { src: '/icons/icon-192.png',  sizes: '192x192',  type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png',  sizes: '512x512',  type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png',  sizes: '512x512',  type: 'image/png', purpose: 'maskable' },
        { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      ],
    },
    injectManifest: {
      swSrc: 'public/sw.js',
      // The module adds the build's JSON files itself; listed twice, they failed the whole precache.
      globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
      globIgnores: ['og-image*.png'],
    },
    devOptions: { enabled: true, suppressWarnings: true, type: 'module' },
  },

  devtools: { enabled: false },
  compatibilityDate: '2026-06-01',
})
