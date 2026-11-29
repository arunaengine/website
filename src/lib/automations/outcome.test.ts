import { describe, expect, it } from 'vitest'
import { ApiError } from '@/lib/api/client'
import { failureOf, UNCONFIRMED_TEXT } from './outcome'

describe('a failed change', () => {
  it('is not confirmed when no answer came or a gateway gave up', () => {
    expect(failureOf(new TypeError('Failed to fetch'), 'run')).toEqual({ text: UNCONFIRMED_TEXT, unconfirmed: true })
    expect(failureOf(new ApiError(504, 'Gateway Timeout'), 'run').unconfirmed).toBe(true)
  })

  it('says a refusal in plain words', () => {
    const busy = failureOf(new ApiError(409, 'x', undefined, { error: 'cannot delete automation while active firings exist' }), 'workflow')
    expect(busy).toEqual({ text: 'Runs of this workflow still go on. Cancel them or let them end, then delete it.', unconfirmed: false })
    const limited = failureOf(new ApiError(429, 'x', undefined, {}, undefined, new Headers({ 'Retry-After': '30' })), 'event', new Date(0), 'UTC')
    expect(limited.text).toContain('You can try again in 30 seconds.')
  })
})
