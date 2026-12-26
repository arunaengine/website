// Workflows that start by themselves (the node's automations) and their runs, under
// /compute/automations and /compute/automation-runs. Every call names its client, so a caller
// sends it to the node that hosts the automation (`host_node`). Nothing here sends a write twice.
import { ApiError, apiRequest, type ApiClientOptions } from './client'
import type { CursorPage, WorkflowCreated, WorkflowGraph, WorkflowLanguage, WorkflowSource, WorkflowSummary, WorkflowVisibility } from './workflows'

// ── Spec ─────────────────────────────────────────────────────────────────────

export type AutomationLifecycle = 'draft' | 'waiting_for_approval' | 'active' | 'paused' | 'removed'
export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

export type AutomationTrigger =
  | { kind: 'manual'; form_json?: string }
  | { kind: 'data_uploaded'; bucket: string; prefix?: string; pattern?: string }
  | { kind: 'run_finished'; workflow_id: string; status?: 'succeeded' | 'failed'; applet_id?: string }
  /** Without `applet_id` it matches every applet of the group that lists this automation. */
  | { kind: 'applet_submission'; applet_id?: string }
  /** `at` is HH:MM; `days` only with `every: 'week'`, `hours` (1 to 24) only with `every: 'hours'`. */
  | { kind: 'schedule'; every: 'day' | 'week' | 'hours'; at: string; days?: Weekday[]; hours?: number; zone: string }

export type TriggerKind = AutomationTrigger['kind']

export type AutomationCondition =
  | { kind: 'time_of_day'; from: string; to: string; zone: string }
  | { kind: 'weekdays'; days: Weekday[]; zone: string }
  | { kind: 'file'; pattern?: string; min_bytes?: number; max_bytes?: number }

export type ConditionKind = AutomationCondition['kind']

export interface AutomationConditions {
  /** `all`: every condition holds; `any`: at least one that applies holds. */
  mode: 'all' | 'any'
  items: AutomationCondition[]
}

/** The limits the node enforces, after its defaults filled the ones left empty. */
export interface EffectiveLimits {
  max_active_firings: number
  max_concurrent_workflows: number
  per_hour: number
  per_day: number
  bytes_per_day: number
  max_chain_depth: number
}

/** Null keeps the node's default (CPU, memory and time have none: null means no limit). */
export interface AutomationLimits {
  max_active_firings?: number | null
  max_concurrent_workflows?: number | null
  per_hour?: number | null
  per_day?: number | null
  bytes_per_day?: number | null
  cpu_cores?: number | null
  ram_bytes?: number | null
  walltime_ms?: number | null
  max_chain_depth?: number | null
  /** Read-only: the node adds it to every answer and ignores it on a write. */
  readonly effective?: EffectiveLimits
}

export type LimitKey = Exclude<keyof AutomationLimits, 'effective'>

export interface WorkflowPin {
  workflow_id: string
  version: number
}

export type Audience = 'group_admins' | 'group_members'

export interface AutomationScope {
  read: string[]
  write: string[]
  metadata: string[]
  workflows: WorkflowPin[]
  audiences: Audience[]
  secrets: string[]
  allow_downgrade: boolean
  /** Must be approved before public or guest applets can start it. */
  allow_outside_input: boolean
  limits: AutomationLimits
}

export interface SecretBinding {
  scope: 'user' | 'group' | 'realm' | 'node'
  name: string
  field?: string
}

export type StageKind =
  | {
    kind: 'run'
    workflow_id: string
    version: number
    values_json?: string
    inputs_json?: string
    output_bucket?: string
    output_prefix?: string
    placement_site?: string
    secrets?: Record<string, SecretBinding>
    provenance_crate?: boolean
  }
  | { kind: 'copy'; from_stage: string; file?: string; dest_bucket: string; dest_template: string; allow_downgrade?: boolean }
  | { kind: 'dataset'; from_stage: string; metadata_path: string; name_template: string; description?: string; license?: string; public?: boolean }
  | { kind: 'notify'; audience: Audience; message: string }
  | { kind: 'approval'; message: string; timeout_ms?: number }

export type StageWhen = 'passed' | 'failed' | 'always'

/** A step. Without `needs` it runs after the step before it; the node answers `when` always. */
export type AutomationStage = { name: string; needs?: string[]; when?: StageWhen } & StageKind

