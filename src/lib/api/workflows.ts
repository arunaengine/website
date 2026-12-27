// The workflow registry, the tool catalog and the workflow runs under /compute/workflows,
// /compute/tools and /compute/workflow-runs. Every call names its client, so a caller sends it
// to the node that holds the group or the run (nodeClientReady).
import type { Cardinality, Condition, Fit, InputPortDef, OutputPortDef } from '@/lib/workflows/portCompat'
import type { ValueDiagnostic } from '@/lib/workflows/schemaForm'
import { readSseFrames, type SseFrame } from '../sse'
import { ApiError, apiRequest, apiUrl, type ApiClientOptions } from './client'

export type WorkflowLanguage = 'uwe' | 'nextflow' | 'snakemake' | 'cwl' | 'wdl' | 'galaxy' | 'argo' | 'wir'

export const WORKFLOW_LANGUAGES: ReadonlyArray<{ value: WorkflowLanguage; label: string }> = [
  { value: 'uwe', label: 'Visual (.uwe.yaml)' },
  { value: 'nextflow', label: 'Nextflow' },
  { value: 'snakemake', label: 'Snakemake' },
  { value: 'cwl', label: 'CWL' },
  { value: 'wdl', label: 'WDL' },
  { value: 'galaxy', label: 'Galaxy' },
  { value: 'argo', label: 'Argo' },
  { value: 'wir', label: 'WIR' },
]

export function languageLabel(language: string | undefined | null): string {
  return WORKFLOW_LANGUAGES.find((entry) => entry.value === language)?.label.replace(' (.uwe.yaml)', '') ?? (language || 'Unknown')
}

/** One page of a cursor listing; `total` is there only when the node counts it. */
export interface CursorPage<T> {
  items: T[]
  next_cursor?: string | null
  total?: number | null
}

// ── Registry ─────────────────────────────────────────────────────────────────

export type WorkflowVisibility = 'group' | 'public'

export interface WorkflowSummary {
  workflow_id: string
  group_id: string
  name: string
  description?: string | null
  language: WorkflowLanguage
  visibility?: WorkflowVisibility
  latest_version?: string | null
  version_count?: number | null
  edam_formats?: string[]
  updated_at?: string | null
  created_by?: string | null
  /** Whether the caller may edit, version and delete it; the node decides. */
  can_write?: boolean
  /** The workflow that starts by itself and runs this one, when there is one. */
  automation_id?: string | null
}

export interface WorkflowListQuery {
  group_id?: string
  language?: string
  edam_format?: string
  q?: string
  cursor?: string
  limit?: number
}

export interface SourceFile {
  path: string
  content: string
  /** `base64` for bytes that are no UTF-8 text. */
  encoding?: 'utf8' | 'base64'
}

export interface GitSource {
  url: string
  revision?: string
  path?: string
  entrypoint?: string
}

/** Objects already in a bucket, read on the node that holds the bucket. */
export interface ObjectsSource {
  bucket: string
  prefix?: string
  keys?: string[]
  node_id?: string | null
  entrypoint?: string
}

export interface UploadSource {
  files: SourceFile[]
  entrypoint: string
}

/** Exactly one source of the files of a workflow version. */
export type WorkflowSource =
  | { git: GitSource }
  | { objects: ObjectsSource }
  | { upload: UploadSource }
  | { wir: unknown }
  | { uwe_yaml: string }

export type CreateWorkflowRequest = {
  group_id: string
  name: string
  description?: string
  language?: WorkflowLanguage
  visibility?: WorkflowVisibility
} & WorkflowSource

export interface WorkflowCreated {
  workflow_id: string
  version: string
  /** Git imports pin the commit that was read. */
  commit?: string | null
  digest?: string | null
}

export interface WorkflowPatch {
  name?: string
  description?: string | null
  visibility?: WorkflowVisibility
}

export interface WorkflowDiagnostic {
  severity: 'error' | 'warning' | 'info'
  message: string
  /** The field of the step the message is about, such as `extra_args`. */
  code?: string | null
  file?: string | null
  line?: number | null
  column?: number | null
  /** The step or input the message is about. */
  node?: string | null
  /** The wire the message is about, `<step>/<output>-><step>/<input>`. */
  edge?: string | null
}

