// Applets: small hosted pages of a group, under /applets and /system/applets. Every call names its
// client: reads answer on any node that holds the group's applet records, every change goes to the
// applet's `host_node`. The node takes no idempotency key here, so nothing is sent twice.
import { ApiError, apiRequest, type ApiClientOptions } from './client'
import { retrySeconds } from './automations'
import type { CursorPage } from './workflows'

// ── Record ───────────────────────────────────────────────────────────────────

export type AppletLifecycle = 'private' | 'waiting_for_approval' | 'live' | 'paused' | 'taken_down'
/** Who may open it once live; `group_members` is the node's only kind between private and public. */
export type AppletAccess = 'private' | 'group_members' | 'public'
/** What the applet's host serves now; a live applet whose feature is off shows `feature_paused`. */
export type AppletServing = 'live' | 'preview' | 'feature_paused' | 'paused' | 'gone'
export type VersionState = 'private' | 'approved' | 'taken_down'
export type DomainState = 'pending' | 'active' | 'suspended'

export type AppletStart =
  | { kind: 'tool'; tool_id: string; version: string }
  | { kind: 'workflow'; workflow_id: string; version: number }

/** A folder of the group: each visitor writes below its own folder there. */
export interface AppletFolder {
  bucket: string
  prefix: string
}

/** Null means no cap. A visitor cap counts uploads, form submissions and run starts together. */
export interface AppletLimits {
  cpu_cores: number | null
  ram_bytes: number | null
  walltime_ms: number | null
  upload_bytes: number | null
  visitor_hourly: number | null
  visitor_daily: number | null
  applet_daily: number | null
  active_runs: number | null
}

/** What an approver granted; only an approval changes it. */
export interface AppletGrants {
  /** Permission path patterns inside the group that the applet reads. */
  read: string[]
  references: string[]
  start: AppletStart | null
  submissions: AppletFolder | null
  limits: AppletLimits
}

/** Grants as a request carries them: the node fills what is left out. */
export type GrantsInput = Partial<Omit<AppletGrants, 'limits'>> & { limits?: Partial<AppletLimits> }

/** Submissions without an account, with their fixed caps; set by a group admin. */
export interface GuestPolicy {
  in_frames: boolean
  cpu_cores: number
  ram_bytes: number
  walltime_ms: number
  file_bytes: number
  hourly: number
  daily: number
  expiry_days: number
}

export interface AppletVersion {
  version: number
  commit: string | null
  state: VersionState
  created_by: string
  created_at: string
  approved_by: string | null
}

export interface CustomDomain {
  host: string
  state: DomainState
  /** The TXT record `_aruna-verify.<host>` must hold this value. */
  txt_value: string
  checked_at: string
}

/** A version that waits for approval, with the access, grants and origins it goes live with. */
export interface PendingApproval {
  version: number
  access: AppletAccess
  grants: AppletGrants
  origins: string[]
  requested_by: string
  requested_at: string
}

export interface AppletEmbedding {
  enabled: boolean
  /** Exact `https://` origins that may frame the applet. */
  origins: string[]
}

export interface Applet {
  applet_id: string
  group_id: string
  name: string
  slug: string
  host: string
  /** The metadata document whose Git repository holds the source, when it has one. */
  repository: string | null
  host_node: string
  lifecycle: AppletLifecycle
  access: AppletAccess
  serving: AppletServing
  live_version: number | null
  versions: AppletVersion[]
  grants: AppletGrants
  embedding: AppletEmbedding
  guests: GuestPolicy | null
  /** From when on files of guests are deleted, also after guests were turned off; only the host node knows it. */
  guest_deletion_at?: string | null
  domains: CustomDomain[]
  pending: PendingApproval | null
  account: string | null
  /** A person switched the account of this paused applet off; absent otherwise and on older nodes. */
  account_off?: boolean
  created_by: string
  created_at: string
  /** Raised by every change; send it back as `expected_revision`. */
  revision: number
  /** Automations of the group that submissions to this applet start. */
  automation_ids: string[]
}

