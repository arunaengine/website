import { describe, expect, it } from 'vitest'
import { ApiError } from '@/lib/api/client'
import { badField, installKey, refusalText, rightPlace, settingRefusal, slotName, triggerList, uncertain } from './words'

const refused = (status: number, message: string, code?: string) => new ApiError(status, message, code)

describe('plugin words', () => {
  it('names states, triggers, places and slots', () => {
    expect(installKey({ status: 'blocked', blocked_reason: null, failed: null })).toBe('waiting')
    expect(installKey({ status: 'blocked', blocked_reason: 'drained', failed: null })).toBe('unavailable')
    expect(installKey({ status: 'preparing', blocked_reason: null, failed: 'role' })).toBe('attention')
    expect(triggerList(['dataset_created', 'manual'])).toBe('When a dataset is created, by hand')
    expect(rightPlace(['/R/g/G/**'], '/R/g/G', 'Plant genomics')).toBe('All of Plant genomics')
    expect(rightPlace(['/R/g/G/meta/runs/**'], '/R/g/G', 'Plant genomics')).toBe('/meta/runs/**')
    expect(slotName('zenodo_token')).toBe('Zenodo token')
  })

  it('turns node refusals into sentences and names their field', () => {
    const missing = refused(400, 'settings: `channel` needs a value')
    expect(settingRefusal(missing)).toEqual({ name: 'channel', why: 'missing' })
    expect(refusalText(missing, () => 'Channel')).toBe('Enter a value for Channel.')
    expect(badField(missing)).toBe('channel')
    const outside = refused(400, '`/x/**` is not a write resource of this group')
    expect(refusalText(outside)).toMatch(/^Write: enter a folder under \/meta\/ or \/data\//)
    expect(badField(outside)).toBe('write')
    const secret = refused(400, 'no bearer secret `group:zenodo-token` for `zenodo_token`')
    expect(refusalText(secret)).toBe('There is no secret zenodo-token that Zenodo token can use. It needs a bearer token.')
    expect(badField(secret)).toBe('zenodo_token')
    expect(refusalText(refused(403, 'Forbidden'))).toBe('Only an admin of this group may change its plugins.')
    expect(refusalText(refused(429, 'Too many requests.', 'runs_queued'))).toMatch(/^Too many unfinished runs/)
  })

  it('treats a lost answer as not confirmed', () => {
    expect(uncertain(new TypeError('Failed to fetch'))).toBe(true)
    expect(uncertain(refused(502, 'Relaying to a management node failed', 'relay_failed'))).toBe(true)
    expect(uncertain(refused(400, 'settings: `a` needs a value'))).toBe(false)
  })
})
