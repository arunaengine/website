// What the applets area keeps: applet records as the host node holds them, their source, version
// files and drafts, and each node's hosting settings. It lives in `state.area('applets')`.
import type { AppletAccess, AppletGrants, AppletLifecycle, GrantsInput, AppletServing, AppletSettings, DomainState, GuestPolicy, VersionState } from '../../src/lib/api/applets'
import { featureState } from '../areas/realm'
import type { Context } from '../context'
import { isoTime, signedIn } from '../context'
import { hashParts } from '../random'
import { refuse } from '../router'
import type { SimState } from '../state'
import type { Person } from '../world'
import { seedApplets } from './seed'

export interface VersionEntry {
  version: number
  commit: string | null
  state: VersionState
  createdBy: string
  createdAtMs: number
  approvedBy: string | null
  /** The served files with their digests, as the version's manifest pins them. */
  files: Record<string, string>
  packages: Array<{ name: string; version: string }>
  /** A released version's files as base64, served by the stand-in page; seeded versions have none. */
  contents?: Record<string, string>
}

export interface DraftEntry {
  buildId: string
  jobId: string
  commit: string
  startedBy: string
  startedAtMs: number
  expiresAtMs: number
  /** When the builder job ends, how, and the files it writes. */
  endsAtMs: number
  outcome: 'succeeded' | 'failed'
  output: Record<string, string>
  /** The captured files of a ready draft, or why the build failed; neither while it builds. */
  files: Record<string, string> | null
  failed: string | null
}

export interface DomainEntry {
  host: string
  nonce: string
  state: DomainState
  failures: number
  checkedAtMs: number
  /** When its TXT and address records are published, so a DNS check finds them; null for never. */
  publishedAtMs: number | null
}

export interface AppletEntry {
  id: string
  groupId: string
  name: string
  slug: string
  host: string
  repository: string | null
  hostNode: string
  lifecycle: AppletLifecycle
  access: AppletAccess
  live: number | null
  versions: VersionEntry[]
  drafts: DraftEntry[]
  grants: AppletGrants
  embedding: { enabled: boolean; origins: string[] }
  guests: GuestPolicy | null
  domains: DomainEntry[]
  pending: { version: number; access: AppletAccess; grants: AppletGrants; origins: string[]; requestedBy: string; requestedAtMs: number } | null
  account: string | null
  createdBy: string
  createdAtMs: number
  revision: number
  automations: string[]
}

/** The repository of an applet's source: the head of main and the files of each commit. */
export interface SourceEntry {
  head: string
  commits: Map<string, Record<string, string>>
}

export interface AppletArea {
  applets: AppletEntry[]
  sources: Map<string, SourceEntry>
}

export function appletArea(state: SimState): AppletArea {
  return state.area('applets', () => seedApplets(state))
}

export const MAX_DRAFTS = 6
export const CATALOGUE = [
  { name: 'vue', version: '3.5.42', role: 'framework', license: 'MIT', license_source: 'npm:vue@3.5.42' },
  { name: 'echarts', version: '6.1.0', role: 'charts', license: 'Apache-2.0', license_source: 'npm:echarts@6.1.0' },
]
export const DRAFT_TTL_HOURS = 24

/** Each node's applet settings: Giessen main hosts and builds, Marburg storage hosts static applets. */
export function hostingOf(state: SimState, slug: string, origin: string): Omit<AppletSettings, 'feature_on'> {
  const domain = slug === 'n1' ? 'apps.example.org' : slug === 'n2' ? 'apps.marburg.example.org' : null
  if (!domain) return { hosting: null, building: null }
  const full = slug === 'n1'
  return {
    hosting: { applet_domain: domain, custom_domains: full, guests: full, embedding: full, max_origins: 8, portal_origin: origin },
    building: full
      ? {
        backend: 'giessen-build',
        image: 'harbor.computational.bio.uni-giessen.de/aruna/applet-builder@sha256:5f2c0d1e',
        mirror: false,
        max_drafts: MAX_DRAFTS,
        draft_ttl_hours: DRAFT_TTL_HOURS,
        catalogue: CATALOGUE,
      }
      : null,
  }
}

export function appletsOn(state: SimState, groupId: string, slug: string): boolean {
  return featureState(state, 'applets', groupId, slug).state === 'on'
}

/** What the applet's host serves now, as Applet::serving decides on the answering node. */
export function servingOf(context: Context, applet: AppletEntry): AppletServing {
  const hosting = hostingOf(context.state, context.node.slug, context.origin).hosting !== null
  const feature = appletsOn(context.state, applet.groupId, context.node.slug)
  if (applet.lifecycle === 'taken_down') return 'gone'
  if (applet.lifecycle === 'paused') return 'paused'
  if (!hosting) return 'gone'
  if (applet.lifecycle === 'live' && applet.live !== null) return feature ? 'live' : 'feature_paused'
  if (!feature) return 'feature_paused'
  return applet.versions.some((entry) => entry.state === 'private') ? 'preview' : 'gone'
}

