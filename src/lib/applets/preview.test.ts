import { describe, expect, it } from 'vitest'
import type { AppletVersion } from '@/lib/api/applets'
import { noPreviewWhy, previewAddress, previewedVersion } from './preview'
import { sampleApplet } from './testing'

const entry = (version: number, state: AppletVersion['state']): AppletVersion => ({ version, commit: null, state, created_by: 'u1', created_at: '2026-11-20T08:00:00Z', approved_by: state === 'approved' ? 'u2' : null })

describe('what a preview shows', () => {
  it('shows the newest private version before the applet is live, and says why an older one has none', () => {
    const waiting = sampleApplet({ lifecycle: 'waiting_for_approval', serving: 'preview', live_version: null, versions: [entry(1, 'private'), entry(2, 'private'), entry(3, 'taken_down')] })
    expect(previewedVersion(waiting)).toBe(2)
    expect(noPreviewWhy(waiting, 2)).toBeNull()
    expect(noPreviewWhy(waiting, 1)).toBe('A preview shows only the newest private version, version 2.')
  })

  it('shows no private version of a live applet, nor of a paused or taken down one', () => {
    const live = sampleApplet({ versions: [entry(1, 'approved'), entry(2, 'private')] })
    expect(previewedVersion(live)).toBeNull()
    expect(noPreviewWhy(live, 2)).toBe('While the applet is live, a preview shows no private version.')
    expect(previewedVersion(sampleApplet({ ...live, lifecycle: 'paused', serving: 'paused' }))).toBeNull()
    expect(previewedVersion(sampleApplet({ ...live, lifecycle: 'taken_down', serving: 'gone' }))).toBeNull()
  })

  it('starts the preview on the applet own host only', () => {
    const address = new URL(previewAddress(sampleApplet({ domains: [{ host: 'reads.lab.example.org', state: 'active', txt_value: 'x', checked_at: '2026-11-20T08:00:00Z' }] })))
    expect(address.host).toBe('submit-reads.apps.example.org')
    expect(address.pathname).toBe('/_aruna/auth/start')
    expect(address.searchParams.get('preview')).toBe('1')
  })
})