export interface AppletListQuery {
  group_id: string
  cursor?: string
  /** 50 when absent; the node answers at most 500 a page. */
  limit?: number
}

export interface CreateAppletRequest {
  group_id: string
  name: string
  /** One DNS label: the applet's host is `<slug>.<applet domain>`. */
  slug: string
  repository?: string | null
}

export interface ApprovalRequest {
  version: number
  access: AppletAccess
  grants?: GrantsInput
  origins?: string[]
}

/** A step of the lifecycle that takes only the revision. */
export type AppletAction = 'reject' | 'pause' | 'resume'

// ── Review ───────────────────────────────────────────────────────────────────

export interface DiffPackage {
  name: string
  version: string
  /** The version the builder's catalog pins, when the package is in it. */
  catalogue_version: string | null
  license: string | null
}

export interface VersionDiff {
  version: number
  /** The version compared against: the live one, else the newest earlier approved one. */
  base: number | null
  live: number | null
  /** Whether access, grants and origins come from a request that waits for this version. */
  pending: boolean
  commit_before: string | null
  commit_after: string | null
  access_before: AppletAccess
  access_after: AppletAccess
  files: { added: string[]; removed: string[]; changed: string[] }
  packages: { added: DiffPackage[]; removed: DiffPackage[]; changed: DiffPackage[] }
  grants_before: AppletGrants
  grants_after: AppletGrants
  origins_added: string[]
  domains: string[]
  /** Custom domains that share a registered domain with the portal, API, S3 or sign-in hosts. */
  shared_domains: string[]
  /** Work it starts may run on a backend without a kernel sandbox. */
  unsandboxed: boolean
}

// ── Source, versions and drafts ──────────────────────────────────────────────

export interface SourceQuery {
  /** A branch, tag or commit; `main` when absent. */
  revision?: string
  root?: string
  /** Each file's content as base64. */
  contents?: boolean
}

export interface SourceTree {
  commit: string
  files: Array<{ path: string; content: string | null }>
}

export interface CommitRequest {
  /** The main commit the change starts from; a moved main is refused. */
  base: string
  message: string
  /** Paths and their new contents as base64; null removes the path. */
  files: Record<string, string | null>
}

export interface ReleaseRequest {
  revision?: string
  /** The folder whose files the version serves; the repository root when absent. */
  root?: string
}

export interface ReleasedVersion {
  version: number
  commit: string | null
  state: VersionState
}

export type DraftState = 'building' | 'ready' | 'failed'

export interface AppletDraft {
  build_id: string
  /** The builder job; its logs and state are read through the job routes. */
  job_id: string
  state: DraftState
  commit: string
  started_by: string
  started_at: string
  /** When the draft and its files go away unless kept. */
  expires_at: string
  /** Why the build failed. */
  reason: string | null
}

export interface AppletDrafts {
  /** Drafts the applet may keep at once, running builds included. */
  max: number
  remaining: number
  ttl_hours: number
  drafts: AppletDraft[]
}

// ── Node settings and sign-in ────────────────────────────────────────────────

export interface CataloguePackage {
  name: string
  version: string
  role: string
  license: string
  license_source: string | null
}

export interface AppletSettings {
  /** Present when this node hosts applets. */
  hosting: {
    applet_domain: string
    custom_domains: boolean
    guests: boolean
    embedding: boolean
    max_origins: number
    portal_origin: string | null
  } | null
  /** Present when this node builds applets. */
  building: {
    backend: string
    image: string
    mirror: boolean
    max_drafts: number
    draft_ttl_hours: number
    catalogue: CataloguePackage[]
  } | null
  /** Whether applets are on for the asked group; null without one. */
  feature_on: boolean | null
}

/** What the sign-in page shows before a visitor confirms. */
export interface SigninInfo {
  name: string
  slug: string
  host: string
  host_node: string
  group_id: string
  group_name: string
  access: AppletAccess
  published_by: string | null
  grants: AppletGrants
  session_ttl_s: number
}

export interface SigninCode {
  code: string
  expires_in: number
}

// ── Refusals ─────────────────────────────────────────────────────────────────

