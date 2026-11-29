// The workflow registry under /compute/workflows: workflows, their versions and the check before saving.
// Workflows are group metadata, so every node answers them alike.
import type { ValidateRequest, WorkflowCreated, WorkflowLanguage, WorkflowPatch, WorkflowSummary, WorkflowVersion } from '../../src/lib/api/workflows'
import { WORKFLOW_LANGUAGES } from '../../src/lib/api/workflows'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import type { Person } from '../world'
import { checkValues, inspectComposed, inspectFiles } from './check'
import { fetchRepository } from './repositories'
import { bucketFiles, inspectSource, readSource, type SourceBody } from './sources'
import { canChange, canRead, canWrite, cursorPage, digestOf, requireUlid, versionOf, visibleWorkflow, workflowArea, type VersionEntry, type WorkflowEntry } from './store'

// MAX_BODY_SIZE of the node (aruna-core listener.rs): its REST body limit unless the operator sets
// MAX_HTTP_BODY_SIZE. Axum refuses a longer body with 413 and plain text before the handler runs.
const BODY_LIMIT = 1024 * 1024

export const registryRoutes: Record<string, Handler> = {
  'GET /compute/workflows': listWorkflows,
  'POST /compute/workflows': createWorkflow,
  'POST /compute/workflows/validate': validateWorkflow,
  'GET /compute/workflows/{workflow_id}': (context) => {
    const person = signedIn(context)
    requireUlid(context.params.workflow_id!, 'workflow_id')
    return json(workflowSummary(context.state, person, visibleWorkflow(context, person, context.params.workflow_id!)))
  },
  'PATCH /compute/workflows/{workflow_id}': patchWorkflow,
  'DELETE /compute/workflows/{workflow_id}': deleteWorkflow,
  'GET /compute/workflows/{workflow_id}/versions': (context) => {
    const workflow = readable(context)
    return json(cursorPage(workflow.versions.map((version) => versionBody(workflow, version)), context.url))
  },
  'POST /compute/workflows/{workflow_id}/versions': createVersion,
  'GET /compute/workflows/{workflow_id}/versions/{version}': (context) => withVersion(context, (workflow, version) => versionBody(workflow, version)),
  'GET /compute/workflows/{workflow_id}/versions/{version}/files': versionFiles,
  'GET /compute/workflows/{workflow_id}/versions/{version}/check': (context) => withVersion(context, (_, version) => version.inspection.check),
  'GET /compute/workflows/{workflow_id}/versions/{version}/schema': (context) => withVersion(context, (_, version) => version.inspection.schema),
  'GET /compute/workflows/{workflow_id}/versions/{version}/graph': (context) => withVersion(context, (_, version) => version.inspection.graph),
  'GET /compute/workflows/{workflow_id}/versions/{version}/tools': (context) => withVersion(context, (_, version) => ({ tools: version.inspection.tools })),
  'POST /compute/workflows/{workflow_id}/versions/{version}/values/validate': async (context) => {
    const workflow = readable(context)
    const version = versionOf(workflow, context.params.version!)
    const body = await readJson<{ values?: unknown }>(context)
    return json(checkValues(version.inspection.schema, body.values))
  },
}

export function workflowSummary(state: SimState, person: Person, workflow: WorkflowEntry): WorkflowSummary & { automation_id?: string } {
  const latest = workflow.versions[workflow.versions.length - 1]
  return {
    workflow_id: workflow.id,
    group_id: workflow.groupId,
    name: workflow.name,
    description: workflow.description,
    language: workflow.language,
    visibility: workflow.visibility,
    latest_version: latest ? String(latest.number) : null,
    version_count: workflow.versions.length,
    edam_formats: [...new Set(workflow.versions.flatMap((version) => version.inspection.formats))],
    updated_at: isoTime(workflow.updatedAtMs),
    created_by: workflow.createdBy,
    can_write: canChange(person, state, workflow.groupId),
    ...(workflow.automationId ? { automation_id: workflow.automationId } : {}),
  }
}

function versionBody(workflow: WorkflowEntry, version: VersionEntry): WorkflowVersion {
  return {
    workflow_id: workflow.id,
    version: String(version.number),
    language: version.language,
    entrypoint: version.entrypoint,
    files: version.files.map((file) => file.path),
    commit: version.commit,
    digest: version.digest,
    created_at: isoTime(version.createdAtMs),
    created_by: version.createdBy,
    message: version.message,
    uwe_yaml: version.uweYaml,
  }
}