/** READ and WRITE on the group's data: every member, as the node's user role grants them. */
/** READ on the group's data: every member, a viewer too. */
export function canRead(person: Person, state: SimState, groupId: string): boolean {
  return Boolean(state.world.groups.find((group) => group.id === groupId)?.members.includes(person.id))
}

/** WRITE on the group's data, which the node's admin and user roles grant and a viewer lacks. */
export function canWrite(person: Person, state: SimState, groupId: string): boolean {
  const group = state.world.groups.find((entry) => entry.id === groupId)
  return Boolean(group?.members.includes(person.id) && !group.viewers.includes(person.id))
}

/** A group admin, or a realm admin through the realm's group administration path. */
export function isGroupAdmin(person: Person, state: SimState, groupId: string): boolean {
  return person.realmAdmin || Boolean(state.world.groups.find((group) => group.id === groupId)?.admins.includes(person.id))
}

export type Need = 'read' | 'write'

/** The applet as AppletAccessOperation answers: unknown to a non-reader, forbidden to a reader. */
export function accessible(context: Context, need: Need = 'read'): { person: Person; applet: AppletEntry } {
  const person = signedIn(context)
  const id = context.params.applet_id!
  const applet = appletArea(context.state).applets.find((entry) => entry.id === id)
  if (!applet || !canRead(person, context.state, applet.groupId)) refuse(404, 'applet not found')
  if (need === 'write' && !canWrite(person, context.state, applet.groupId)) refuse(403, 'permission denied')
  return { person, applet }
}

/** Work the host node does: elsewhere the call is counted as sent to the wrong node and refused. */
export function onHost(context: Context, applet: AppletEntry) {
  if (applet.hostNode === context.node.id) return
  const owner = context.state.world.nodes.find((node) => node.id === applet.hostNode)?.slug ?? applet.hostNode
  context.state.misdirected.push({ path: context.url.pathname, node: context.node.slug, owner })
  refuse(409, `the applet is hosted on node ${applet.hostNode}; send changes there`)
}

/** The host node's slug, for the feature state and settings that node holds. */
export function hostSlug(state: SimState, applet: AppletEntry): string {
  return state.world.nodes.find((node) => node.id === applet.hostNode)?.slug ?? 'n1'
}

/** A hex digest of the parts, the same on every run. */
export function digestOf(...parts: Array<string | number>): string {
  return Array.from({ length: 5 }, (_, index) => hashParts(index, ...parts).toString(16).padStart(8, '0')).join('')
}

export function appletBody(context: Context, applet: AppletEntry) {
  return {
    applet_id: applet.id,
    group_id: applet.groupId,
    name: applet.name,
    slug: applet.slug,
    host: applet.host,
    repository: applet.repository,
    host_node: applet.hostNode,
    lifecycle: applet.lifecycle,
    access: applet.access,
    serving: servingOf(context, applet),
    live_version: applet.live,
    versions: applet.versions.map((entry) => ({
      version: entry.version,
      commit: entry.commit,
      state: entry.state,
      created_by: entry.createdBy,
      created_at: isoTime(entry.createdAtMs),
      approved_by: entry.approvedBy,
    })),
    grants: applet.grants,
    embedding: applet.embedding,
    guests: applet.guests,
    domains: applet.domains.map(domainBody),
    pending: applet.pending
      ? { version: applet.pending.version, access: applet.pending.access, grants: applet.pending.grants, origins: applet.pending.origins, requested_by: applet.pending.requestedBy, requested_at: isoTime(applet.pending.requestedAtMs) }
      : null,
    account: applet.account,
    created_by: applet.createdBy,
    created_at: isoTime(applet.createdAtMs),
    revision: applet.revision,
    automation_ids: applet.automations,
  }
}

export function domainBody(domain: DomainEntry) {
  return { host: domain.host, state: domain.state, txt_value: `aruna-applet=${domain.nonce}`, checked_at: isoTime(domain.checkedAtMs) }
}

/** Grants with every field the node fills in. */
export function fullGrants(input: GrantsInput | undefined): AppletGrants {
  const limits: Partial<AppletGrants['limits']> = input?.limits ?? {}
  return {
    read: input?.read ?? [],
    references: input?.references ?? [],
    start: input?.start ?? null,
    submissions: input?.submissions ?? null,
    limits: {
      cpu_cores: limits.cpu_cores ?? null,
      ram_bytes: limits.ram_bytes ?? null,
      walltime_ms: limits.walltime_ms ?? null,
      upload_bytes: limits.upload_bytes ?? null,
      visitor_hourly: limits.visitor_hourly ?? null,
      visitor_daily: limits.visitor_daily ?? null,
      applet_daily: limits.applet_daily ?? null,
      active_runs: limits.active_runs ?? null,
    },
  }
}

export const isEmpty = (grants: AppletGrants) => !grants.read.length && !grants.references.length && !grants.start && !grants.submissions
