// Plugins of the realm and their installs in groups: /plugins (registry and publishing), /plugin-installs
// (installs and their changes) and the runs, work and event delivery of an install. Publishing needs a
// realm admin, everything about installs an admin of the install's group. Nothing here sends a write twice.
import { apiRequest, type ApiClientOptions } from './client'

// ── Registry ─────────────────────────────────────────────────────────────────

/** One published version; the registry sends no part of its manifest but the title. */
export interface PluginView {
  name: string
  version: string
  title: string | null
  /** `sha256:<hex>` of the artifact bytes; installs pin it. */
  digest: string
  size: number
  published_by: string
  published_at_ms: number
}

export interface PluginPage {
  plugins: PluginView[]
  next?: string | null
}

// ── Installs ─────────────────────────────────────────────────────────────────

/** `read`, or `write` when the plugin writes, and the granted resource patterns. */
export interface PermissionLine {
  permission: string
  required: boolean
  granted: string[]
}

export interface ConnectionLine {
  name: string
  url: string
  methods: string[]
  required: boolean
  granted: boolean
  /** Whole answers of this service may be stored in buckets. */
  stored: boolean
}

export interface SecretLine {
  slot: string
  /** `bearer`, `basic`, `header` or `hmac`. */
  kind: string
  /** `group:<name>`, `realm:<name>` or `node:<name>`. */
  secret: string
  /** The plugin code may read the value. */
  value: boolean
}

export interface TaskLine {
  name: string
  image: string
  cpu: number
  memory_bytes: number
  time_secs: number
  open_network: boolean
}

/** What an admin approves: the version, its rights and services, what starts it, secrets and tasks. */
export interface InstallSummary {
  id: string
  plugin: string
  title: string | null
  version: string
  digest: string
  group: string
  permissions: PermissionLine[]
  connections: ConnectionLine[]
  triggers: string[]
  secrets: SecretLine[]
  warnings: string[]
  tasks: TaskLine[]
}

export type InstallStatus = 'preparing' | 'active' | 'paused' | 'blocked' | 'removing'

export interface InstallView {
  id: string
  plugin: string
  version: string
  digest: string
  group: string
  account: string
  /** The node that runs this install's runs. */
  receiver: string
  status: InstallStatus | string
  /** Set while the node that runs the install cannot run it. */
  blocked_reason: string | null
  paused: boolean
  settings: Record<string, unknown> | null
  granted_by: string
  revision: number
  active_since_ms: number | null
  /** The preparation step that failed last. */
  failed: string | null
  webhook: string | null
  summary: InstallSummary
  /** Who asked for an update that waits for approval; newer nodes only. */
  requested_by?: string | null
  requested_at?: string | number | null
}

export interface InstallPage {
  installs: InstallView[]
  next?: string | null
}

/** Narrowed patterns under `read` and `write`; one left out gets all of the group. */
export type Grants = Record<string, string[]>

export interface InstallBody {
  group: string
  /** The published digest to pin; the newest version when absent. */
  version?: string
  settings?: Record<string, unknown>
  grants?: Grants
  /** The id a preview answered; the same request with it installs exactly what it showed. */
  id?: string
  /** The secret of each slot, as `group:<name>`; a slot left out uses the group secret of its name. */
  secrets?: Record<string, string>
}

export interface UpdateView {
  install: InstallView
  /** What the new version requires that nobody granted yet. */
  missing: string[]
}

// ── Runs, work and delivery ──────────────────────────────────────────────────

export interface RunLogLine {
  at_ms: number
  level: string
  message: string
}

export interface RunEvent {
  kind: string
  path: string
  resource: string
  revision: string
  source: string
  actor: string | null
}

export interface RunView {
  id: string
  install: string
  /** `queued`, `running`, `succeeded`, `failed`, `needs-attention` or `cancelled`. */
  state: string
  handler: string
  /** `manual`, `timer`, `event` or `webhook`. */
  trigger: string
  started_by: string | null
  input: string | null
  occurrence_ms: number | null
  event: RunEvent | null
  delivery_id: string | null
  revision: number
  attempts: number
  due_ms: number
  created_ms: number
  finished_ms: number | null
  message: string | null
  output: string | null
  /** Empty in listings. */
  log: RunLogLine[]
}

export interface RunPage {
  runs: RunView[]
  next?: string | null
}

export interface WorkView {
  id: string
  /** `copy`, `download`, `upload` or `recipe`. */
  kind: string
  source: string | null
  target: string | null
  state: string
  job: string | null
  run: string
  cancelled: boolean
  created_ms: number
  settled_ms: number | null
  /** The run whose failure holds back the follow-up run of this finished job. */
  waits_for: string | null
}

export interface WorkPage {
  work: WorkView[]
  next?: string | null
}

export interface GapView {
  kind: string
  reason: string
  count: number
  /** The count is a lower bound. */
  unknown: boolean
  earliest_ms: number
  latest_ms: number
}

export interface DeliveryView {
  waiting: number
  oldest_age_ms: number | null
  gaps: GapView[]
  note: string | null
}

/** A group secret as its admins see it: never its value. */
export interface GroupSecret {
  name: string
  kind: string
  incomplete?: boolean
}

interface SecretPage {
  secrets: GroupSecret[]
  next_cursor?: string | null
}

const json = (body: unknown) => JSON.stringify(body)
const installPath = (id: string) => `/plugin-installs/${encodeURIComponent(id)}`

/** Every page of a cursor list, read in order; a failed page fails the whole read. */
async function allPages<T, P>(read: (cursor?: string) => Promise<P>, items: (page: P) => T[], next: (page: P) => string | null | undefined): Promise<T[]> {
  const out: T[] = []
  let cursor: string | undefined
  do {
    const page = await read(cursor)
    out.push(...items(page))
    cursor = next(page) ?? undefined
  } while (cursor)
  return out
}

