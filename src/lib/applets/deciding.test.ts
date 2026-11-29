import { describe, expect, it } from 'vitest'
import type { PendingApproval } from '@/lib/api/applets'
import { approveLine, ownRequest, reviewWhy, samePending } from './deciding'
import { NO_GRANTS, sampleApplet } from './testing'

const pending: PendingApproval = { version: 2, access: 'public', grants: NO_GRANTS, origins: [], requested_by: 'u1', requested_at: '2026-11-28T08:00:00Z' }
const reads = { ...NO_GRANTS, read: ['/r/g/g1/data/n1/raw/**'] }
const writer = { read: true, write: true, admin: false }
const on = { applets: true, automations: true }

describe('the review of a waiting version', () => {
  it('knows the person who asked', () => {
    expect(ownRequest({ pending }, 'u1')).toBe(true)
    expect(ownRequest({ pending }, 'u2')).toBe(false)
    expect(ownRequest({ pending }, null)).toBe(false)
  })

  it('takes a request read again as the same only when nothing of it changed', () => {
    expect(samePending(pending, { ...pending })).toBe(true)
    expect(samePending(pending, { ...pending, grants: reads })).toBe(false)
    expect(samePending(pending, { ...pending, requested_at: '2026-11-29T08:00:00Z' })).toBe(false)
    expect(samePending(pending, null)).toBe(false)
  })

  it('says why Approve is missing: applets off, not known, or grants for a group admin', () => {
    const decision = { approve: false, reject: true }
    expect(approveLine({ pending }, writer, { applets: false, automations: true }, decision, 'Plant genomics')).toContain('Applets are off for Plant genomics')
    expect(approveLine({ pending }, writer, { applets: null, automations: null }, decision, 'Plant genomics')).toContain('not known')
    expect(approveLine({ pending: { ...pending, grants: reads } }, writer, on, decision, 'Plant genomics')).toBe('It asks for grants, so a group admin of Plant genomics approves it.')
    expect(approveLine({ pending }, writer, on, { approve: true, reject: true }, 'Plant genomics')).toBeNull()
  })

  it('says Withdraw to the person who asked and Reject with its note to others', () => {
    const applet = sampleApplet({ pending })
    expect(reviewWhy(applet, { approve: true, reject: true }, true, 'Plant genomics')).toContain('Withdraw ends your request and version 1 keeps serving.')
    expect(reviewWhy(applet, { approve: true, reject: true }, false, 'Plant genomics')).toContain('The node keeps no note with a rejection.')
    expect(reviewWhy({ ...applet, live_version: null }, { approve: false, reject: true }, false, 'G')).toContain('the applet stays private')
    expect(reviewWhy(applet, { approve: false, reject: false }, false, 'Plant genomics')).toContain('A member who writes the data of Plant genomics decides.')
  })
})
