import { afterEach, describe, expect, it, vi } from 'vitest'

const ROUTES = ['/terms', '/privacy', '/refunds']
const SHELL = '<meta name="robots" content="index, follow, max-snippet:-1">\n<link rel="canonical" href="https://dayliker.com/">\n<link rel="manifest" href="/m">'

type Html = { head: string[] }
type RenderHook = (html: Html, context: { event: { path: string } }) => void

async function load(published: boolean) {
  vi.resetModules()
  vi.doMock('../shared/legal', async original => ({ ...await original<object>(), LEGAL_PUBLISHED: published }))
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('defineNitroPlugin', (plugin: unknown) => plugin)
  vi.stubGlobal('setHeader', () => {})

  const sitemap = (await import('../server/routes/sitemap.xml')).default as unknown as (event: object) => string
  const plugin = (await import('../server/plugins/legal-noindex')).default as unknown as (nitro: object) => void
  let hook: RenderHook | undefined
  plugin({ hooks: { hook: (_: string, fn: RenderHook) => { hook = fn } } })
  return {
    locations: [...sitemap({}).matchAll(/<loc>https:\/\/dayliker\.com(.*?)<\/loc>/g)].map(match => match[1]),
    render(path: string) {
      const html = { head: [SHELL] }
      hook?.(html, { event: { path } })
      return html.head.join('')
    },
  }
}

afterEach(() => {
  vi.doUnmock('../shared/legal')
  vi.unstubAllGlobals()
})

describe('draft legal pages', () => {
  it('stay out of the sitemap', async () => {
    expect((await load(false)).locations).toEqual(['/', '/welcome', '/licenses'])
  })

  it.each(ROUTES.flatMap(route => [route, `${route}/`, `${route}?from=mail`]))('%s is served as noindex without a canonical', async (path) => {
    const html = (await load(false)).render(path)
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">')
    expect(html).not.toContain('canonical')
    expect(html).toContain('<link rel="manifest" href="/m">')
  })

  it.each(['/', '/welcome', '/licenses', '/terms-of-trade'])('%s keeps the default head', async (path) => {
    expect((await load(false)).render(path)).toBe(SHELL)
  })
})

it('approved legal pages return to the sitemap and may be indexed', async () => {
  const { locations, render } = await load(true)
  expect(locations).toEqual(['/', '/welcome', '/licenses', ...ROUTES])
  for (const route of ROUTES) expect(render(route)).toBe(SHELL)
})