export interface WorkflowCheck {
  ok: boolean
  diagnostics: WorkflowDiagnostic[]
}

export interface WorkflowVersion {
  workflow_id: string
  version: string
  language: WorkflowLanguage
  entrypoint?: string | null
  files?: string[]
  commit?: string | null
  digest?: string | null
  created_at?: string | null
  created_by?: string | null
  message?: string | null
  /** The `.uwe.yaml` text of a composed workflow. */
  uwe_yaml?: string | null
}

/** One stored source file of a version; `base64` holds bytes that are no UTF-8 text. */
export interface VersionFile {
  path: string
  content: string
  encoding: 'utf8' | 'base64'
  executable: boolean
  size_bytes: number
}

export interface VersionFiles {
  workflow_id: string
  version: string
  entrypoint: string
  files: VersionFile[]
}

export type GraphNodeKind = 'input' | 'step' | 'subworkflow' | 'output'

export interface WorkflowGraphNode {
  id: string
  kind: GraphNodeKind
  label: string
  tool?: string | null
  version?: string | null
  language?: string | null
  inputs?: InputPortDef[]
  outputs?: OutputPortDef[]
  scatter?: boolean
  /** Deterministic steps run without network; their results are reused from the cache. */
  cache?: 'deterministic' | 'none' | null
  file?: string | null
  line?: number | null
}

export interface WorkflowGraphEdge {
  from: { node: string; port: string }
  to: { node: string; port: string }
  scatter?: boolean
  fit?: Fit | null
}

export interface WorkflowGraph {
  nodes: WorkflowGraphNode[]
  edges: WorkflowGraphEdge[]
  /** False when dynamic branches or scatters are only known at run time. */
  complete: boolean
}

export interface ValidateRequest {
  language: WorkflowLanguage
  group_id?: string
  uwe_yaml?: string
  files?: SourceFile[]
  entrypoint?: string
  /** A public HTTPS repository the node fetches itself. */
  git?: GitSource
  /** Objects of a bucket on the node that takes the request, read under the caller's READ. */
  objects?: ObjectsSource
}

export interface ValidateResponse {
  check: WorkflowCheck
  graph?: WorkflowGraph | null
  /** The workflow lowered to WIR, when it checks. */
  wir?: unknown
  /** The JSON Schema of the workflow's inputs, when the node sends it. */
  schema?: Record<string, unknown>
}

export interface ValuesCheck {
  ok: boolean
  diagnostics: ValueDiagnostic[]
}

const workflowPath = (id: string, rest = '') => `/compute/workflows/${encodeURIComponent(id)}${rest}`
const versionPath = (id: string, version: string, rest = '') => workflowPath(id, `/versions/${encodeURIComponent(version)}${rest}`)

function pageOf<T>(answer: Partial<CursorPage<T>> | undefined): CursorPage<T> {
  return { items: answer?.items ?? [], next_cursor: answer?.next_cursor ?? null, total: answer?.total ?? null }
}

export async function listWorkflows(query: WorkflowListQuery, client: ApiClientOptions, signal?: AbortSignal): Promise<CursorPage<WorkflowSummary>> {
  return pageOf(await apiRequest<Partial<CursorPage<WorkflowSummary>>>('/compute/workflows', { query: { ...query }, signal }, client))
}

/** One EDAM format term of the node's embedded list (routes/execution/workflow/edam.rs). */
export interface EdamFormat {
  id: string
  uri: string
  label: string
  parents: string[]
}

export async function listEdamFormats(query: { q?: string; cursor?: string; limit?: number }, client: ApiClientOptions, signal?: AbortSignal): Promise<CursorPage<EdamFormat>> {
  return pageOf(await apiRequest<Partial<CursorPage<EdamFormat>>>('/compute/edam/formats', { query: { ...query }, signal }, client))
}

export function createWorkflow(body: CreateWorkflowRequest, client: ApiClientOptions): Promise<WorkflowCreated> {
  return apiRequest<WorkflowCreated>('/compute/workflows', { method: 'POST', body: JSON.stringify(body) }, client)
}