export function createdBody(workflow: WorkflowEntry, version: VersionEntry): WorkflowCreated {
  return { workflow_id: workflow.id, version: String(version.number), commit: version.commit, digest: version.digest }
}

function readable(context: Context): WorkflowEntry {
  const person = signedIn(context)
  requireUlid(context.params.workflow_id!, 'workflow_id')
  return visibleWorkflow(context, person, context.params.workflow_id!)
}

function withVersion(context: Context, answer: (workflow: WorkflowEntry, version: VersionEntry) => unknown): Response {
  const workflow = readable(context)
  return json(answer(workflow, versionOf(workflow, context.params.version!)))
}

function listWorkflows(context: Context): Response {
  const person = signedIn(context)
  const query = context.url.searchParams
  const groupId = query.get('group_id')
  if (groupId) {
    requireUlid(groupId, 'group_id')
    if (!canWrite(person, context.state, groupId)) refuse(403, 'Forbidden')
  }
  const language = query.get('language')
  if (language && !WORKFLOW_LANGUAGES.some((entry) => entry.value === language)) refuse(400, `unknown language ${language}`)
  const words = (query.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const format = query.get('edam_format')
  const items = workflowArea(context.state).workflows
    .filter((workflow) => (groupId ? workflow.groupId === groupId : canRead(person, context.state, workflow)))
    .filter((workflow) => !language || workflow.language === language)
    .filter((workflow) => !format || workflow.versions.some((version) => version.inspection.formats.includes(format)))
    .filter((workflow) => words.every((word) => `${workflow.name} ${workflow.description ?? ''}`.toLowerCase().includes(word)))
    .sort((left, right) => (left.id < right.id ? -1 : 1))
    .map((workflow) => workflowSummary(context.state, person, workflow))
  return json(cursorPage(items, context.url))
}

/** Stores a workflow with its first version; the one save of a workflow with its automation uses it too. */
export function addWorkflow(context: Context, person: Person, body: { group_id: string; name?: string; description?: string | null; language?: WorkflowLanguage; visibility?: 'group' | 'public'; message?: string | null } & SourceBody): { workflow: WorkflowEntry; version: VersionEntry } {
  requireUlid(body.group_id ?? '', 'group_id')
  if (!canChange(person, context.state, body.group_id)) refuse(403, 'Forbidden')
  const name = body.name?.trim() || refuse(400, 'a workflow needs a name')
  const source = readSource(context, person, body, body.language)
  const area = workflowArea(context.state)
  const now = context.state.now()
  const version: VersionEntry = {
    number: 1,
    ...source,
    commit: source.commit ?? null,
    digest: digestOf(source.files.map((file) => file.content).join('\u0000')),
    createdAtMs: now,
    createdBy: person.id,
    message: body.message ?? null,
    inspection: inspectSource(source, area.tools.filter((tool) => tool.groupId === body.group_id), 1),
  }
  const workflow: WorkflowEntry = {
    id: context.state.nextId('workflow'),
    groupId: body.group_id,
    name,
    description: body.description?.trim() || null,
    language: source.language,
    visibility: body.visibility ?? 'group',
    createdBy: person.id,
    createdAtMs: now,
    updatedAtMs: now,
    versions: [version],
    automationId: null,
  }
  return { workflow, version }
}

async function createWorkflow(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readLimited<Parameters<typeof addWorkflow>[2]>(context)
  if (body instanceof Response) return body
  const { workflow, version } = addWorkflow(context, person, body)
  workflowArea(context.state).workflows.push(workflow)
  context.state.changed()
  return json(createdBody(workflow, version), 201)
}

/** The next version of a workflow the caller may write, from one source of the workflow's language. */
export function nextVersion(context: Context, person: Person, workflow: WorkflowEntry, body: SourceBody & { message?: string | null }): VersionEntry {
  if (!canChange(person, context.state, workflow.groupId)) refuse(403, 'Forbidden')
  const source = readSource(context, person, body, undefined, workflow.language)
  const number = workflow.versions.length + 1
  const area = workflowArea(context.state)
  return {
    number,
    ...source,
    commit: source.commit ?? null,
    digest: digestOf(source.files.map((file) => file.content).join('\u0000')),
    createdAtMs: context.state.now(),
    createdBy: person.id,
    message: body.message ?? null,
    inspection: inspectSource(source, area.tools.filter((tool) => tool.groupId === workflow.groupId), number),
  }
}

async function createVersion(context: Context): Promise<Response> {
  const person = signedIn(context)
  const workflow = readable(context)
  const body = await readLimited<SourceBody & { message?: string }>(context)
  if (body instanceof Response) return body
  const version = nextVersion(context, person, workflow, body)
  workflow.versions.push(version)
  workflow.updatedAtMs = version.createdAtMs
  context.state.changed()
  return json(createdBody(workflow, version), 201)
}

async function patchWorkflow(context: Context): Promise<Response> {
  const person = signedIn(context)
  const workflow = readable(context)
  if (!canChange(person, context.state, workflow.groupId)) refuse(403, 'Forbidden')
  const body = await readJson<WorkflowPatch>(context)
  if (body.name !== undefined) workflow.name = body.name.trim() || refuse(400, 'a workflow needs a name')
  if (body.description !== undefined) workflow.description = body.description?.trim() || null
  if (body.visibility !== undefined) workflow.visibility = body.visibility === 'public' ? 'public' : 'group'
  workflow.updatedAtMs = context.state.now()
  context.state.changed()
  return json(workflowSummary(context.state, person, workflow))
}

function deleteWorkflow(context: Context): Response {
  const person = signedIn(context)
  const workflow = readable(context)
  if (!canChange(person, context.state, workflow.groupId)) refuse(403, 'Forbidden')
  const area = workflowArea(context.state)
  area.workflows = area.workflows.filter((entry) => entry !== workflow)
  context.state.changed()
  return new Response(null, { status: 204 })
}

async function validateWorkflow(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readLimited<ValidateRequest>(context)
  if (body instanceof Response) return body
  if (!WORKFLOW_LANGUAGES.some((entry) => entry.value === body.language)) refuse(400, 'name the language of the workflow')
  if (body.group_id) {
    requireUlid(body.group_id, 'group_id')
    if (!canWrite(person, context.state, body.group_id)) refuse(403, 'Forbidden')
  }
  const catalog = workflowArea(context.state).tools.filter((tool) => tool.groupId === body.group_id)
  if (body.language === 'uwe') {
    if (!body.uwe_yaml?.trim()) refuse(400, 'the .uwe.yaml text is missing')
    const inspection = inspectComposed(body.uwe_yaml, catalog)
    // The simulation cannot lower to WIR, so it answers none rather than a made-up document.
    return json({ check: inspection.check, graph: inspection.graph, wir: null })
  }
  const named = [body.files?.length, body.git, body.objects].filter(Boolean).length
  if (named > 1) refuse(400, 'name one source: files, git or objects')
  // A Git or bucket source is read by the node itself, as for an import.
  const read = body.git ? fetchRepository(body.git) : body.objects ? bucketFiles(context, person, body.objects) : null
  const files = read?.files ?? body.files ?? []
  if (!files.length) refuse(400, 'the files are missing')
  const entrypoint = read?.entrypoint ?? body.entrypoint ?? (files.length === 1 ? files[0]!.path : refuse(400, 'name the entry file of a workflow with several files'))
  if (!files.some((file) => file.path === entrypoint)) refuse(400, `the entry file ${entrypoint} is not among the files`)
  const inspection = inspectFiles(body.language, files, entrypoint, '1')
  return json({ check: inspection.check, graph: inspection.graph, wir: null })
}

// The stored files of a version, sorted by path, or the one at ?path= (versions.rs get_version_files).
function versionFiles(context: Context): Response {
  const workflow = readable(context)
  const version = versionOf(workflow, context.params.version!)
  const wanted = context.url.searchParams.get('path')
  if (wanted !== null && (!wanted || wanted.startsWith('/') || wanted.split('/').some((part) => part === '..' || part === ''))) refuse(400, `the path ${wanted || '(empty)'} leaves the workflow folder`)
  const stored = wanted === null ? [...version.files].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0)) : [version.files.find((file) => file.path === wanted) ?? refuse(404, 'Not found')]
  const files = stored.map((file) => {
    const base64 = file.encoding === 'base64'
    const size = base64 ? atob(file.content).length : new TextEncoder().encode(file.content).length
    return { path: file.path, content: file.content, encoding: base64 ? 'base64' : 'utf8', executable: false, size_bytes: size }
  })
  return json({ workflow_id: workflow.id, version: String(version.number), entrypoint: version.entrypoint, files })
}

async function readLimited<T>(context: Context): Promise<T | Response> {
  const bytes = await context.request.arrayBuffer()
  if (bytes.byteLength > BODY_LIMIT) return new Response('Failed to buffer the request body: length limit exceeded', { status: 413, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T
  } catch {
    return refuse(400, 'Bad request')
  }
}