// ── Requests ─────────────────────────────────────────────────────────────────

export function listPlugins(client: ApiClientOptions, name?: string): Promise<PluginView[]> {
  return allPages((cursor) => apiRequest<PluginPage>('/plugins', { query: { name, cursor, limit: 1000 } }, client), (page) => page.plugins, (page) => page.next)
}

/** Sends the artifact bytes once; the same bytes again answer the existing entry. */
export function publishPlugin(bytes: ArrayBuffer, client: ApiClientOptions): Promise<PluginView> {
  return apiRequest<PluginView>('/plugins', { method: 'POST', body: bytes, headers: { 'Content-Type': 'application/wasm' } }, client)
}

/** Checks an install and answers what it may do; writes nothing. */
export function previewInstall(name: string, body: InstallBody, client: ApiClientOptions): Promise<InstallSummary> {
  return apiRequest<InstallSummary>(`/plugins/${encodeURIComponent(name)}/installs`, { method: 'POST', query: { preview: true }, body: json(body) }, client)
}

export function installPlugin(name: string, body: InstallBody, client: ApiClientOptions): Promise<InstallView> {
  return apiRequest<InstallView>(`/plugins/${encodeURIComponent(name)}/installs`, { method: 'POST', body: json(body) }, client)
}

export function listInstalls(groupId: string, client: ApiClientOptions): Promise<InstallView[]> {
  return allPages((cursor) => apiRequest<InstallPage>('/plugin-installs', { query: { group: groupId, cursor, limit: 1000 } }, client), (page) => page.installs, (page) => page.next)
}

export function getInstall(id: string, client: ApiClientOptions): Promise<InstallView> {
  return apiRequest<InstallView>(installPath(id), {}, client)
}

export function removeInstall(id: string, client: ApiClientOptions): Promise<void> {
  return apiRequest<void>(installPath(id), { method: 'DELETE' }, client)
}

/** With `expected`, the node answers 409 when the install has another revision by now. */
export function putGrants(id: string, grants: Grants, client: ApiClientOptions, expected?: number): Promise<InstallView> {
  return apiRequest<InstallView>(`${installPath(id)}/grants`, { method: 'PUT', body: json({ grants, ...revisionOf(expected) }) }, client)
}

/** Moves to a published digest; the same digest with settings saves new settings. */
export function putVersion(id: string, digest: string, settings: Record<string, unknown> | null, client: ApiClientOptions, expected?: number): Promise<UpdateView> {
  return apiRequest<UpdateView>(`${installPath(id)}/version`, { method: 'PUT', body: json({ version: digest, ...(settings ? { settings } : {}), ...revisionOf(expected) }) }, client)
}

const revisionOf = (expected?: number) => (expected === undefined ? {} : { expected_revision: expected })

export function pauseInstall(id: string, client: ApiClientOptions): Promise<InstallView> {
  return apiRequest<InstallView>(`${installPath(id)}/pause`, { method: 'POST' }, client)
}

export function resumeInstall(id: string, client: ApiClientOptions): Promise<InstallView> {
  return apiRequest<InstallView>(`${installPath(id)}/resume`, { method: 'POST' }, client)
}

export function startRun(id: string, input: Record<string, unknown>, client: ApiClientOptions): Promise<RunView> {
  return apiRequest<RunView>(`${installPath(id)}/runs`, { method: 'POST', body: json({ input }) }, client)
}

export function listRuns(id: string, client: ApiClientOptions): Promise<RunView[]> {
  return allPages((cursor) => apiRequest<RunPage>(`${installPath(id)}/runs`, { query: { cursor, limit: 1000 } }, client), (page) => page.runs, (page) => page.next)
}

export function readRun(id: string, run: string, client: ApiClientOptions): Promise<RunView> {
  return apiRequest<RunView>(`${installPath(id)}/runs/${encodeURIComponent(run)}`, {}, client)
}

export function resolveRun(id: string, run: string, done: boolean, client: ApiClientOptions): Promise<RunView> {
  return apiRequest<RunView>(`${installPath(id)}/runs/${encodeURIComponent(run)}/resolve`, { method: 'POST', body: json({ done }) }, client)
}

export function retryRun(id: string, run: string, client: ApiClientOptions): Promise<RunView> {
  return apiRequest<RunView>(`${installPath(id)}/runs/${encodeURIComponent(run)}/retry`, { method: 'POST' }, client)
}

export function listWork(id: string, client: ApiClientOptions): Promise<WorkView[]> {
  return allPages((cursor) => apiRequest<WorkPage>(`${installPath(id)}/work`, { query: { cursor, limit: 1000 } }, client), (page) => page.work, (page) => page.next)
}

/** Skips the follow-up run of a finished job whose run did not succeed. */
export function dropJob(id: string, job: string, client: ApiClientOptions): Promise<WorkView> {
  return apiRequest<WorkView>(`${installPath(id)}/jobs/${encodeURIComponent(job)}/drop`, { method: 'POST' }, client)
}

export function getDelivery(id: string, client: ApiClientOptions): Promise<DeliveryView> {
  return apiRequest<DeliveryView>(`${installPath(id)}/delivery`, {}, client)
}

/** The group's secrets by name and kind, for the secret slots of an install. */
export function listGroupSecrets(groupId: string, client: ApiClientOptions): Promise<GroupSecret[]> {
  return allPages((cursor) => apiRequest<SecretPage>(`/data/groups/${encodeURIComponent(groupId)}/secrets`, { query: { cursor } }, client), (page) => page.secrets, (page) => page.next_cursor)
}