export function getWorkflow(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<WorkflowSummary> {
  return apiRequest<WorkflowSummary>(workflowPath(id), { signal }, client)
}

export function updateWorkflow(id: string, patch: WorkflowPatch, client: ApiClientOptions): Promise<WorkflowSummary> {
  return apiRequest<WorkflowSummary>(workflowPath(id), { method: 'PATCH', body: JSON.stringify(patch) }, client)
}

/** Deletes a workflow; a 404 means it is gone already. */
export async function deleteWorkflow(id: string, client: ApiClientOptions): Promise<void> {
  try {
    await apiRequest<void>(workflowPath(id), { method: 'DELETE' }, client)
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error
  }
}

export async function listWorkflowVersions(id: string, query: { cursor?: string; limit?: number }, client: ApiClientOptions, signal?: AbortSignal): Promise<CursorPage<WorkflowVersion>> {
  return pageOf(await apiRequest<Partial<CursorPage<WorkflowVersion>>>(workflowPath(id, '/versions'), { query: { ...query }, signal }, client))
}

/** Every page of a cursor listing; a cursor answered twice is an error, never a loop. */
export async function everyPage<T>(read: (cursor: string | undefined) => Promise<CursorPage<T>>): Promise<CursorPage<T>> {
  const items: T[] = []
  let cursor: string | undefined
  do {
    const page = await read(cursor)
    items.push(...page.items)
    const next = page.next_cursor ?? undefined
    if (next && next === cursor) throw new Error('The node answered the same page twice.')
    cursor = next
  } while (cursor)
  return { items, next_cursor: null, total: items.length }
}

/** A new version from one source; a composed workflow sends its `.uwe.yaml` text. */
export function createWorkflowVersion(id: string, body: WorkflowSource & { message?: string }, client: ApiClientOptions): Promise<WorkflowCreated> {
  return apiRequest<WorkflowCreated>(workflowPath(id, '/versions'), { method: 'POST', body: JSON.stringify(body) }, client)
}

export function getWorkflowVersion(id: string, version: string, client: ApiClientOptions, signal?: AbortSignal): Promise<WorkflowVersion> {
  return apiRequest<WorkflowVersion>(versionPath(id, version), { signal }, client)
}

/** The stored source files of a version, sorted by path; with `path`, only that file. */
export function getVersionFiles(id: string, version: string, client: ApiClientOptions, path?: string, signal?: AbortSignal): Promise<VersionFiles> {
  return apiRequest<VersionFiles>(versionPath(id, version, '/files'), { query: path ? { path } : {}, signal }, client)
}

export function checkWorkflowVersion(id: string, version: string, client: ApiClientOptions, signal?: AbortSignal): Promise<WorkflowCheck> {
  return apiRequest<WorkflowCheck>(versionPath(id, version, '/check'), { signal }, client)
}

/** The JSON Schema of the inputs of a version. */
export function getWorkflowSchema(id: string, version: string, client: ApiClientOptions, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>(versionPath(id, version, '/schema'), { signal }, client)
}

export function getWorkflowGraph(id: string, version: string, client: ApiClientOptions, signal?: AbortSignal): Promise<WorkflowGraph> {
  return apiRequest<WorkflowGraph>(versionPath(id, version, '/graph'), { signal }, client)
}

export async function getWorkflowTools(id: string, version: string, client: ApiClientOptions, signal?: AbortSignal): Promise<ToolSummary[]> {
  const answer = await apiRequest<{ tools?: ToolSummary[] } | ToolSummary[]>(versionPath(id, version, '/tools'), { signal }, client)
  return Array.isArray(answer) ? answer : answer?.tools ?? []
}

export function validateWorkflowValues(id: string, version: string, values: unknown, client: ApiClientOptions, signal?: AbortSignal): Promise<ValuesCheck> {
  return apiRequest<ValuesCheck>(versionPath(id, version, '/values/validate'), { method: 'POST', body: JSON.stringify({ values }), signal }, client)
}

/** Checks unsaved `.uwe.yaml` or workflow code, lowers it and previews its graph; stores nothing. */
export function validateWorkflow(body: ValidateRequest, client: ApiClientOptions, signal?: AbortSignal): Promise<ValidateResponse> {
  return apiRequest<ValidateResponse>('/compute/workflows/validate', { method: 'POST', body: JSON.stringify(body), signal }, client)
}

// ── Tool catalog ─────────────────────────────────────────────────────────────

export type ToolCuration = 'curated' | 'imported' | 'unchecked'

export interface ToolSummary {
  tool_id: string
  version: string
  title: string
  description?: string | null
  language?: WorkflowLanguage | 'container' | 'other' | null
  group_id?: string | null
  curation?: ToolCuration
  image?: string | null
  /** The tool is a whole workflow; a step that uses it is a subworkflow. */
  workflow?: boolean
  inputs: InputPortDef[]
  outputs: OutputPortDef[]
  parameters?: unknown
  /** The container command template and its parameter bindings, when the tool defines one. */
  command?: ToolCommand | null
  operations?: string[]
}

/** How one input or parameter becomes arguments; `separate: false` joins the value onto the prefix. */
export interface CommandBinding {
  position?: number
  prefix?: string
  separate?: boolean
  separator?: string
}

/** How a container tool builds its command line, as uwe's tool definition writes it. */
export interface ToolCommand {
  /** The executable and fixed arguments, like `["samtools", "sort"]`. */
  base?: string[]
  /** The template after `base`; when absent, the bindings of inputs and parameters order by position. */
  arguments?: Array<string | ({ input: string } & Partial<CommandBinding>)>
  /** Command line bindings of parameters, by parameter name. */
  bindings?: Record<string, CommandBinding>
  stdout?: string
  stderr?: string
}

export interface ToolDetail extends ToolSummary {
  /** The full tool definition, as uwe's tool-definition crate writes it. */
  definition: Record<string, unknown>
}

export interface ToolListQuery {
  group_id?: string
  language?: string
  format?: string
  curation?: ToolCuration
  q?: string
  cursor?: string
  limit?: number
}

export type ExtractSource =
  | { workflow: { workflow_id: string; version: string } }
  | { files: SourceFile[]; entrypoint: string; language: WorkflowLanguage }
  | { git: GitSource; language?: WorkflowLanguage }

export interface ExtractRequest {
  group_id: string
  source: ExtractSource
  /** Adds the extracted tools to the group's catalog; without it they are only shown. */
  save?: boolean
}

export interface ExtractResponse {
  tools: ToolSummary[]
  diagnostics: WorkflowDiagnostic[]
}

export interface SuggestRequest {
  group_id?: string
  /** Tools that read this output, or tools that feed this input. */
  direction: 'next' | 'previous'
  kind: InputPortDef['kind']
  cardinality?: Cardinality
  formats?: string[]
  conditions?: Condition[]
  limit?: number
}

export interface ToolSuggestion {
  tool: ToolSummary
  port: string
  fit: Fit
  scatter?: boolean
}

const toolPath = (id: string, version: string) => `/compute/tools/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}`

export async function listTools(query: ToolListQuery, client: ApiClientOptions, signal?: AbortSignal): Promise<CursorPage<ToolSummary>> {
  return pageOf(await apiRequest<Partial<CursorPage<ToolSummary>>>('/compute/tools', { query: { ...query }, signal }, client))
}

export function createTool(body: { group_id: string; definition: Record<string, unknown> }, client: ApiClientOptions): Promise<ToolSummary> {
  return apiRequest<ToolSummary>('/compute/tools', { method: 'POST', body: JSON.stringify(body) }, client)
}

export function getTool(id: string, version: string, client: ApiClientOptions, signal?: AbortSignal): Promise<ToolDetail> {
  return apiRequest<ToolDetail>(toolPath(id, version), { signal }, client)
}

export async function deleteTool(id: string, version: string, client: ApiClientOptions): Promise<void> {
  try {
    await apiRequest<void>(toolPath(id, version), { method: 'DELETE' }, client)
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error
  }
}

export async function extractTools(body: ExtractRequest, client: ApiClientOptions, signal?: AbortSignal): Promise<ExtractResponse> {
  const answer = await apiRequest<Partial<ExtractResponse>>('/compute/tools/extract', { method: 'POST', body: JSON.stringify(body), signal }, client)
  return { tools: answer?.tools ?? [], diagnostics: answer?.diagnostics ?? [] }
}

export async function suggestTools(body: SuggestRequest, client: ApiClientOptions, signal?: AbortSignal): Promise<ToolSuggestion[]> {
  const answer = await apiRequest<{ suggestions?: ToolSuggestion[] }>('/compute/tools/suggest', { method: 'POST', body: JSON.stringify(body), signal }, client)
  return answer?.suggestions ?? []
}

// ── Runs ─────────────────────────────────────────────────────────────────────

export type WorkflowRunState = 'queued' | 'planning' | 'running' | 'succeeded' | 'failed' | 'cancelling' | 'cancelled' | 'unknown'

/** One pinned input object; `source_node_id` names the node that holds it. */
export interface PinnedInput {
  bucket: string
  key: string
  version_id: string
  source_node_id?: string | null
}

export interface WorkflowRunRequest {
  group_id: string
  workflow_id: string
  version: string
  values: Record<string, unknown>
  inputs?: Record<string, PinnedInput | PinnedInput[]>
  placement?: { node_id?: string; site?: string } | null
  output?: WorkflowRunOutput | null
  provenance?: { crate?: boolean } | null
  /** Stored secrets bound to the workflow's secret names; only references, never values. */
  secrets?: Record<string, WorkflowSecretBinding>
}

/** One stored secret for a workflow secret name; `field` picks one field of a multi-field secret. */
export interface WorkflowSecretBinding {
  scope: 'user' | 'group' | 'realm' | 'node'
  name: string
  field?: string
}

/** Where a run writes its results, and the dataset that describes them when asked for. */
export interface WorkflowRunOutput {
  bucket: string
  prefix?: string
  node_id?: string | null
  dataset?: { name: string; description: string; license?: string; public?: boolean } | null
}

export type PlacementMode = 'compute_to_data' | 'data_to_compute' | 'placed_at_runtime'

export interface PlannedTask {
  step: string
  node_id?: string | null
  /** `compute_to_data`, `data_to_compute` or `placed_at_runtime`. */
  mode: PlacementMode | (string & {})
  /** Bytes staged from other nodes; null or absent when the plan cannot know them. */
  bytes?: number | null
  transfer_ms?: number | null
  cached?: boolean
  /** Tasks of the step; null when a scatter's width is known only at run time. */
  task_count?: number | null
}

/** The plan of one step, as the planner estimates it before the run. */
export type WorkflowStepPlan = PlannedTask

export interface WorkflowRunPlan {
  /** False when dynamic branches or scatters are only known at run time. */
  complete: boolean
  tasks: WorkflowStepPlan[]
  diagnostics: ValueDiagnostic[]
  rejected?: Array<{ node_id: string; verdict: string }>
}

export interface WorkflowRun {
  run_id: string
  group_id: string
  workflow_id: string
  version: string
  state: WorkflowRunState
  node_id?: string | null
  created_at?: string | null
  /** When the run first turned running (run_wire.rs `WorkflowRunBody`). */
  started_at?: string | null
  finished_at?: string | null
  created_by?: string | null
  /** Why the run failed; only a real failure. */
  error?: string | null
  /** A note of the answering node, such as another node coordinating the run; never a failure. */
  notice?: string | null
  lineage?: string | null
  workflow_name?: string | null
  /** Only on this computer; nothing about it reached the realm yet. */
  local_only?: boolean
  /** An input or the output bucket encrypts; an older node leaves it out. */
  protected?: boolean
  /** The caller may cancel, delete, resume or repeat the run; an older node leaves it out. */
  writable?: boolean
}

/** The states of the tasks of one step, as the node counts them. */
export interface WorkflowStepSummary {
  step: string
  state: WorkflowRunState
  /** Tasks the step runs; null while a scatter's width is unknown. */
  total?: number | null
  counts: Partial<Record<WorkflowRunState | 'cached', number>>
  node_id?: string | null
  mode?: PlacementMode | (string & {}) | null
  /** The earliest start of a task of the step (run_wire.rs `StepSummaryBody`). */
  started_at?: string | null
  /** The latest end of a task, sent only once the step has ended. */
  finished_at?: string | null
  /** The tasks of a step that has only a few; a wide scatter leaves them out. */
  tasks?: Array<{ task_id: string; state: WorkflowRunState; index?: number | null; cached?: boolean }>
}

export interface WorkflowRunFile {
  name: string
  /** Null while the node does not know where the file is (run_wire.rs `RunFileBody`). */
  bucket: string | null
  key: string | null
  version_id?: string | null
  node_id?: string | null
  size?: number | null
}

/** A run with what its page shows at once: its steps, inputs, outputs and provenance. */
export interface WorkflowRunSnapshot extends WorkflowRun {
  /** The caller may resume the run once it has ended; an older node leaves it out. */
  resumable?: boolean
  steps?: WorkflowStepSummary[]
  plan?: WorkflowRunPlan | null
  values?: Record<string, unknown> | null
  inputs?: Record<string, PinnedInput | PinnedInput[]> | null
  outputs?: WorkflowRunFile[] | null
  output?: WorkflowRunOutput | null
  /** The numbers and texts an ended run gives as results, by name; left out when there are none. */
  result_values?: Record<string, unknown> | null
  /** The Provenance Run Crate dataset, once written. */
  provenance?: { document_id?: string | null; status?: string | null } | null
  /** The last event of the run log the snapshot includes. */
  last_event_id?: number | null
}

export interface WorkflowRunQuery {
  group_id?: string
  state?: WorkflowRunState
  workflow_id?: string
  cursor?: string
  limit?: number
}

export interface WorkflowTaskFile {
  name: string
  bucket?: string | null
  key?: string | null
  version_id?: string | null
  node_id?: string | null
  size?: number | null
  /** The BLAKE3 hex digest of the content, where the node knows it. */
  digest?: string | null
}

export interface WorkflowTask {
  task_id: string
  step: string
  state: WorkflowRunState
  attempt?: number
  node_id?: string | null
  cached?: boolean
  started_at?: string | null
  finished_at?: string | null
  exit_code?: number | null
  /** The item of a scatter the task works on. */
  index?: number | null
  mode?: PlacementMode | (string & {}) | null
  /** Bytes staged from other nodes for the task; null when not measured. */
  staged_bytes?: number | null
  cpu_seconds?: number | null
  max_rss_bytes?: number | null
  /** What the task does and reads, as its cache key; another key means it does something else. */
  cache_key?: string | null
  inputs?: WorkflowTaskFile[]
  outputs?: WorkflowTaskFile[]
}

/** Why a task ran or came from the cache, as `uwe why` explains it. */
export interface WorkflowWhyReport {
  verdict: 'cached' | 'ran' | 'reran' | (string & {})
  summary: string
  cache_key?: string | null
  deterministic?: boolean | null
  changes: Array<{ field: string; before?: unknown; after?: unknown }>
}

export interface TaskLogChunk {
  stream: 'stdout' | 'stderr'
  offset: number
  text: string
  next_offset: number
  complete: boolean
}

export interface RunOrigin {
  bucket: string
  key: string
  version_id: string
}

const runPath = (id: string, rest = '') => `/compute/workflow-runs/${encodeURIComponent(id)}${rest}`
const taskPath = (run: string, task: string, rest = '') => runPath(run, `/tasks/${encodeURIComponent(task)}${rest}`)

export function planWorkflowRun(body: WorkflowRunRequest, client: ApiClientOptions, signal?: AbortSignal): Promise<WorkflowRunPlan> {
  return apiRequest<WorkflowRunPlan>('/compute/workflow-runs/plan', { method: 'POST', body: JSON.stringify(body), signal }, client)
}

/** Starts a run once: the same `idempotencyKey` never starts a second one. */
export function startWorkflowRun(body: WorkflowRunRequest, idempotencyKey: string, client: ApiClientOptions): Promise<WorkflowRun> {
  return apiRequest<WorkflowRun>('/compute/workflow-runs', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Idempotency-Key': idempotencyKey },
  }, client)
}

