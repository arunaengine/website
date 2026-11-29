// What a person reads after a change of a workflow, a run or a step failed: the node's refusal in
// plain words, or that the answer never came. No route takes an idempotency key, so a change without
// an answer is never sent again by itself: the page reads the record again instead.
import { automationRefusal } from '@/lib/api/automations'
import { refusalText, type Subject } from './refusals'

export interface Failure {
  text: string
  /** True when the change may have happened: no answer came, or a gateway gave up waiting. */
  unconfirmed: boolean
}

export const UNCONFIRMED_TEXT = 'The node did not confirm this. The page reads it again. Check what happened before you try again.'

const GATEWAY = new Set([502, 504])

export function failureOf(error: unknown, subject: Subject, now: Date = new Date(), zone = localZone()): Failure {
  const refusal = automationRefusal(error)
  if (!refusal || GATEWAY.has(refusal.status)) return { text: UNCONFIRMED_TEXT, unconfirmed: true }
  return { text: refusalText(refusal, subject, now, zone), unconfirmed: false }
}

export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}
