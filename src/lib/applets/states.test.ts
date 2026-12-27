import { describe, expect, it } from 'vitest'
import { appletNote, appletState, DEFAULT_CHIP, domainState, draftState, inChip, LIST_CHIPS, versionState } from './states'
import { NO_GRANTS, sampleApplet } from './testing'

const pending = { version: 2, access: 'public' as const, grants: NO_GRANTS, origins: [], requested_by: 'u1', requested_at: '2026-11-21T08:00:00Z' }

describe('applet states', () => {
  it('says what is served now, and a published applet that is not served says so', () => {
    expect(appletState(sampleApplet())).toEqual({ label: 'Live', tone: 'done' })
    expect(appletState(sampleApplet({ lifecycle: 'waiting_for_approval', serving: 'preview' }))).toEqual({ label: 'Waiting for approval', tone: 'attention' })
    expect(appletState(sampleApplet({ serving: 'feature_paused' }))).toEqual({ label: 'Not served', tone: 'attention' })
    expect(appletState(sampleApplet({ lifecycle: 'paused', serving: 'gone' })).label).toBe('Not served')
    expect(appletState(sampleApplet({ lifecycle: 'paused', serving: 'paused' })).label).toBe('Paused')
    expect(appletState(sampleApplet({ lifecycle: 'gone' as never })).label).toBe('Unknown')
  })

  it('gives the reason under the name, once per fact', () => {
    expect(appletNote(sampleApplet())).toBeNull()
    expect(appletNote(sampleApplet({ serving: 'feature_paused' }))).toBe('Applets are off for this group')
    expect(appletNote(sampleApplet({ serving: 'gone' }))).toBe('This node hosts no applets')
    expect(appletNote(sampleApplet({ pending }))).toBe('Version 2 waits for approval')
    expect(appletNote(sampleApplet({ lifecycle: 'paused', serving: 'paused', account_off: true }))).toBe('The account of this applet is switched off. A group admin can restart it')
    expect(appletNote(sampleApplet({ lifecycle: 'waiting_for_approval', serving: 'preview', pending }))).toBeNull()
    expect(appletNote(sampleApplet({ lifecycle: 'taken_down', serving: 'gone' }))).toBe('Kept so its address is never reused')
  })

  it('marks the live and the waiting version from the record', () => {
    const applet = sampleApplet({ live_version: 1, pending })
    expect(versionState({ version: 1, state: 'approved' }, applet).label).toBe('Live')
    expect(versionState({ version: 2, state: 'private' }, applet).label).toBe('Waiting for approval')
    expect(versionState({ version: 3, state: 'private' }, applet).label).toBe('Private')
    expect(versionState({ version: 4, state: 'taken_down' }, applet).label).toBe('Taken down')
    expect(versionState({ version: 1, state: 'approved' }, { ...applet, lifecycle: 'taken_down' }).label).toBe('Approved')
  })

  it('words drafts and custom domains', () => {
    expect(draftState({ state: 'failed' })).toEqual({ label: 'Failed', tone: 'failed' })
    expect(draftState({ state: 'building' }).label).toBe('Building')
    expect(domainState({ state: 'pending' }).label).toBe('Waiting for check')
    expect(domainState({ state: 'suspended' }).tone).toBe('attention')
  })

  it('opens the list on the applets in use, which leave out taken down ones', () => {
    expect(DEFAULT_CHIP).toBe('in_use')
    expect(LIST_CHIPS.map((entry) => entry.label)).toEqual(['In use', 'Live', 'Waiting for approval', 'Paused', 'Private', 'Taken down'])
    expect(inChip(sampleApplet({ lifecycle: 'paused' }), 'in_use')).toBe(true)
    expect(inChip(sampleApplet({ lifecycle: 'taken_down' }), 'in_use')).toBe(false)
    expect(inChip(sampleApplet({ lifecycle: 'taken_down' }), 'taken_down')).toBe(true)
  })
})