export interface AutomationSpec {
  triggers: AutomationTrigger[]
  conditions: AutomationConditions
  stages: AutomationStage[]
  scope: AutomationScope
}

/** A spec as a request carries it: the node fills what is left out. */
export type SpecInput = Partial<Omit<AutomationSpec, 'scope'>> & { scope?: Partial<AutomationScope> }

export interface AutomationPending {
  spec: AutomationSpec
  requested_by: string
  requested_at: string
}

export interface Automation {
  automation_id: string
  group_id: string
  name: string
  description: string
  host_node: string
  lifecycle: AutomationLifecycle
  /** `owner`, `approver`, `chain_depth`, `missing_grant` or `error: <text>`. */
  pause_reason: string | null
  spec: AutomationSpec
  /** A change that waits for approval; the approved `spec` keeps running meanwhile. */
  pending: AutomationPending | null
  account: string | null
  approved_by: string | null
  approved_at: string | null
  created_by: string
  created_at: string
  updated_at: string
  /** Grows with every change, also approval, pause and resume. */
  revision: number
  workflow_id: string | null
}

export interface AutomationListQuery {
  group_id: string
  lifecycle?: AutomationLifecycle
  /** Matches the linked workflow or any run step of it. */
  workflow_id?: string
  cursor?: string
  limit?: number
}

export interface CreateAutomationRequest {
  group_id: string
  name: string
  description?: string
  spec: SpecInput
  workflow_id?: string | null
}

export interface UpdateAutomationRequest {
  expected_revision: number
  name?: string
  description?: string
  spec?: SpecInput
  /** Left out keeps the link; null removes it. */
  workflow_id?: string | null
}

export type LifecycleAction = 'request-approval' | 'approve' | 'reject' | 'pause' | 'resume'

export interface LinkedApplet {
  applet_id: string
  name: string
  slug: string
  outside_input: boolean
}

/** What approval grants, against the approved spec (against nothing before the first approval). */
export interface AutomationDiff {
  pending: boolean
  revision: number
  triggers_added: AutomationTrigger[]
  triggers_removed: AutomationTrigger[]
  conditions_added: AutomationCondition[]
  conditions_removed: AutomationCondition[]
  conditions_mode_before: 'all' | 'any' | null
  conditions_mode_after: 'all' | 'any'
  read_added: string[]
  read_removed: string[]
  write_added: string[]
  write_removed: string[]
  metadata_added: string[]
  metadata_removed: string[]
  workflows_added: WorkflowPin[]
  workflows_removed: WorkflowPin[]
  audiences_added: Audience[]
  audiences_removed: Audience[]
  secrets_added: string[]
  secrets_removed: string[]
  allow_downgrade_before: boolean
  allow_downgrade_after: boolean
  outside_input_before: boolean
  outside_input_after: boolean
  stages_added: string[]
  stages_removed: string[]
  stages_changed: string[]
  limits_before: AutomationLimits | null
  limits_after: AutomationLimits
  outside_input: boolean
  unsandboxed: boolean
  loop_warnings: string[]
  applet_warnings: string[]
  linked_applets: LinkedApplet[]
}

export interface CopyPreview {
  stage: string
  dest_bucket: string
  sample_key: string
  within_scope: boolean
}

export interface AutomationCheck {
  ok: boolean
  diagnostics: string[]
  outside_input: boolean
  unsandboxed: boolean
  copy_previews: CopyPreview[]
  workflows_checked: number
}

export interface SaveBundleRequest {
  group_id: string
  workflow: {
    workflow_id?: string
    name?: string
    description?: string | null
    language?: WorkflowLanguage
    visibility?: WorkflowVisibility
    message?: string
    /** A new version from this source; a new workflow needs one. */
    source?: WorkflowSource
  }
  automation: {
    automation_id?: string
    expected_revision?: number
    name?: string
    description?: string
    spec: SpecInput
    /** Pins run steps of the saved workflow to the new version; the node's default is true. */
    pin_version?: boolean
  }
}

export interface SaveBundleResponse {
  workflow: WorkflowSummary & { automation_id?: string | null }
  version: WorkflowCreated | null
  automation: Automation
  /** Whether the automation's own account already matches the saved revision. */
  identity_synced: boolean
}

// ── Runs ─────────────────────────────────────────────────────────────────────