export async function listWorkflowRuns(query: WorkflowRunQuery, client: ApiClientOptions, signal?: AbortSignal): Promise<CursorPage<WorkflowRun>> {
  return pageOf(await apiRequest<Partial<CursorPage<WorkflowRun>>>('/compute/workflow-runs', { query: { ...query }, signal }, client))
}

export function getWorkflowRun(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<WorkflowRun> {
  return apiRequest<WorkflowRun>(runPath(id), { signal }, client)
}

/** Deletes a finished run; 404 counts as deleted, 409 means it still runs. */
export async function deleteWorkflowRun(id: string, client: ApiClientOptions): Promise<void> {
  try {
    await apiRequest<void>(runPath(id), { method: 'DELETE' }, client)
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error
  }
}

export function getRunGraph(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<WorkflowGraph> {
  return apiRequest<WorkflowGraph>(runPath(id, '/graph'), { signal }, client)
}

export async function listWorkflowTasks(id: string, query: { cursor?: string; limit?: number; step?: string; state?: WorkflowRunState }, client: ApiClientOptions, signal?: AbortSignal): Promise<CursorPage<WorkflowTask>> {
  return pageOf(await apiRequest<Partial<CursorPage<WorkflowTask>>>(runPath(id, '/tasks'), { query: { ...query }, signal }, client))
}

export function getWorkflowTask(run: string, task: string, client: ApiClientOptions, signal?: AbortSignal): Promise<WorkflowTask> {
  return apiRequest<WorkflowTask>(taskPath(run, task), { signal }, client)
}

export function getTaskLogs(run: string, task: string, query: { stream?: 'stdout' | 'stderr'; offset?: number }, client: ApiClientOptions, signal?: AbortSignal): Promise<TaskLogChunk> {
  return apiRequest<TaskLogChunk>(taskPath(run, task, '/logs'), { query: { ...query }, signal }, client)
}

/** Why a task ran again or came from the cache, as uwe explains it. */
export function getTaskWhy(run: string, task: string, client: ApiClientOptions, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>(taskPath(run, task, '/why'), { signal }, client)
}

/** The why answer in one shape; a missing field stays unknown, never a guess. */
export function readWhyReport(raw: Record<string, unknown>): WorkflowWhyReport {
  const text = (value: unknown) => (typeof value === 'string' ? value : null)
  const changes = Array.isArray(raw.changes) ? raw.changes : Array.isArray(raw.diffs) ? raw.diffs : []
  return {
    verdict: text(raw.verdict) ?? (raw.cached === true ? 'cached' : 'ran'),
    summary: text(raw.summary) ?? text(raw.reason) ?? '',
    cache_key: text(raw.cache_key),
    deterministic: typeof raw.deterministic === 'boolean' ? raw.deterministic : null,
    changes: changes
      .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
      .map((entry) => ({ field: text(entry.field) ?? text(entry.path) ?? '', before: entry.before, after: entry.after })),
  }
}

export async function getTaskWhyReport(run: string, task: string, client: ApiClientOptions, signal?: AbortSignal): Promise<WorkflowWhyReport> {
  return readWhyReport((await getTaskWhy(run, task, client, signal)) ?? {})
}

/** The run with its steps, inputs, outputs and provenance, read in one request. */
export function getWorkflowRunSnapshot(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<WorkflowRunSnapshot> {
  return apiRequest<WorkflowRunSnapshot>(runPath(id), { signal }, client)
}

export function getRunOrigin(id: string, client: ApiClientOptions, signal?: AbortSignal): Promise<RunOrigin> {
  return apiRequest<RunOrigin>(runPath(id, '/origin'), { signal }, client)
}

/** Cancel, resume or repeat a run; a resumed or repeated run is a new run in the same lineage. */
export function controlWorkflowRun(id: string, action: 'cancel' | 'resume' | 'repeat', client: ApiClientOptions): Promise<WorkflowRun> {
  return apiRequest<WorkflowRun>(runPath(id, `/${action}`), { method: 'POST' }, client)
}

export function compareWorkflowRuns(first: string, second: string, client: ApiClientOptions, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>('/compute/workflow-runs/compare', { query: { first, second }, signal }, client)
}

export function getRunFacet(id: string, facet: 'time' | 'changes' | 'crate', client: ApiClientOptions, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>(runPath(id, `/${facet}`), { signal }, client)
}

/** The report of a run as a file to save; the node serves it only as an attachment, never shown inline. */
export async function downloadRunReport(id: string, client: ApiClientOptions, fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)): Promise<{ blob: Blob; filename: string }> {
  const headers = new Headers()
  if (client.token) headers.set('Authorization', `Bearer ${client.token}`)
  const response = await fetchImpl(apiUrl(runPath(id, '/report'), {}, client), { headers, cache: 'no-store' })
  if (!response.ok) throw new ApiError(response.status, `${response.status} ${response.statusText}`)
  const disposition = response.headers.get('Content-Disposition') ?? ''
  if (!/^\s*attachment/i.test(disposition)) throw new Error('The node did not send the report as a file to save.')
  const named = /filename="?([^";]+)"?/i.exec(disposition)?.[1]
  return { blob: await response.blob(), filename: named ?? `run-${id}-report.html` }
}