/** Why the node refused an applet call, in the kinds a screen tells apart. */
export type AppletRefusalKind =
  | 'not_found'
  | 'forbidden'
  | 'feature_off'
  /** The record changed since it was read. */
  | 'stale'
  /** The source's main branch moved since it was read. */
  | 'source_moved'
  /** Another node hosts the applet; `node` names it. */
  | 'elsewhere'
  | 'taken_down'
  /** The applet's address or a custom domain is in use already. */
  | 'taken'
  /** The applet keeps as many drafts as the node allows. */
  | 'no_room'
  /** A build still runs. */
  | 'busy'
  /** This node does not allow embedding, guest submissions or custom domains. */
  | 'node_refuses'
  /** A linked automation does not take input from outside the group. */
  | 'outside_input'
  /** The visitor sign-in found the applet gone or paused. */
  | 'gone'
  | 'paused'
  | 'limited'
  | 'conflict'
  | 'invalid'
  | 'unavailable'
  | 'failed'

export interface AppletRefusal {
  kind: AppletRefusalKind
  status: number
  /** The node's own text; a screen shows plain words for `kind` instead. */
  detail: string
  /** With `feature_off`: the feature and the layer that turned it off, when the node said. */
  feature: string | null
  scope: string | null
  /** With `elsewhere`: the node that hosts the applet. */
  node: string | null
  /** With `limited`: seconds the node asked to wait, when it said. */
  retryAfter: number | null
}

// The node's own conflict texts (record.rs, change.rs, create.rs, builds.rs, lifecycle.rs, applet_link.rs).
const CONFLICTS: ReadonlyArray<[RegExp, AppletRefusalKind]> = [
  [/^the applet changed meanwhile/, 'stale'],
  [/^the applet is hosted on node /, 'elsewhere'],
  [/^the applet is taken down/, 'taken_down'],
  [/^the host .* is taken$|is already added$/, 'taken'],
  [/^the applet keeps at most \d+ drafts/, 'no_room'],
  [/^the build still runs/, 'busy'],
  [/^this node does not (allow|serve) /, 'node_refuses'],
  [/is not approved for outside input/, 'outside_input'],
]

/** The refusal of a failed applet call, or null for an error that is no answer of the node. */
export function appletRefusal(error: unknown): AppletRefusal | null {
  if (!(error instanceof ApiError)) return null
  const body = error.details ?? {}
  const text = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : null)
  const detail = text('message') ?? text('error') ?? error.message
  const refusal = (kind: AppletRefusalKind): AppletRefusal => ({ kind, status: error.status, detail, feature: null, scope: null, node: null, retryAfter: null })
  const code = text('code') ?? error.code ?? ''
  if (error.status === 404) return refusal('not_found')
  // A feature refusal names the feature; the sign-in page's own refusal carries only the code.
  if (error.status === 403 && (text('error') === 'feature_disabled' || code === 'feature_disabled')) return { ...refusal('feature_off'), feature: text('feature') ?? 'applets', scope: text('scope') }
  if (error.status === 403) return refusal('forbidden')
  if (error.status === 410) return refusal('gone')
  if (error.status === 412) return refusal('source_moved')
  if (error.status === 429) return { ...refusal('limited'), retryAfter: retrySeconds(error.headers?.get('Retry-After') ?? null) }
  if (error.status === 409) {
    const kind = CONFLICTS.find(([pattern]) => pattern.test(detail))?.[1] ?? 'conflict'
    const node = kind === 'elsewhere' ? (/hosted on node (\S+?);/.exec(detail)?.[1] ?? null) : null
    return { ...refusal(kind), node }
  }
  if (error.status === 400) return refusal('invalid')
  if (error.status === 503) return refusal(code === 'applet_paused' ? 'paused' : 'unavailable')
  return refusal('failed')
}

// ── Requests ─────────────────────────────────────────────────────────────────

const appletPath = (id: string, rest = '') => `/applets/${encodeURIComponent(id)}${rest}`
const send = (method: string, body: unknown = {}) => ({ method, body: JSON.stringify(body) })
const revision = (expected: number | null) => (expected === null ? {} : { expected_revision: expected })