export type RunState = 'running' | 'waiting_for_approval' | 'needs_attention' | 'cancelling' | 'succeeded' | 'failed' | 'cancelled' | 'skipped'
export type StageState = 'pending' | 'ready' | RunState

export type TriggerEvent =
  | { kind: 'manual'; actor: string; values: Record<string, unknown> }
  /** `size_bytes` is null when the uploaded version could not be read. */
  | { kind: 'data_uploaded'; bucket: string; key: string; version_id: string; path: string; size_bytes: number | null }
  | { kind: 'run_finished'; workflow_id: string; run_id: string; status: string; outputs_count: number; applet_id?: string; outside_input: boolean; depth: number }
  | { kind: 'applet_submission'; applet_id: string; version_id: string; pseudonym: string; guest: boolean; outside_input: boolean; bucket: string; key: string; files_count: number }
  | { kind: 'schedule'; at: string }

export interface CopiedFile {
  source_key: string
  source_version: string
  dest_bucket: string
  dest_key: string
  dest_version: string
  bytes: number
}

export interface StageReceipt {
  workflow_run_id: string | null
  outputs_count: number
  copied: CopiedFile[]
  dataset_id: string | null
  notified: number | null
  approved_by: string | null
  rejected_by: string | null
  expires_at: string | null
  preview: string | null
}

export interface StageRun {
  name: string
  state: StageState
  attempt: number
  started_at: string | null
  finished_at: string | null
  error: string | null
  receipt: StageReceipt
}

export interface StageResolution {
  stage: string
  done: boolean
  actor: string
  note: string | null
  at: string
}

/** `starts` and `one_at_a_time` are limits the node checked. */
export type CheckKind = ConditionKind | 'starts' | 'one_at_a_time'

export interface ConditionCheck {
  kind: CheckKind
  text: string
  held: boolean
  why: string
}

/** One start of an automation (the node's firing). */
export interface AutomationRun {
  firing_id: string
  automation_id: string
  group_id: string
  revision: number
  attempt: number
  state: RunState
  trigger_kind: TriggerKind
  trigger_event: TriggerEvent
  stages: StageRun[]
  resolutions: StageResolution[]
  created_at: string
  updated_at: string
  finished_at: string | null
  error: string | null
  /** Why a start was skipped. */
  reason: string | null
  conditions_checked: ConditionCheck[]
}

export interface AutomationRunQuery {
  group_id?: string
  automation_id?: string
  state?: RunState
  cursor?: string
  limit?: number
}

/** A matched event the node held while the automation was paused, waiting or at a limit. */
export interface KeptEvent {
  event_id: string
  kind: TriggerKind
  resource: string
  revision: string
  reason: string
  kept_at: string
  actor: string | null
  event: TriggerEvent
}

/** A start by hand: started, or skipped because a condition did not hold (409 on the wire). */
export type StartOutcome =
  | { outcome: 'started'; run: AutomationRun }
  | { outcome: 'skipped'; run: AutomationRun; message: string }

// ── Refusals ─────────────────────────────────────────────────────────────────

/** Why the node refused a call; `stale` means the record changed since it was read. */
export type RefusalKind =
  | 'not_found'
  | 'forbidden'
  | 'feature_off'
  | 'limited'
  | 'stale'
  | 'not_active'
  | 'busy'
  | 'linked'
  | 'conflict'
  | 'invalid'
  | 'unavailable'
  | 'failed'

export interface AutomationRefusal {
  kind: RefusalKind
  status: number
  /** The node's own text; a screen shows plain words for `kind` instead. */
  detail: string
  /** With `limited`: seconds the node asked to wait, when it said. */
  retryAfter: number | null
  /** With `feature_off`: the feature, and the layer that turned it off. */
  feature: string | null
  scope: string | null
}

// The node's own conflict texts (change.rs, admit.rs) that a screen tells apart.
const CONFLICTS: ReadonlyArray<[string, RefusalKind]> = [
  ['automation changed meanwhile', 'stale'],
  ['automation must be active to start', 'not_active'],
  ['cannot delete automation while active firings exist', 'busy'],
  ['workflow is already linked to another automation', 'linked'],
]

