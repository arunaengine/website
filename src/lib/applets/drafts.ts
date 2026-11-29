// The drafts of an applet as the Drafts tab shows them: why a build failed in plain words, how its
// builder job stands, and who may collect, keep and delete (builds.rs, draft.rs, manifest.rs).
import type { Applet, AppletDraft } from '@/lib/api/applets'
import { draftActions, type Access, type Features } from './rights'

/** How the builder job of a draft that is still building stands, as the job routes say. */
export type JobStand = 'running' | 'ended' | 'unknown'

// The node's own reasons (builds.rs capture, draft.rs and manifest.rs) and their words.
const REASONS: ReadonlyArray<[RegExp, string]> = [
  [/^the build ended cancell?ed/, 'The build was canceled.'],
  [/^the build ended not_run/, 'The build did not run.'],
  [/^the build ended/, 'The build failed. Its job log says why.'],
  [/index\.html/, 'The build made no index.html at its top.'],
  [/has no digest/, 'A file the build wrote has no checksum, so it cannot be served.'],
  [/lockfile/, 'The package-lock.json the build wrote cannot be read.'],
  [/is no build output/, 'The build wrote a file outside its output folder.'],
  [/at most \d+ bytes/, 'The site the build made is too large to serve.'],
]

/**
 * Why a build failed; a reason the portal does not know is said plainly, never as the node's text.
 * Without a job the portal can open, the words point at no log.
 */
export function failureText(reason: string | null, log = true): string {
  if (!reason) return 'The build made no site.'
  const said = REASONS.find(([pattern]) => pattern.test(reason))?.[1] ?? 'The build made no site that can be served.'
  return log ? said : said.replace(' Its job log says why.', '')
}

export const JOB_WORDS: Record<JobStand, string> = {
  running: 'Running',
  ended: 'Ended, not collected',
  unknown: 'Not known',
}

/** The actions on one draft: collect a build whose job ended or cannot be read, keep, delete. */
export function draftRights(draft: Pick<AppletDraft, 'state'>, job: JobStand | undefined, applet: Pick<Applet, 'lifecycle'>, access: Access, features: Features) {
  const base = draftActions(draft, access)
  const on = features.applets === true
  return {
    collect: base.capture && on && job !== undefined && job !== 'running',
    keep: base.keep && on && applet.lifecycle !== 'taken_down',
    remove: base.remove,
  }
}

/** The line under the list: how long a draft lives and how many builds may start. */
export function roomText(drafts: { remaining: number; ttl_hours: number }, building: boolean): string {
  const lives = `A draft lives ${drafts.ttl_hours} hours unless you keep it. Running builds count too.`
  if (!building) return lives
  return `${lives} ${drafts.remaining} more ${drafts.remaining === 1 ? 'build' : 'builds'} may start now.`
}
