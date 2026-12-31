import { LEGAL_PUBLISHED, LEGAL_ROUTES } from '../../shared/legal'

const PAGES: { path: string; lastmod?: string; changefreq?: string; priority?: string }[] = [
  { path: '/', lastmod: '2026-12-29', changefreq: 'weekly', priority: '1.0' },
  { path: '/welcome', lastmod: '2026-12-29', changefreq: 'weekly', priority: '0.9' },
  { path: '/licenses', lastmod: '2026-12-28', changefreq: 'monthly', priority: '0.3' },
  ...(LEGAL_PUBLISHED ? LEGAL_ROUTES.map(path => ({ path })) : []),
]

const urls = PAGES.map(({ path, ...details }) => [
  '  <url>',
  `    <loc>https://dayliker.com${path}</loc>`,
  ...Object.entries(details).map(([tag, value]) => `    <${tag}>${value}</${tag}>`),
  '  </url>',
].join('\n'))

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`

export default defineEventHandler((event) => {
  setHeader(event, 'Content-Type', 'application/xml; charset=utf-8')
  return sitemap
})