/** The refusal of a failed automation call, or null for an error that is no answer of the node. */
export function automationRefusal(error: unknown): AutomationRefusal | null {
  if (!(error instanceof ApiError)) return null
  const body = error.details ?? {}
  const text = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : null)
  const refusal = (kind: RefusalKind): AutomationRefusal => ({ kind, status: error.status, detail: text('message') ?? text('error') ?? error.message, retryAfter: null, feature: null, scope: null })
  if (error.status === 404) return refusal('not_found')
  if (error.status === 403 && text('error') === 'feature_disabled') return { ...refusal('feature_off'), feature: text('feature'), scope: text('scope') }
  if (error.status === 403) return refusal('forbidden')
  if (error.status === 429) return { ...refusal('limited'), retryAfter: retrySeconds(error.headers?.get('Retry-After') ?? null) }
  if (error.status === 409) {
    const detail = refusal('conflict').detail
    return refusal(CONFLICTS.find(([start]) => detail.startsWith(start))?.[1] ?? 'conflict')
  }
  if (error.status === 400) return refusal('invalid')
  if (error.status === 503) return refusal('unavailable')
  return refusal('failed')
}

/** Seconds from a Retry-After header in either form; null when it is missing or unreadable. */
export function retrySeconds(header: string | null, nowMs = Date.now()): number | null {
  const text = header?.trim()
  if (!text) return null
  if (/^\d+$/.test(text)) return Number(text)
  const at = Date.parse(text)
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - nowMs) / 1000))
}

// ── Requests ─────────────────────────────────────────────────────────────────

const automationPath = (id: string, rest = '') => `/compute/automations/${encodeURIComponent(id)}${rest}`
const runPath = (id: string, rest = '') => `/compute/automation-runs/${encodeURIComponent(id)}${rest}`

function pageOf<T>(answer: Partial<CursorPage<T>> | undefined): CursorPage<T> {
  return { items: answer?.items ?? [], next_cursor: answer?.next_cursor ?? null, total: answer?.total ?? null }
}

// The read-only effective limits never go back to the node.
function writable(spec: SpecInput): SpecInput {
  if (!spec.scope?.limits) return spec
  const { effective: _effective, ...limits } = spec.scope.limits
  return { ...spec, scope: { ...spec.scope, limits } }
}

const send = (method: string, body: unknown = {}) => ({ method, body: JSON.stringify(body) })

export async function listAutomations(query: AutomationListQuery, client: ApiClientOptions, signal?: AbortSignal): Promise<CursorPage<Automation>> {
  return pageOf(await apiRequest<Partial<CursorPage<Automation>>>('/compute/automations', { query: { ...query }, signal }, client))
}

/** A new draft in the group. */
export function createAutomation(body: CreateAutomationRequest, client: ApiClientOptions): Promise<Automation> {
  return apiRequest<Automation>('/compute/automations', send('POST', { ...body, spec: writable(body.spec) }), client)
}