/** Whether this node hosts and builds applets; with a group, whether applets are on for it. */
export function getAppletSettings(groupId: string | null, client: ApiClientOptions, signal?: AbortSignal): Promise<AppletSettings> {
  return apiRequest<AppletSettings>('/system/applets', { query: { group_id: groupId }, signal }, client)
}

/** One page of a group's applets, paged by applet id; the node counts no total. */
export async function listApplets(query: AppletListQuery, client: ApiClientOptions, signal?: AbortSignal): Promise<CursorPage<Applet>> {
  const answer = await apiRequest<Partial<CursorPage<Applet>>>('/applets', { query: { ...query }, signal }, client)
  return { items: answer?.items ?? [], next_cursor: answer?.next_cursor ?? null, total: null }
}

/** A new private applet, hosted on the node the client names. */
export function createApplet(body: CreateAppletRequest, client: ApiClientOptions): Promise<Applet> {
  return apiRequest<Applet>('/applets', send('POST', body), client)
}

export function getApplet(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<Applet> {
  return apiRequest<Applet>(appletPath(id), { signal }, client)
}

/** Asks for approval of a version; a new request replaces the one that waits. */
export function requestApproval(id: string, body: ApprovalRequest, expectedRevision: number | null, client: ApiClientOptions): Promise<Applet> {
  return apiRequest<Applet>(appletPath(id, '/request-approval'), send('POST', { ...body, ...revision(expectedRevision) }), client)
}

/** Puts the waiting version live; grants need a group admin. A paused applet stays paused. */
export function approveVersion(id: string, version: number, expectedRevision: number | null, client: ApiClientOptions): Promise<Applet> {
  return apiRequest<Applet>(appletPath(id, '/approve'), send('POST', { version, ...revision(expectedRevision) }), client)
}

/** Rejects what waits, or pauses or resumes a live applet. A reject takes no note. */
export function changeApplet(id: string, action: AppletAction, expectedRevision: number | null, client: ApiClientOptions): Promise<Applet> {
  return apiRequest<Applet>(appletPath(id, `/${action}`), send('POST', revision(expectedRevision)), client)
}

/** Serves an earlier approved version that was not taken down. */
export function rollbackVersion(id: string, version: number, expectedRevision: number | null, client: ApiClientOptions): Promise<Applet> {
  return apiRequest<Applet>(appletPath(id, '/rollback'), send('POST', { version, ...revision(expectedRevision) }), client)
}

/** Takes one version down, or the whole applet for good when `version` is null. */
export function takeDown(id: string, version: number | null, expectedRevision: number | null, client: ApiClientOptions): Promise<Applet> {
  return apiRequest<Applet>(appletPath(id, '/takedown'), send('POST', { ...(version === null ? {} : { version }), ...revision(expectedRevision) }), client)
}

/** Switches embedding and keeps only approved origins; a new origin needs a request for approval. */
export function setEmbedding(id: string, embedding: AppletEmbedding, expectedRevision: number | null, client: ApiClientOptions): Promise<Applet> {
  return apiRequest<Applet>(appletPath(id, '/embedding'), send('PUT', { ...embedding, ...revision(expectedRevision) }), client)
}

/** Guest submissions on with their caps, or off with null; a group admin sets them. */
export function setGuests(id: string, guests: GuestPolicy | null, expectedRevision: number | null, client: ApiClientOptions): Promise<Applet> {
  return apiRequest<Applet>(appletPath(id, '/guests'), send('PUT', { guests, ...revision(expectedRevision) }), client)
}

/** The automations of the group that submissions start; an empty list unlinks them all. */
export function linkAutomations(id: string, automationIds: string[], expectedRevision: number | null, client: ApiClientOptions): Promise<Applet> {
  return apiRequest<Applet>(appletPath(id, '/automations'), send('PUT', { automation_ids: automationIds, ...revision(expectedRevision) }), client)
}

/** What approving a version changes against the version that serves now. */
export function getVersionDiff(id: string, version: number, client: ApiClientOptions, signal?: AbortSignal): Promise<VersionDiff> {
  return apiRequest<VersionDiff>(appletPath(id, `/versions/${version}/diff`), { signal }, client)
}

export function getSource(id: string, query: SourceQuery, client: ApiClientOptions, signal?: AbortSignal): Promise<SourceTree> {
  return apiRequest<SourceTree>(appletPath(id, '/source'), { query: { ...query }, signal, repeatBusy: false }, client)
}

/** One commit on main by the node; answers the new head, or the base when nothing changed. */
export async function commitSource(id: string, body: CommitRequest, client: ApiClientOptions): Promise<string> {
  return (await apiRequest<{ commit: string }>(appletPath(id, '/source/commits'), send('POST', body), client)).commit
}

/** The static files of one revision folder as a new private version; no build runs. */
export function releaseVersion(id: string, body: ReleaseRequest, client: ApiClientOptions): Promise<ReleasedVersion> {
  return apiRequest<ReleasedVersion>(appletPath(id, '/versions'), send('POST', body), client)
}

/** Starts the builder on one revision folder; the build counts as a draft at once. */
export function startBuild(id: string, body: ReleaseRequest, client: ApiClientOptions): Promise<AppletDraft> {
  return apiRequest<AppletDraft>(appletPath(id, '/builds'), send('POST', body), client)
}

export function listDrafts(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<AppletDrafts> {
  return apiRequest<AppletDrafts>(appletPath(id, '/drafts'), { signal }, client)
}

/** Takes in a finished build: `ready`, or `failed` with its reason. A running build is refused. */
export function captureDraft(id: string, buildId: string, client: ApiClientOptions): Promise<AppletDraft> {
  return apiRequest<AppletDraft>(appletPath(id, '/drafts'), send('POST', { build_id: buildId }), client)
}

/** Drops a draft; a 404 means it is gone already. A running build is not cancelled. */
export async function deleteDraft(id: string, buildId: string, client: ApiClientOptions): Promise<void> {
  try {
    await apiRequest<void>(appletPath(id, `/drafts/${encodeURIComponent(buildId)}`), { method: 'DELETE' }, client)
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error
  }
}

/** Turns a ready draft into the next private version without building again. */
export function keepDraft(id: string, buildId: string, client: ApiClientOptions): Promise<ReleasedVersion> {
  return apiRequest<ReleasedVersion>(appletPath(id, `/drafts/${encodeURIComponent(buildId)}/keep`), { method: 'POST' }, client)
}

export async function listDomains(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<CustomDomain[]> {
  return (await apiRequest<CustomDomain[] | null>(appletPath(id, '/domains'), { signal }, client)) ?? []
}

/** A custom domain that waits for its DNS check. */
export function addDomain(id: string, host: string, client: ApiClientOptions): Promise<CustomDomain> {
  return apiRequest<CustomDomain>(appletPath(id, '/domains'), send('POST', { host }), client)
}

/** Removes a custom domain; a 404 means it is gone already. */
export async function removeDomain(id: string, host: string, client: ApiClientOptions): Promise<void> {
  try {
    await apiRequest<void>(appletPath(id, `/domains/${encodeURIComponent(host)}`), { method: 'DELETE' }, client)
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error
  }
}

/** Checks a custom domain in DNS now and answers it after the check. */
export function verifyDomain(id: string, host: string, client: ApiClientOptions): Promise<CustomDomain> {
  return apiRequest<CustomDomain>(appletPath(id, `/domains/${encodeURIComponent(host)}/verify`), { method: 'POST' }, client)
}

/** The facts the sign-in page shows before a visitor confirms; only the host node answers. */
export function getSigninInfo(id: string, host: string, client: ApiClientOptions, signal?: AbortSignal): Promise<SigninInfo> {
  return apiRequest<SigninInfo>(appletPath(id, '/signin-info'), { query: { host }, signal }, client)
}

/** A one-use code the applet's host trades for a session; `preview` for the creator or an approver. */
export function signinCode(id: string, host: string, preview: boolean, client: ApiClientOptions): Promise<SigninCode> {
  return apiRequest<SigninCode>(appletPath(id, '/signin-code'), send('POST', { host, preview }), client)
}
