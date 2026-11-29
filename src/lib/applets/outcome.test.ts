import { describe, expect, it } from 'vitest'
import { ApiError } from '@/lib/api/client'
import { UNCONFIRMED_TEXT } from '@/lib/automations/outcome'
import { appletFailure, checkText, pauseAsks, servingText } from './outcome'

describe('a failed applet change', () => {
  it('is not confirmed when no answer came or a gateway gave up', () => {
    expect(appletFailure(new TypeError('Failed to fetch'))).toEqual({ text: UNCONFIRMED_TEXT, unconfirmed: true })
    expect(appletFailure(new ApiError(502, 'Bad Gateway')).unconfirmed).toBe(true)
  })

  it('says a changed record and a feature refusal in plain words', () => {
    const stale = appletFailure(new ApiError(409, 'x', undefined, { error: 'the applet changed meanwhile; read it again' }))
    expect(stale).toEqual({ text: 'Someone changed this applet since you opened it. Nothing changed. Read it again.', unconfirmed: false })
    const off = appletFailure(new ApiError(403, 'x', undefined, { error: 'feature_disabled', feature: 'automations', scope: 'dependency' }))
    expect(off.unconfirmed).toBe(false)
    expect(off.text).not.toContain('feature_disabled')
  })
})

describe('what an applet serves', () => {
  it('names the live version and says nothing for every other state', () => {
    expect(servingText({ serving: 'live', live_version: 3 })).toBe('Version 3')
    expect(servingText({ serving: 'paused', live_version: 3 })).toBe('Nothing, it is paused')
    expect(servingText({ serving: 'strange', live_version: 3 })).toBe('Not known')
  })

  it('says what a failed domain check may have found', () => {
    expect(checkText('pending')).toContain('another applet serves this domain')
    expect(checkText('active')).toBe('The check passed. It serves at this domain.')
  })
})

describe('pausing an applet', () => {
  it('asks first only while its address serves visitors', () => {
    expect(pauseAsks({ serving: 'live' })).toBe(true)
    for (const serving of ['preview', 'feature_paused', 'gone', 'paused']) expect(pauseAsks({ serving })).toBe(false)
  })
})
