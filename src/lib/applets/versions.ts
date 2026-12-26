// What each version of an applet offers in the Versions tab and what its steps say, as the node
// allows them (record.rs, lifecycle.rs, review.rs): request, roll back, take down, show changes.
import type { Applet, AppletVersion } from '@/lib/api/applets'
import { mayRequest, mayTakeVersion, rollbackTargets, type Access, type Features } from './rights'

/** Ask for this version, change the request for it, or move the request to it. */
export type RequestStep = 'ask' | 'change' | 'move'

export interface VersionActions {
  changes: boolean
  request: RequestStep | null
  rollback: boolean
  takeDown: boolean
}

export const REQUEST_LABELS: Record<RequestStep, string> = {
  ask: 'Request approval',
  change: 'Change the request',
  move: 'Change the request to this version',
}

/** The node's upkeep keeps these (record.rs: KEPT_APPROVED 3, KEPT_DRAFTS 5) and drops older ones. */
export const KEPT_TEXT = 'The node keeps the live version, the 3 newest approved and the 5 newest private versions, and the one that waits for approval. Older ones go away.'

type Entry = Pick<Applet, 'lifecycle' | 'pending' | 'repository' | 'versions' | 'live_version'>

/** The steps of one version; a request also needs a node that hosts applets. */
export function versionActions(applet: Entry, version: Pick<AppletVersion, 'version' | 'state'>, access: Access, features: Features, hosting: boolean): VersionActions {
  const open = version.state !== 'taken_down'
  const asks = open && hosting && mayRequest(applet, access, features)
  const pending = applet.pending
  return {
    changes: open && access.write === true,
    request: !asks ? null : pending?.version === version.version ? 'change' : pending ? 'move' : 'ask',
    rollback: rollbackTargets(applet, access).includes(version.version),
    takeDown: mayTakeVersion(applet, version, access),
  }
}

/** The version a new request starts with: the newest private one, else the newest not taken down. */
export function askedVersion(applet: Pick<Applet, 'versions' | 'pending'>): number | null {
  if (applet.pending) return applet.pending.version
  const open = applet.versions.filter((entry) => entry.state !== 'taken_down')
  const latest = (list: typeof open) => list.reduce<number | null>((top, entry) => (top === null || entry.version > top ? entry.version : top), null)
  return latest(open.filter((entry) => entry.state === 'private')) ?? latest(open)
}

/** What taking a version down does, for its confirmation. */
export function takeDownText(applet: Pick<Applet, 'live_version' | 'pending'>, version: number): string {
  const parts = [version === applet.live_version ? 'It is live, so the applet pauses until another version is approved or rolled back to, and then resumed.' : 'It can no longer be approved or rolled back to.']
  if (applet.pending?.version === version) parts.push('The request that waits for it goes away.')
  return `${parts.join(' ')} This cannot be undone.`
}

/** A commit as a short hash, or that the version names none. */
export function commitText(commit: string | null): string {
  return commit ? commit.slice(0, 7) : 'Not stated'
}
