// Who may see, edit, build, ask for approval, decide, pause, resume and take down an applet, as the
// node checks it (records.rs, lifecycle.rs, review.rs, source.rs, builds.rs, domains.rs, change.rs).
// Unknown access, features or settings never allow.
import type { Applet, AppletDraft, AppletSettings, AppletVersion } from '@/lib/api/applets'

/**
 * The caller's rights in the applet's group on its host node; null is unknown. `write` also stands
 * for WRITE on the group's applet bucket, which lies below the group's data (the node's Publish).
 * `admin` is a group admin or a realm groups admin.
 */
export interface Access {
  read: boolean | null
  write: boolean | null
  admin: boolean | null
  home?: boolean | null
}

/** The features in effect for the group on the applet's host node; null while unknown. */
export interface Features {
  applets: boolean | null
  automations: boolean | null
}

type Entry = Pick<Applet, 'lifecycle' | 'pending' | 'repository' | 'versions' | 'live_version'>
const alive = (applet: Pick<Applet, 'lifecycle'>) => applet.lifecycle !== 'taken_down'
const writes = (access: Access) => access.write === true

export function maySee(access: Access): boolean {
  return access.read === true
}

/** A new applet goes to a node that hosts applets, with applets on for the group. */
export function mayCreate(access: Access, features: Features, settings: AppletSettings | null): boolean {
  return writes(access) && features.applets === true && Boolean(settings?.hosting)
}

/** Commits to the source need a repository; the node refuses them while applets are off. */
export function mayEditSource(applet: Entry, access: Access, features: Features): boolean {
  return writes(access) && features.applets === true && applet.repository !== null
}

/** A build needs a node that builds, a repository, room for a draft and applets on. */
export function mayBuild(applet: Entry, access: Access, features: Features, settings: AppletSettings | null, room: number | null): boolean {
  return writes(access) && features.applets === true && alive(applet) && applet.repository !== null && Boolean(settings?.building) && room !== null && room > 0
}

/** A release copies a commit's static files as a private version; no build runs. */
export function mayRelease(applet: Entry, access: Access, features: Features): boolean {
  return writes(access) && features.applets === true && alive(applet) && applet.repository !== null
}

/** Capture a running build, keep a ready one, delete any. */
export function draftActions(draft: Pick<AppletDraft, 'state'>, access: Access): { capture: boolean; keep: boolean; remove: boolean } {
  const write = writes(access)
  return { capture: write && draft.state === 'building', keep: write && draft.state === 'ready', remove: write }
}

const askable = (version: Pick<AppletVersion, 'state'>) => version.state !== 'taken_down'

/** Any version not taken down may be asked for; a waiting request is replaced by the new one. */
export function mayRequest(applet: Entry, access: Access, features: Features): boolean {
  return writes(access) && features.applets === true && alive(applet) && applet.versions.some(askable)
}

/** The node approves with applets on; a request with grants needs a group admin. */
export function mayApprove(applet: Entry, access: Access, features: Features): boolean {
  if (!applet.pending || !alive(applet) || !writes(access) || features.applets !== true) return false
  return !hasGrants(applet.pending.grants) || access.admin === true
}

/** Rejecting needs WRITE on the group's data, also while applets are off. It takes no note. */
export function mayReject(applet: Entry, access: Access): boolean {
  return writes(access) && applet.pending !== null
}

export function mayPause(applet: Pick<Applet, 'lifecycle'>, access: Access): boolean {
  return writes(access) && applet.lifecycle === 'live'
}

/**
 * Only an applet its owner paused resumes, and only with a live version; the feature switch never pauses
 * or resumes one. With its account switched off only a group admin resumes it.
 */
export function mayResume(applet: Pick<Applet, 'lifecycle' | 'live_version' | 'account_off'>, access: Access): boolean {
  return writes(access) && applet.lifecycle === 'paused' && applet.live_version !== null
    && (!applet.account_off || (access.admin === true && access.home !== false && access.home !== null))
}

/** The approved versions that are not live, to serve instead. */
export function rollbackTargets(applet: Entry, access: Access): number[] {
  if (!writes(access) || !alive(applet)) return []
  return applet.versions.filter((entry) => entry.state === 'approved' && entry.version !== applet.live_version).map((entry) => entry.version)
}

/** The whole applet goes down for good; it keeps its record and its address. */
export function mayTakeDown(applet: Pick<Applet, 'lifecycle'>, access: Access): boolean {
  return writes(access) && alive(applet)
}

/** On a taken down applet the node would turn its live version's take down into a pause. */
export function mayTakeVersion(applet: Pick<Applet, 'lifecycle'>, version: Pick<AppletVersion, 'state'>, access: Access): boolean {
  return writes(access) && alive(applet) && version.state !== 'taken_down'
}

/** The creator and approvers preview; the node needs a portal origin for the frame. */
export function mayPreview(applet: Pick<Applet, 'created_by'>, userId: string | null, access: Access, settings: AppletSettings | null): boolean {
  if (!settings?.hosting?.portal_origin) return false
  return (userId !== null && applet.created_by === userId) || writes(access)
}

/** The node may refuse embedding; switching it off is always open to an editor. */
export function mayEmbed(access: Access, settings: AppletSettings | null): boolean {
  return writes(access) && settings?.hosting?.embedding === true
}

/** Guests are set by a group admin, on a node that allows them. */
export function mayGuests(access: Access, settings: AppletSettings | null): boolean {
  return writes(access) && access.admin === true && settings?.hosting?.guests === true
}

/** Custom domains need a node that serves them and applets on to add one. */
export function mayAddDomain(access: Access, features: Features, settings: AppletSettings | null): boolean {
  return writes(access) && features.applets === true && settings?.hosting?.custom_domains === true
}

/** Linking needs applets on, and automations on (with workflows below) for a non-empty list. */
export function mayLink(applet: Pick<Applet, 'lifecycle'>, access: Access, features: Features, linking: boolean): boolean {
  return writes(access) && alive(applet) && features.applets === true && (!linking || features.automations === true)
}

/** Whether the grants read, start or take in anything, so approving them makes an account. */
export function hasGrants(grants: Pick<Applet['grants'], 'read' | 'references' | 'start' | 'submissions'>): boolean {
  return grants.read.length > 0 || grants.references.length > 0 || grants.start !== null || grants.submissions !== null
}