export interface PublishRunRequest {
  node_id: string
  bucket: string
  prefix?: string
}

export interface PublishRunResponse {
  outputs: Array<{ bucket: string; key: string; version_id: string; size?: number | null }>
  run_crate?: { status: string; resource?: string | null } | null
}

/**
 * Copies the outputs of a finished run of this computer into a realm bucket and writes its crate;
 * sent to the device API. Repeating it is safe; another target for the same run is a 409.
 */
export function publishLocalWorkflowRun(runId: string, body: PublishRunRequest, device: ApiClientOptions): Promise<PublishRunResponse> {
  return apiRequest<PublishRunResponse>(`/device/compute/runs/${encodeURIComponent(runId)}/publish`, { method: 'POST', body: JSON.stringify(body) }, device)
}

// ── Run events ───────────────────────────────────────────────────────────────

export interface WorkflowRunEvent {
  /** The run log sequence; 0 when the frame named none. */
  id: number
  type: string
  data: unknown
}

export function runEventFrom(frame: SseFrame): WorkflowRunEvent | null {
  let data: unknown
  try {
    data = JSON.parse(frame.data)
  } catch {
    return null
  }
  const id = Number(frame.id)
  return { id: Number.isSafeInteger(id) && id > 0 ? id : 0, type: frame.event, data }
}

