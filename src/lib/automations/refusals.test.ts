import { describe, expect, it } from 'vitest'
import type { AutomationRefusal, RefusalKind } from '@/lib/api/automations'
import { featureText, refusalText } from './refusals'

const refusal = (kind: RefusalKind, detail = '', extra: Partial<AutomationRefusal> = {}): AutomationRefusal => ({ kind, status: 0, detail, retryAfter: null, feature: null, scope: null, ...extra })
const now = new Date(Date.UTC(2026, 10, 28, 12, 0, 0))

describe('refusal words', () => {
  it('words each kind of refusal without the node text', () => {
    expect(refusalText(refusal('not_found'), 'run')).toBe('This run is not known. It may belong to a group you cannot read.')
    expect(refusalText(refusal('forbidden'), 'step')).toBe('An admin of this group decides this.')
    expect(refusalText(refusal('stale', 'automation changed meanwhile; read again'))).toBe('Someone changed this workflow since you opened it. Nothing changed.')
    expect(refusalText(refusal('not_active', 'automation must be active to start'))).toBe('The workflow must be on to start.')
    expect(refusalText(refusal('conflict', 'only active automations can be paused'))).toBe('Only a workflow that is on can be paused.')
    expect(refusalText(refusal('conflict', 'firing is already succeeded'), 'run')).toBe('The run has already ended. Nothing changed.')
    expect(refusalText(refusal('invalid', 'automation has no manual trigger'))).toBe('This workflow has no Manual trigger, so nobody can start it by hand.')
    expect(refusalText(refusal('invalid', 'data_uploaded trigger needs a bucket'))).toBe('The node did not take this. Check the triggers, conditions and steps.')
  })

  it('says which feature is off and where', () => {
    expect(featureText('automations', 'group')).toBe('Automatic workflow starts are turned off for this group.')
    expect(featureText('automations', 'dependency')).toBe('Automatic workflow starts are off because workflows are turned off.')
    expect(refusalText(refusal('feature_off', '', { feature: 'applets', scope: 'realm' }))).toBe('Applets are turned off in this realm.')
  })

  it('names the limit and when to try again', () => {
    expect(refusalText(refusal('limited', 'max_active_firings limit reached', { retryAfter: 30 }), 'workflow', now))
      .toBe('Nothing started. Too many runs of this workflow go on at once. You can try again in 30 seconds.')
    expect(refusalText(refusal('limited', 'automation rate or byte cap reached', { retryAfter: 3600 }), 'workflow', now, 'Europe/Berlin'))
      .toBe('Nothing started. It reached its limit of starts or of copied data. You can try again at 14:00 CET.')
  })

  it('never writes the word automation in text a person reads', () => {
    const kinds: RefusalKind[] = ['not_found', 'forbidden', 'feature_off', 'limited', 'stale', 'not_active', 'busy', 'linked', 'conflict', 'invalid', 'unavailable', 'failed']
    for (const kind of kinds) expect(refusalText(refusal(kind, 'automation has been removed'), 'workflow', now)).not.toMatch(/automation/i)
  })
})
