// What a person reads after a change of an applet failed: the node's refusal in plain words, or that
// no answer came. The node takes no idempotency key, so a change without an answer is never sent
// again by itself: the page reads the applet again instead.
import { appletRefusal } from '@/lib/api/applets'
import { localZone, UNCONFIRMED_TEXT, type Failure } from '@/lib/automations/outcome'
import { refusalText, type Subject } from './refusals'

const GATEWAY = new Set([502, 504])

export function appletFailure(error: unknown, subject: Subject = 'applet', now: Date = new Date(), zone = localZone()): Failure {
  const refusal = appletRefusal(error)
  if (!refusal || GATEWAY.has(refusal.status)) return { text: UNCONFIRMED_TEXT, unconfirmed: true }
  return { text: refusalText(refusal, subject, now, zone), unconfirmed: false }
}

/** What the applet's host serves now, in a few words. */
export function servingText(applet: { serving: string; live_version: number | null }): string {
  switch (applet.serving) {
    case 'live':
      return applet.live_version !== null ? `Version ${applet.live_version}` : 'Nothing'
    case 'preview':
      return 'Its newest version, to its creator and approvers'
    case 'feature_paused':
      return 'Nothing, applets are off for the group'
    case 'paused':
      return 'Nothing, it is paused'
    case 'gone':
      return 'Nothing'
    default:
      return 'Not known'
  }
}

/** What a domain check found; the node says only the state it left the domain in. */
export function checkText(state: string): string {
  if (state === 'active') return 'The check passed. It serves at this domain.'
  return 'The check did not pass. The TXT record was not found, or another applet serves this domain already.'
}

/** Pausing asks first only while its address serves visitors; an applet that serves nobody pauses at once. */
export function pauseAsks(applet: { serving: string }): boolean {
  return applet.serving === 'live'
}

export const PAUSE_TEXT = 'Visitors lose its page: its address serves nothing until you resume it. Turning applets off and on never resumes it.'
