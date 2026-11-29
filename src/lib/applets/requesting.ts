// The form of a request for approval: what goes live, what the applet may use and how much a visitor
// may do, turned into the node's request. Paths are permission paths of the group on the host node
// (wire.rs); a limit left empty means no cap.
import type { Applet, AppletAccess, AppletGrants, AppletLimits, AppletStart, ApprovalRequest } from '@/lib/api/applets'
import { siteOrigin } from './asking'

const GIB = 1024 ** 3
const MINUTE = 60_000

export type OftenLimits = Pick<AppletLimits, 'visitor_hourly' | 'visitor_daily' | 'applet_daily'>
export type RunLimits = Pick<AppletLimits, 'cpu_cores' | 'ram_bytes' | 'walltime_ms'>

export const OFTEN_SETS: ReadonlyArray<[string, OftenLimits]> = [
  ['No caps', { visitor_hourly: null, visitor_daily: null, applet_daily: null }],
  ['Light use', { visitor_hourly: 5, visitor_daily: 20, applet_daily: 200 }],
  ['Busy use', { visitor_hourly: 20, visitor_daily: 100, applet_daily: 1000 }],
]

export const RUN_SETS: ReadonlyArray<[string, RunLimits]> = [
  ['No caps', { cpu_cores: null, ram_bytes: null, walltime_ms: null }],
  ['Small runs', { cpu_cores: 1, ram_bytes: 2 * GIB, walltime_ms: 15 * MINUTE }],
  ['Medium runs', { cpu_cores: 2, ram_bytes: 4 * GIB, walltime_ms: 60 * MINUTE }],
  ['Large runs', { cpu_cores: 4, ram_bytes: 16 * GIB, walltime_ms: 240 * MINUTE }],
]

/** Grants that read, take in and start nothing, without limits. */
export const NO_USE: AppletGrants = {
  read: [], references: [], start: null, submissions: null,
  limits: { cpu_cores: null, ram_bytes: null, walltime_ms: null, upload_bytes: null, visitor_hourly: null, visitor_daily: null, applet_daily: null, active_runs: null },
}

export const UPLOAD_SIZES: ReadonlyArray<number | null> = [null, 100 * 1024 ** 2, GIB, 10 * GIB, 20 * GIB, 50 * GIB]

export interface RequestForm {
  version: number | null
  access: AppletAccess
  /** The paths the request reads now, each kept or not. */
  reads: Array<{ path: string; kept: boolean }>
  /** More paths, one `bucket/path` per line. */
  more: string
  bucket: string
  folder: string
  start: AppletStart | null
  limits: AppletLimits
  /** Sites that may frame it, one per line. */
  sites: string
}

/** The form as the request that waits says it, else as the applet serves now. */
export function requestForm(applet: Pick<Applet, 'pending' | 'access' | 'grants' | 'embedding'>, version: number | null): RequestForm {
  const pending = applet.pending
  const grants = pending?.grants ?? applet.grants
  return {
    version,
    access: pending?.access ?? (applet.access === 'private' ? 'group_members' : applet.access),
    reads: grants.read.map((path) => ({ path, kept: true })),
    more: '',
    bucket: grants.submissions?.bucket ?? '',
    folder: grants.submissions?.prefix ?? '',
    start: grants.start,
    limits: { ...grants.limits },
    sites: (pending?.origins ?? applet.embedding.origins).join('\n'),
  }
}

/** The group's root on the host node: `/<realm>/g/<group>/data/<node>/`. */
export const dataRoot = (realmId: string, groupId: string, hostNode: string) => `/${realmId}/g/${groupId}/data/${hostNode}/`

/** A `bucket/path` line as a permission path, or null when it names no bucket or climbs out. */
export function readPath(line: string, root: string): string | null {
  const parts = line.trim().replace(/^\/+/, '').split('/')
  if (!parts[0] || parts.some((part) => part === '..' || part === '.')) return null
  return `${root}${parts.join('/')}`
}

export type FormResult = { request: ApprovalRequest } | { error: string; field: 'version' | 'more' | 'bucket' | 'sites' }

/** The node's request from the form, or what is wrong with it. `framing` is whether sites may be set. */
export function formRequest(form: RequestForm, root: string, base: Pick<Applet, 'grants' | 'embedding' | 'pending'>, framing: boolean, maxSites: number): FormResult {
  if (form.version === null) return { error: 'Choose a version.', field: 'version' }
  const more: string[] = []
  for (const line of form.more.split('\n').filter((entry) => entry.trim())) {
    const path = readPath(line, root)
    if (!path) return { error: `${line.trim()} is not a path in a bucket of the group.`, field: 'more' }
    more.push(path)
  }
  const bucket = form.bucket.trim()
  if (bucket.includes('/')) return { error: 'Name only the bucket here. The folder goes below.', field: 'bucket' }
  const sites: string[] = []
  if (framing) {
    for (const line of form.sites.split(/\s+/).filter(Boolean)) {
      const origin = siteOrigin(line)
      if (!origin) return { error: `${line} is not an exact https:// address without a path.`, field: 'sites' }
      if (!sites.includes(origin)) sites.push(origin)
    }
    if (sites.length > maxSites) return { error: `At most ${maxSites} ${maxSites === 1 ? 'site' : 'sites'} may frame it.`, field: 'sites' }
  }
  const before = base.pending?.grants ?? base.grants
  const grants: AppletGrants = {
    read: [...new Set([...form.reads.filter((entry) => entry.kept).map((entry) => entry.path), ...more])],
    references: before.references,
    start: form.start,
    submissions: bucket ? { bucket, prefix: form.folder.trim().replace(/^\/+/, '') } : null,
    limits: { ...form.limits },
  }
  const origins = framing ? sites : base.pending?.origins ?? base.embedding.origins
  return { request: { version: form.version, access: form.access, grants, origins } }
}