export function getAutomation(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<Automation> {
  return apiRequest<Automation>(automationPath(id), { signal }, client)
}

/** An edit; a wider spec of an approved automation comes back as `pending`. */
export function updateAutomation(id: string, body: UpdateAutomationRequest, client: ApiClientOptions): Promise<Automation> {
  return apiRequest<Automation>(automationPath(id), send('PATCH', body.spec ? { ...body, spec: writable(body.spec) } : body), client)
}

/** Removes it; a 404 means it is gone already. A 409 means runs of it still go on. */
export async function deleteAutomation(id: string, client: ApiClientOptions): Promise<void> {
  try {
    await apiRequest<void>(automationPath(id), { method: 'DELETE' }, client)
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error
  }
}

/**
 * Asks for approval, decides, pauses or resumes. Without a revision the node binds the one it
 * read; approve and reject need a group admin.
 */
export function changeAutomation(id: string, action: LifecycleAction, expectedRevision: number | null, client: ApiClientOptions): Promise<Automation> {
  return apiRequest<Automation>(automationPath(id, `/${action}`), send('POST', expectedRevision === null ? {} : { expected_revision: expectedRevision }), client)
}

export function getAutomationDiff(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<AutomationDiff> {
  return apiRequest<AutomationDiff>(automationPath(id, '/diff'), { signal }, client)
}

/** A dry run of the stored spec (the pending one when there is one); nothing runs. */
export function checkAutomation(id: string, sampleValues: Record<string, unknown> | null, client: ApiClientOptions, signal?: AbortSignal): Promise<AutomationCheck> {
  return apiRequest<AutomationCheck>(automationPath(id, '/check'), { ...send('POST', sampleValues ? { sample_values: sampleValues } : {}), signal }, client)
}

/** The triggers and steps as a graph, of the pending spec when there is one. */
export function getAutomationGraph(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<WorkflowGraph> {
  return apiRequest<WorkflowGraph>(automationPath(id, '/graph'), { signal }, client)
}

/** Saves a workflow version and its automation in one write: both, or neither. */
export function saveWorkflowBundle(body: SaveBundleRequest, client: ApiClientOptions): Promise<SaveBundleResponse> {
  const automation = { ...body.automation, spec: writable(body.automation.spec) }
  return apiRequest<SaveBundleResponse>('/compute/automations/save', send('POST', { ...body, automation }), client)
}

/** Starts it by hand once; a start the conditions stop comes back as `skipped`. */
export async function startAutomation(id: string, values: Record<string, unknown> | null, client: ApiClientOptions): Promise<StartOutcome> {
  try {
    const run = await apiRequest<AutomationRun>(automationPath(id, '/start'), send('POST', values ? { values } : {}), client)
    return { outcome: 'started', run }
  } catch (error) {
    const body = error instanceof ApiError && error.status === 409 ? error.details : undefined
    if (body?.code !== 'conditions_not_met' || !body.firing) throw error
    return { outcome: 'skipped', run: body.firing as AutomationRun, message: String(body.message ?? '') }
  }
}

/** Every matched event the node keeps, newest first; its pages go from the oldest to the newest. */
export async function listKeptEvents(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<KeptEvent[]> {
  const found: KeptEvent[] = []
  let cursor: string | undefined
  do {
    const page = await apiRequest<KeptEvent[] | Partial<CursorPage<KeptEvent>> | null>(automationPath(id, '/events'), { query: { limit: 500, cursor }, signal }, client)
    // An older node knows no pages and answers its newest events alone.
    if (Array.isArray(page)) return page
    found.push(...(page?.items ?? []))
    cursor = page?.next_cursor ?? undefined
  } while (cursor)
  return found.reverse()
}

/** Starts the chosen kept events once each; the answer lists started and skipped runs. */
export async function startKeptEvents(id: string, eventIds: string[], client: ApiClientOptions): Promise<AutomationRun[]> {
  return (await apiRequest<AutomationRun[] | null>(automationPath(id, '/events/start'), send('POST', { event_ids: eventIds }), client)) ?? []
}

/** Runs newest first; the node needs `group_id` or `automation_id`. */
export async function listAutomationRuns(query: AutomationRunQuery, client: ApiClientOptions, signal?: AbortSignal): Promise<CursorPage<AutomationRun>> {
  return pageOf(await apiRequest<Partial<CursorPage<AutomationRun>>>('/compute/automation-runs', { query: { ...query }, signal }, client))
}

export function getAutomationRun(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<AutomationRun> {
  return apiRequest<AutomationRun>(runPath(id), { signal }, client)
}

/** Cancels a run; an ended run comes back unchanged. */
export function cancelAutomationRun(id: string, client: ApiClientOptions): Promise<AutomationRun> {
  return apiRequest<AutomationRun>(runPath(id, '/cancel'), { method: 'POST' }, client)
}

/** Starts the failed steps again; completed steps keep their receipts. */
export function resumeAutomationRun(id: string, client: ApiClientOptions): Promise<AutomationRun> {
  return apiRequest<AutomationRun>(runPath(id, '/resume'), { method: 'POST' }, client)
}

/** A person's answer for a step that needs attention: `done` says whether it happened. */
export function resolveRunStage(id: string, answer: { stage: string; done: boolean; note?: string | null }, client: ApiClientOptions): Promise<AutomationRun> {
  return apiRequest<AutomationRun>(runPath(id, '/resolve'), send('POST', answer), client)
}

/** A group admin approves or rejects a step that waits for approval. */
export function decideRunStage(id: string, stage: string, approve: boolean, note: string | null, client: ApiClientOptions): Promise<AutomationRun> {
  const rest = `/stages/${encodeURIComponent(stage)}/${approve ? 'approve' : 'reject'}`
  return apiRequest<AutomationRun>(runPath(id, rest), send('POST', note ? { note } : {}), client)
}
