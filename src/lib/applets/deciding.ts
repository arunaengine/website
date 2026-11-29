// The review of an applet version that waits: who asked, whether the request is still the one that
// was read, and the lines that say why Approve or Reject is missing (lifecycle.rs). The rule of who
// decides lives in DECIDES of src/lib/approvals/rules.ts.
import type { Applet, PendingApproval } from '@/lib/api/applets'
import { hasGrants, type Access, type Features } from './rights'

export interface Decision {
  approve: boolean
  reject: boolean
}

/** The person who asked withdraws their own request instead of rejecting it. */
export function ownRequest(applet: Pick<Applet, 'pending'>, userId: string | null): boolean {
  return userId !== null && applet.pending?.requested_by === userId
}

/** Whether a request read again is the one that was reviewed: same version, settings and time. */
export function samePending(seen: PendingApproval | null, now: PendingApproval | null): boolean {
  if (!seen || !now) return false
  return seen.version === now.version && seen.requested_at === now.requested_at && seen.access === now.access
    && JSON.stringify(seen.grants) === JSON.stringify(now.grants) && JSON.stringify(seen.origins) === JSON.stringify(now.origins)
}

/** Why Approve is not offered, in one line; null when it is, or when the person may not decide. */
export function approveLine(applet: Pick<Applet, 'pending'>, access: Access, features: Features, decision: Decision, groupName: string): string | null {
  if (decision.approve || !decision.reject || !applet.pending) return null
  if (features.applets === false) return `Applets are off for ${groupName}, so it can be approved only once they are on again.`
  if (features.applets === null) return `Whether applets are on for ${groupName} is not known right now, so it is not approved here.`
  if (hasGrants(applet.pending.grants) && access.admin !== true) return `It asks for grants, so a group admin of ${groupName} approves it.`
  return null
}

/** The line under the title: what waits and what each answer does. */
export function reviewWhy(applet: Pick<Applet, 'name' | 'pending' | 'live_version'>, decision: Decision, own: boolean, groupName: string): string {
  const version = applet.pending?.version
  const waits = `Version ${version} of ${applet.name} waits for approval.`
  if (!decision.approve && !decision.reject) return `${waits} A member who writes the data of ${groupName} decides.`
  const after = applet.live_version !== null ? `version ${applet.live_version} keeps serving` : 'the applet stays private'
  if (own && decision.reject) return `${waits} Withdraw ends your request and ${after}.`
  if (decision.reject) return `${waits} Reject ends the request and ${after}. The node keeps no note with a rejection.`
  return waits
}
