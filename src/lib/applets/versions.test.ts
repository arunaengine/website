import { describe, expect, it } from 'vitest'
import type { AppletVersion } from '@/lib/api/applets'
import type { Access, Features } from './rights'
import { NO_GRANTS, sampleApplet } from './testing'
import { askedVersion, takeDownText, versionActions } from './versions'

const writer: Access = { read: true, write: true, admin: false }
const reader: Access = { read: true, write: false, admin: false }
const on: Features = { applets: true, automations: true }
const off: Features = { applets: false, automations: true }
const entry = (version: number, state: AppletVersion['state']): AppletVersion => ({ version, commit: null, state, created_by: 'u1', created_at: '2026-11-20T08:00:00Z', approved_by: state === 'approved' ? 'u2' : null })
const applet = sampleApplet({ live_version: 2, versions: [entry(1, 'approved'), entry(2, 'approved'), entry(3, 'private'), entry(4, 'taken_down')] })

describe('the steps of a version', () => {
  it('offers a request, a rollback to an earlier approved one and taking down to a member who writes', () => {
    expect(versionActions(applet, entry(1, 'approved'), writer, on, true)).toEqual({ changes: true, request: 'ask', rollback: true, takeDown: true })
    expect(versionActions(applet, entry(2, 'approved'), writer, on, true).rollback).toBe(false)
  })

  it('changes the request of the waiting version and moves it from another one', () => {
    const waiting = { ...applet, pending: { version: 3, access: 'public' as const, grants: NO_GRANTS, origins: [], requested_by: 'u1', requested_at: '2026-11-28T08:00:00Z' } }
    expect(versionActions(waiting, entry(3, 'private'), writer, on, true).request).toBe('change')
    expect(versionActions(waiting, entry(1, 'approved'), writer, on, true).request).toBe('move')
  })

  it('offers nothing on a version taken down but its record', () => {
    expect(versionActions(applet, entry(4, 'taken_down'), writer, on, true)).toEqual({ changes: false, request: null, rollback: false, takeDown: false })
  })

  it('offers no step the node would refuse or turn into a pause on a taken down applet', () => {
    const gone = { ...applet, lifecycle: 'taken_down' as const }
    expect(versionActions(gone, entry(2, 'approved'), writer, on, true)).toEqual({ changes: true, request: null, rollback: false, takeDown: false })
    expect(versionActions(gone, entry(3, 'private'), writer, on, true).takeDown).toBe(false)
  })

  it('leaves the request out while applets are off or the node hosts none', () => {
    expect(versionActions(applet, entry(3, 'private'), writer, off, true).request).toBeNull()
    expect(versionActions(applet, entry(3, 'private'), writer, on, false).request).toBeNull()
    expect(versionActions(applet, entry(3, 'private'), writer, off, true).takeDown).toBe(true)
  })

  it('gives a person who may only read no step', () => {
    expect(versionActions(applet, entry(1, 'approved'), reader, on, true)).toEqual({ changes: false, request: null, rollback: false, takeDown: false })
    expect(versionActions(applet, entry(1, 'approved'), { read: null, write: null, admin: null }, on, true).changes).toBe(false)
  })
})

describe('what a request and a take down start from', () => {
  it('asks for the newest private version first', () => {
    expect(askedVersion(applet)).toBe(3)
    expect(askedVersion({ ...applet, versions: [entry(1, 'approved'), entry(2, 'taken_down')] })).toBe(1)
    expect(askedVersion({ ...applet, versions: [] })).toBeNull()
  })

  it('says what taking the live version down does', () => {
    expect(takeDownText(applet, 2)).toContain('The applet pauses.')
    expect(takeDownText(applet, 1)).toContain('can no longer be approved')
  })
})