export interface RunEventsOptions {
  client: ApiClientOptions
  /** The last sequence seen; the node sends only what follows it. */
  lastEventId?: number
  onEvent: (event: WorkflowRunEvent) => void
  /** The node answered with an event stream; a quiet run sends only keep-alive comments. */
  onOpen?: () => void
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

/**
 * Reads the events of a run over one authenticated fetch connection until it ends, and answers
 * the last sequence seen so the caller can connect again from there.
 */
export async function readRunEvents(runId: string, options: RunEventsOptions): Promise<number> {
  const run = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
  let last = options.lastEventId ?? 0
  const headers = new Headers({ Accept: 'text/event-stream' })
  if (options.client.token) headers.set('Authorization', `Bearer ${options.client.token}`)
  const url = apiUrl(runPath(runId, '/events'), last ? { after: last } : {}, options.client)
  const response = await run(url, { headers, cache: 'no-store', signal: options.signal })
  if (!response.ok) throw new ApiError(response.status, `${response.status} ${response.statusText}`)
  if (!response.headers.get('Content-Type')?.includes('text/event-stream')) throw new Error('The run did not answer with an event stream.')
  options.onOpen?.()
  await readSseFrames(response.body, (frame) => {
    if (options.signal?.aborted) return
    const event = runEventFrom(frame)
    if (!event) return
    // A replayed or older frame is not delivered twice.
    if (event.id && event.id <= last) return
    if (event.id) last = event.id
    options.onEvent(event)
  })
  return last
}
