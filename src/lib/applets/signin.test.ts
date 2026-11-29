import { describe, expect, it } from 'vitest'
import type { AppletRefusal } from '@/lib/api/applets'
import { callbackAddress, readAsk, refusedWords, returnPath, visitorFacts } from './signin'

const HOST = 'submit-reads.apps.example.org'

describe('the return address of an applet sign-in', () => {
  it('keeps a path on the applet host and an address of exactly that host', () => {
    expect(returnPath(null, HOST)).toBe('/')
    expect(returnPath('/', HOST)).toBe('/')
    expect(returnPath('/runs/7?tab=files#top', HOST)).toBe('/runs/7?tab=files#top')
    expect(returnPath(`https://${HOST}/form?x=1`, HOST)).toBe('/form?x=1')
  })

  it('refuses every address outside the applet host', () => {
    for (const raw of [
      'https://evil.example.com/',
      `https://${HOST}.evil.example.com/`,
      `http://${HOST}/`,
      `https://user@${HOST}/`,
      `https://${HOST}:8443/`,
      '//evil.example.com/',
      '/\\evil.example.com',
      'javascript:alert(1)',
      'evil.example.com',
      '/_aruna/auth/start',
      '/_aruna',
      '/_edge/v1/hosts',
      '/a b',
      `/${'a'.repeat(2048)}`,
    ]) expect(returnPath(raw, HOST), raw).toBeNull()
  })

  it('sends the code only to the host the node names', () => {
    const address = new URL(callbackAddress({ host: HOST }, 'c0de', 's1', '/form'))
    expect(address.origin).toBe(`https://${HOST}`)
    expect(address.pathname).toBe('/_aruna/auth/callback')
    expect(Object.fromEntries(address.searchParams)).toEqual({ code: 'c0de', state: 's1', return: '/form' })
  })
})

describe('the request in the page address', () => {
  it('reads the gateway parameters and needs the applet, its host and the state', () => {
    expect(readAsk({ applet: 'A1', host: HOST, node: 'n', return: '/x', state: 's', preview: '1' })).toEqual({ applet: 'A1', host: HOST, node: 'n', back: '/x', state: 's', preview: true })
    expect(readAsk({ applet: 'A1', host: HOST, state: 's', preview: '0' })).toMatchObject({ node: null, back: null, preview: false })
    expect(readAsk({ applet: 'A1', host: HOST })).toBeNull()
    expect(readAsk({ host: HOST, state: 's' })).toBeNull()
  })
})

describe('what the visitor is told', () => {
  const grants = { read: [], references: [], start: null, submissions: null, limits: {} } as never
  it('names the account ID, and the folder only when the applet takes in files', () => {
    expect(visitorFacts({ grants })).toEqual(['Your account ID'])
    expect(visitorFacts({ grants: { ...(grants as object), submissions: { bucket: 'b', prefix: 'p/' } } as never })).toHaveLength(2)
  })

  it('says which refusal it is, and an unknown answer is never a missing applet', () => {
    const refusal = (kind: AppletRefusal['kind']) => ({ kind, status: 0, detail: '', feature: null, scope: null, node: null, retryAfter: null })
    expect(refusedWords(refusal('paused')).title).toBe('This applet is paused')
    expect(refusedWords(refusal('feature_off')).title).toBe('Applets are off')
    expect(refusedWords(refusal('not_found')).retry).toBe(false)
    const unknown = refusedWords(null)
    expect(unknown.retry).toBe(true)
    expect(unknown.text).toContain('not known')
    expect(unknown.title).not.toMatch(/not found|no such/i)
  })
})
