import { describe, expect, it } from 'vitest'
import { draftRights, failureText, roomText } from './drafts'

const writer = { read: true, write: true, admin: false }
const reader = { read: true, write: false, admin: false }
const on = { applets: true, automations: true }
const live = { lifecycle: 'live' as const }

describe('applet drafts', () => {
  it('says why a build failed in plain words, never the node text', () => {
    expect(failureText('the build ended failed')).toBe('The build failed. Its job log says why.')
    expect(failureText('the build ended failed', false)).toBe('The build failed.')
    expect(failureText('the build ended cancelled')).toBe('The build was canceled.')
    expect(failureText('the build ended not_run')).toBe('The build did not run.')
    expect(failureText('a version holds no index.html at its root')).toBe('The build made no index.html at its top.')
    expect(failureText('the output app.js has no digest')).toContain('no checksum')
    expect(failureText('the lockfile changed')).toContain('package-lock.json')
    expect(failureText('something new on the node')).toBe('The build made no site that can be served.')
    expect(failureText(null)).toBe('The build made no site.')
  })

  it('offers collect once the job ended or cannot be read, never while it runs', () => {
    const building = { state: 'building' as const }
    expect(draftRights(building, 'running', live, writer, on).collect).toBe(false)
    expect(draftRights(building, undefined, live, writer, on).collect).toBe(false)
    expect(draftRights(building, 'ended', live, writer, on).collect).toBe(true)
    expect(draftRights(building, 'unknown', live, writer, on).collect).toBe(true)
    expect(draftRights({ state: 'ready' }, undefined, live, writer, on)).toEqual({ collect: false, keep: true, remove: true })
  })

  it('leaves every change out for a reader, and collect and keep while applets are off', () => {
    expect(draftRights({ state: 'ready' }, undefined, live, reader, on)).toEqual({ collect: false, keep: false, remove: false })
    expect(draftRights({ state: 'ready' }, undefined, live, { read: null, write: null, admin: null }, on).remove).toBe(false)
    const off = { applets: false, automations: true }
    expect(draftRights({ state: 'ready' }, undefined, live, writer, off)).toEqual({ collect: false, keep: false, remove: true })
    expect(draftRights({ state: 'ready' }, undefined, { lifecycle: 'taken_down' }, writer, on).keep).toBe(false)
  })

  it('says how long a draft lives and how many builds may start', () => {
    expect(roomText({ remaining: 1, ttl_hours: 24 }, true)).toBe('A draft lives 24 hours unless you keep it. Running builds count too. 1 more build may start now.')
    expect(roomText({ remaining: 0, ttl_hours: 24 }, false)).toBe('A draft lives 24 hours unless you keep it. Running builds count too.')
  })
})
