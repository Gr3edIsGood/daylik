import { describe, expect, it } from 'vitest'
import { pathAfterAuth, signupSource } from '../app/lib/signup'

describe('pathAfterAuth', () => {
  it('returns to the invite', () => {
    expect(pathAfterAuth('/join/3f2a-b_9')).toBe('/join/3f2a-b_9')
  })

  it.each([
    'https://evil.example', '//evil.example', '/join/../finance', '/join/a?x=1', '/join/', '/finance', ['/join/a'], undefined,
  ])('sends %j home', (next) => {
    expect(pathAfterAuth(next)).toBe('/')
  })
})

describe('signupSource', () => {
  const source = (path: string, referrer = '') => signupSource(new URL(path, 'https://dayliker.com'), referrer)

  it('prefers campaign tags over the invite and the referrer', () => {
    expect(source('/?utm_source=habr&utm_campaign=asr', 'https://habr.com/ru/')).toBe('habr/asr')
    expect(source('/join/a?utm_source=tg')).toBe('tg')
  })

  it('recognises invites and referring sites, including Android apps', () => {
    expect(source('/join/a', 'https://web.telegram.org/')).toBe('invite')
    expect(source('/', 'https://vc.ru/some/post?id=1')).toBe('vc.ru')
    expect(source('/', 'android-app://org.telegram.messenger/')).toBe('org.telegram.messenger')
  })

  it('treats own pages and missing or broken referrers as direct', () => {
    expect(source('/auth', 'https://dayliker.com/welcome')).toBeNull()
    expect(source('/')).toBeNull()
    expect(source('/', 'not a url')).toBeNull()
  })
})
