import { describe, expect, it } from 'vitest'
import { askRequest, siteOrigin, waitingSites } from './asking'
import { NO_GRANTS, sampleApplet } from './testing'

const reads = { ...NO_GRANTS, read: ['/r/g/g1/data/n1/raw/**'] }

describe('a change that needs approval', () => {
  it('asks for the live version with its approved grants and sites', () => {
    const applet = sampleApplet({ live_version: 1, grants: reads, embedding: { enabled: true, origins: ['https://wiki.example.org'] } })
    expect(askRequest(applet, { access: 'group_members' })).toEqual({ version: 1, access: 'group_members', grants: reads, origins: ['https://wiki.example.org'] })
  })

  it('replaces the waiting request and keeps what it asks for', () => {
    const pending = { version: 2, access: 'public' as const, grants: reads, origins: [], requested_by: 'u1', requested_at: '2026-11-20T08:00:00Z' }
    const applet = sampleApplet({ pending })
    expect(askRequest(applet, { origins: ['https://site.example.org'] })).toEqual({ version: 2, access: 'public', grants: reads, origins: ['https://site.example.org'] })
  })

  it('asks for the newest version not taken down when none serves, and for nothing without one', () => {
    const versions = [
      { version: 1, commit: null, state: 'private' as const, created_by: 'u1', created_at: '2026-11-20T08:00:00Z', approved_by: null },
      { version: 2, commit: null, state: 'taken_down' as const, created_by: 'u1', created_at: '2026-11-21T08:00:00Z', approved_by: null },
    ]
    expect(askRequest(sampleApplet({ live_version: null, versions }), { access: 'public' })?.version).toBe(1)
    expect(askRequest(sampleApplet({ live_version: null, versions: [] }), { access: 'public' })).toBeNull()
  })
})

describe('the sites of an applet', () => {
  it('lists the sites asked for that are not approved yet', () => {
    const pending = { version: 2, access: 'public' as const, grants: NO_GRANTS, origins: ['https://a.example.org', 'https://b.example.org'], requested_by: 'u1', requested_at: '2026-11-20T08:00:00Z' }
    expect(waitingSites(sampleApplet({ pending, embedding: { enabled: true, origins: ['https://a.example.org'] } }))).toEqual(['https://b.example.org'])
  })

  it('takes an exact https origin and refuses a path or plain http', () => {
    expect(siteOrigin(' https://Wiki.Example.org/ ')).toBe('https://wiki.example.org')
    expect(siteOrigin('https://wiki.example.org:8443')).toBe('https://wiki.example.org:8443')
    expect(siteOrigin('https://wiki.example.org/page')).toBeNull()
    expect(siteOrigin('http://wiki.example.org')).toBeNull()
  })

  it('drops the default port as the node does, so a site never shows twice', () => {
    expect(siteOrigin('https://wiki.example.org:443')).toBe('https://wiki.example.org')
    expect(siteOrigin('https://Wiki.Example.org:0443/')).toBe('https://wiki.example.org')
    expect(siteOrigin('https://wiki.example.org:08443')).toBe('https://wiki.example.org:8443')
    expect(siteOrigin('https://wiki.example.org:0')).toBeNull()
    expect(siteOrigin('https://wiki.example.org:70000')).toBeNull()
    const current = ['https://wiki.example.org']
    expect(current.includes(siteOrigin('https://wiki.example.org:443')!)).toBe(true)
  })
})
