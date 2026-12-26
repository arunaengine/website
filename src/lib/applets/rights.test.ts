import { describe, expect, it } from 'vitest'
import type { AppletSettings } from '@/lib/api/applets'
import {
  draftActions,
  mayApprove,
  mayBuild,
  mayCreate,
  mayGuests,
  mayLink,
  mayPause,
  mayPreview,
  mayReject,
  mayRequest,
  mayResume,
  mayTakeDown,
  rollbackTargets,
  type Access,
  type Features,
} from './rights'
import { NO_GRANTS, sampleApplet } from './testing'

const member: Access = { read: true, write: true, admin: false }
const admin: Access = { read: true, write: true, admin: true, home: true }
const reader: Access = { read: true, write: false, admin: false }
const unknown: Access = { read: null, write: null, admin: null }
const on: Features = { applets: true, automations: true }
const off: Features = { applets: false, automations: true }

const settings: AppletSettings = {
  hosting: { applet_domain: 'apps.example.org', custom_domains: true, guests: true, embedding: true, max_origins: 8, portal_origin: 'https://portal.example.org' },
  building: { backend: 'build', image: 'builder', mirror: false, max_drafts: 6, draft_ttl_hours: 24, catalogue: [] },
  feature_on: true,
}

const request = (grants = NO_GRANTS) => ({ version: 2, access: 'public' as const, grants, origins: [], requested_by: 'u1', requested_at: '2026-11-21T08:00:00Z' })
const withGrants = { ...NO_GRANTS, read: ['/r/g/g1/data/n1/raw/**'] }

describe('applet rights', () => {
  it('never allows on unknown access, features or settings', () => {
    const applet = sampleApplet({ pending: request() })
    expect(mayCreate(unknown, on, settings)).toBe(false)
    expect(mayCreate(member, { applets: null, automations: null }, settings)).toBe(false)
    expect(mayCreate(member, on, null)).toBe(false)
    expect(mayApprove(applet, unknown, on)).toBe(false)
    expect(mayReject(applet, unknown)).toBe(false)
  })

  it('lets a group admin approve grants, and a member only a request without them', () => {
    expect(mayApprove(sampleApplet({ pending: request() }), member, on)).toBe(true)
    expect(mayApprove(sampleApplet({ pending: request(withGrants) }), member, on)).toBe(false)
    expect(mayApprove(sampleApplet({ pending: request(withGrants) }), admin, on)).toBe(true)
    expect(mayApprove(sampleApplet({ pending: request() }), admin, off)).toBe(false)
    expect(mayApprove(sampleApplet({ pending: request(), lifecycle: 'taken_down' }), admin, on)).toBe(false)
  })

  it('lets anyone who writes reject, also while applets are off, and readers nothing', () => {
    expect(mayReject(sampleApplet({ pending: request(withGrants) }), member)).toBe(true)
    expect(mayReject(sampleApplet({ pending: null }), member)).toBe(false)
    expect(mayReject(sampleApplet({ pending: request() }), reader)).toBe(false)
  })

  it('takes a new request while one waits, never for a taken down applet', () => {
    expect(mayRequest(sampleApplet({ pending: request() }), member, on)).toBe(true)
    expect(mayRequest(sampleApplet({ lifecycle: 'taken_down' }), member, on)).toBe(false)
    expect(mayRequest(sampleApplet({ versions: [] }), member, on)).toBe(false)
    expect(mayRequest(sampleApplet(), member, off)).toBe(false)
  })

  it('pauses only a live applet and resumes only a paused one', () => {
    expect(mayPause(sampleApplet(), member)).toBe(true)
    expect(mayPause(sampleApplet({ lifecycle: 'paused' }), member)).toBe(false)
    expect(mayResume(sampleApplet({ lifecycle: 'paused' }), member)).toBe(true)
    expect(mayResume(sampleApplet(), member)).toBe(false)
    // Its live version was taken down, so there is nothing to serve.
    expect(mayResume(sampleApplet({ lifecycle: 'paused', live_version: null }), admin)).toBe(false)
    expect(mayTakeDown(sampleApplet({ lifecycle: 'taken_down' }), member)).toBe(false)
  })

  it('lets only a group admin resume an applet whose account was switched off', () => {
    const switchedOff = sampleApplet({ lifecycle: 'paused', account_off: true })
    expect(mayResume(switchedOff, member)).toBe(false)
    expect(mayResume(switchedOff, admin)).toBe(true)
    expect(mayResume(switchedOff, { ...admin, home: false })).toBe(false)
    expect(mayResume(switchedOff, { ...admin, home: null })).toBe(false)
    expect(mayResume(switchedOff, { read: true, write: true, admin: true })).toBe(false)
  })

  it('rolls back only to approved versions that do not serve now', () => {
    const versions = [1, 2, 3].map((version) => ({ version, commit: null, state: version === 2 ? 'taken_down' as const : 'approved' as const, created_by: 'u1', created_at: '', approved_by: 'u2' }))
    expect(rollbackTargets(sampleApplet({ versions, live_version: 3 }), member)).toEqual([1])
    expect(rollbackTargets(sampleApplet({ versions, live_version: 3 }), reader)).toEqual([])
  })

  it('builds only on a node that builds, with a repository and room left', () => {
    const source = sampleApplet({ repository: '01KREPO' })
    expect(mayBuild(source, member, on, settings, 2)).toBe(true)
    expect(mayBuild(source, member, on, settings, 0)).toBe(false)
    expect(mayBuild(source, member, on, settings, null)).toBe(false)
    expect(mayBuild(source, member, on, { ...settings, building: null }, 2)).toBe(false)
    expect(mayBuild(sampleApplet(), member, on, settings, 2)).toBe(false)
    expect(draftActions({ state: 'ready' }, member)).toEqual({ capture: false, keep: true, remove: true })
    expect(draftActions({ state: 'building' }, reader)).toEqual({ capture: false, keep: false, remove: false })
  })

  it('leaves guests to a group admin and links workflows only with automations on', () => {
    expect(mayGuests(member, settings)).toBe(false)
    expect(mayGuests(admin, settings)).toBe(true)
    expect(mayGuests(admin, { ...settings, hosting: { ...settings.hosting!, guests: false } })).toBe(false)
    expect(mayLink(sampleApplet(), member, { applets: true, automations: false }, true)).toBe(false)
    expect(mayLink(sampleApplet(), member, { applets: true, automations: false }, false)).toBe(true)
  })

  it('previews for the creator and approvers where the node frames previews', () => {
    expect(mayPreview(sampleApplet(), 'u1', reader, settings)).toBe(true)
    expect(mayPreview(sampleApplet(), 'u9', reader, settings)).toBe(false)
    expect(mayPreview(sampleApplet(), 'u9', member, settings)).toBe(true)
    expect(mayPreview(sampleApplet(), 'u1', member, { ...settings, hosting: { ...settings.hosting!, portal_origin: null } })).toBe(false)
  })
})
