// The node's MCP endpoint for the assistant: JSON-RPC over streamable HTTP, answered as JSON.
// A few node tools, with the node's names and input fields, run against the simulated REST routes.
import { refuse, Refusal } from '../router'
import type { SimState } from '../state'
import type { WorldNode } from '../world'

type Fetcher = (request: Request) => Promise<Response>
type Input = Record<string, unknown>

interface Call {
  state: SimState
  node: WorldNode
  origin: string
  token: string
  handle: Fetcher
}

interface ToolEntry {
  description: string
  properties: Record<string, unknown>
  required?: string[]
  write?: boolean
  run: (call: Call, input: Input) => Promise<unknown>
}

/** A tool's failure in the node's error shape, answered as an `isError` result. */
class ToolFailure extends Error {
  constructor(readonly body: unknown) {
    super('tool failed')
  }
}

const text = (description: string) => ({ type: 'string', description })
const GROUP_ID = text('Bare group ULID. Use `list_groups` to find it.')
const BUCKET = text('Bucket name as the S3 surface uses it. Call `list_buckets` for names.')
const NODE_ID = text('Optional `node_id` from `list_buckets` that holds the bucket; found by its name when omitted.')
const SCRIPT_RUNTIMES: Record<string, { image: string; command: string[]; file: string; type: string }> = {
  'python-uv': { image: 'ghcr.io/astral-sh/uv:python3.13-bookworm-slim', command: ['uv', 'run', '--no-project'], file: 'script.py', type: 'text/x-python' },
  deno: { image: 'denoland/deno:alpine-2.9.3', command: ['deno', 'run', '-A'], file: 'script.ts', type: 'text/typescript' },
  bash: { image: 'bash:5.2', command: ['bash'], file: 'script.sh', type: 'text/x-shellscript' },
}

/** One REST call on the answering node, or on `slug`, the node that holds the bucket it is about. */
async function rest(call: Call, method: string, path: string, body?: unknown, slug = call.node.slug): Promise<any> {
  const headers: Record<string, string> = { Authorization: `Bearer ${call.token}` }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const base = `${call.origin}/__sim/nodes/${slug}/api/v1`
  const response = await call.handle(new Request(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }))
  const answer = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) throw new ToolFailure(answer ?? { error: `Request failed with ${response.status}` })
  return answer
}

const string = (input: Input, name: string): string => {
  const value = input[name]
  if (typeof value !== 'string' || !value.trim()) throw new ToolFailure({ error: `${name} is required`, code: 'Bad request' })
  return value.trim()
}

/** A bucket one of the caller's groups owns, and the node that holds it. */
function memberBucket(call: Call, input: Input) {
  const bucket = call.state.world.buckets.find((entry) => entry.name === string(input, 'bucket'))
  const me = call.state.actor(new Request(call.origin, { headers: { Authorization: `Bearer ${call.token}` } }))!
  const group = bucket && call.state.world.groups.find((entry) => entry.id === bucket.groupId)
  if (!bucket || !group?.members.includes(me.id)) throw new ToolFailure({ error: 'Not found', code: 'Not found' })
  return bucket
}

/** The first moment of the day, the week (from Monday) or the month a time lies in, in UTC. */
function unitStart(ms: number, unit: string): string {
  const at = new Date(ms)
  const day = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), unit === 'month' ? 1 : at.getUTCDate())
  return new Date(unit === 'week' ? day - ((at.getUTCDay() + 6) % 7) * 86_400_000 : day).toISOString().replace('.000Z', 'Z')
}

export const TOOLS: Record<string, ToolEntry> = {
  list_groups: {
    description: 'List the groups the caller belongs to, each with group_id, display_name, and the caller\'s roles in that group.',
    properties: {},
    async run(call) {
      const me = await rest(call, 'GET', '/access/users/me')
      return { groups: me.groups.map((group: any) => ({ group_id: group.group_id, display_name: group.display_name, roles: group.roles.map(({ role_id, name, permissions }: any) => ({ role_id, name, permissions: permissions ?? {} })) })) }
    },
  },
  list_buckets: {
    description: 'List the buckets across the realm that the caller may read, each with its name, owning group and node.',
    properties: { cursor: text('Opaque continuation token from the `next_cursor` of a previous answer.') },
    async run(call, input) {
      const cursor = typeof input.cursor === 'string' ? `&cursor=${encodeURIComponent(input.cursor)}` : ''
      const page = await rest(call, 'GET', `/search/buckets?limit=50${cursor}`)
      const buckets = page.hits.map(({ bucket, group_id, node_id, created_at }: any) => ({ bucket, group_id, node_id, created_at }))
      return { buckets, next_cursor: page.next_cursor ?? null, nodes_failed: page.nodes_failed ?? 0 }
    },
  },
  list_objects: {
    description: 'List objects in one bucket, each with key, size, etag, last_modified and content_type.',
    properties: { bucket: BUCKET, prefix: text('Optional key prefix filter.'), cursor: text('Opaque continuation token.'), limit: { type: 'integer', description: 'Defaults to 100, clamped to 1 to 200.' } },
    required: ['bucket'],
    async run(call, input) {
      const bucket = memberBucket(call, input)
      const limit = Math.min(200, Math.max(1, Number(input.limit) || 100))
      const page = call.state.store.list(bucket, typeof input.prefix === 'string' ? input.prefix : '', '', typeof input.cursor === 'string' ? input.cursor : '', limit)
      const objects = page.objects.map((entry) => ({ key: entry.key, size: entry.size, etag: entry.etag, last_modified: new Date(entry.lastModifiedMs).toISOString(), content_type: entry.contentType, reference: false }))
      return { bucket: bucket.name, objects, next_cursor: page.truncated ? page.nextToken : null, node_id: call.state.node(bucket.nodeSlug).id }
    },
  },
  get_bucket_usage: {
    description: 'Read one bucket\'s stored inventory: current objects, versions, delete markers, open multipart uploads, logical and referenced bytes, and whether the counters are complete.',
    properties: { bucket: BUCKET, node_id: NODE_ID },
    required: ['bucket'],
    run(call, input) {
      const bucket = memberBucket(call, input)
      return rest(call, 'GET', `/data/buckets/${encodeURIComponent(bucket.name)}/usage`, undefined, bucket.nodeSlug)
    },
  },
  aggregate_objects: {
    description: 'Count objects and bytes per calendar bucket over one bucket and optional key prefix. Objects are bucketed by their last modification in UTC, with weeks starting Monday.',
    properties: { bucket: BUCKET, prefix: text('Optional key prefix filter.'), bucket_by: { type: 'string', enum: ['day', 'week', 'month'] }, node_id: NODE_ID },
    required: ['bucket', 'bucket_by'],
    async run(call, input) {
      const bucket = memberBucket(call, input)
      const unit = string(input, 'bucket_by')
      if (!['day', 'week', 'month'].includes(unit)) throw new ToolFailure({ error: 'bucket_by must be day, week or month', code: 'Bad request' })
      const prefix = typeof input.prefix === 'string' ? input.prefix : ''
      const { objects } = call.state.store.list(bucket, prefix, '', '', 50_000)
      const found = new Map<string, { start: string; count: number; bytes: number }>()
      for (const entry of objects) {
        const start = unitStart(entry.lastModifiedMs, unit)
        const sum = found.get(start) ?? { start, count: 0, bytes: 0 }
        found.set(start, { start, count: sum.count + 1, bytes: sum.bytes + entry.size })
      }
      const buckets = [...found.values()].sort((left, right) => (left.start < right.start ? -1 : 1))
      return { bucket: bucket.name, prefix: prefix || null, bucket_by: unit, buckets, total_count: objects.length, total_bytes: objects.reduce((sum, entry) => sum + entry.size, 0), scanned: objects.length, truncated: false, node_id: call.state.node(bucket.nodeSlug).id }
    },
  },
  get_group_usage: {
    description: 'Read one group\'s storage usage on this node next to its realm-wide totals, its dataset, Profile, and process-run counts, and its quota status.',
    properties: { group_id: GROUP_ID },
    required: ['group_id'],
    run: (call, input) => rest(call, 'GET', `/access/groups/${encodeURIComponent(string(input, 'group_id'))}/usage`),
  },
  search_datasets: {
    description: 'Search visible dataset metadata by free text, exact conformance IRI, and group, returning ranked hits with document_id, title, and subject_types.',
    properties: { q: text('Free text.'), conforms_to: text('Exact profile IRI.'), group_id: GROUP_ID, limit: { type: 'integer' } },
    run(call, input) {
      const query = new URLSearchParams()
      for (const name of ['q', 'conforms_to', 'group_id', 'limit']) if (input[name] !== undefined) query.set(name, String(input[name]))
      return rest(call, 'GET', `/metadata/search?${query}`)
    },
  },
  get_dataset: {
    description: 'Read one metadata document and return its raw accepted RO-Crate revision with the projection state.',
    properties: { id: text('The document\'s bare 26-character ULID.') },
    required: ['id'],
    run: (call, input) => rest(call, 'GET', `/metadata/${encodeURIComponent(string(input, 'id'))}/rocrate?view=raw`),
  },
  list_workflows: {
    description: 'List the workflows the caller may run, newest first, with id, name, language, group, and newest version.',
    properties: { group_id: GROUP_ID, q: text('Optional words of the workflow\'s name or description.'), cursor: text('Opaque continuation token.') },
    run(call, input) {
      const query = new URLSearchParams()
      for (const name of ['group_id', 'q', 'cursor']) if (typeof input[name] === 'string') query.set(name, input[name] as string)
      return rest(call, 'GET', `/compute/workflows?${query}`)
    },
  },
  inspect_workflow: {
    description: 'Inspect one workflow version before running it: its sources and form, the check with its diagnostics, and its step graph.',
    properties: { workflow_id: text('The workflow\'s bare 26-character ULID, from `list_workflows`.'), version: text('The version number as text, like "1".') },
    required: ['workflow_id', 'version'],
    async run(call, input) {
      const path = `/compute/workflows/${encodeURIComponent(string(input, 'workflow_id'))}/versions/${encodeURIComponent(string(input, 'version'))}`
      const [version, check, graph] = await Promise.all([rest(call, 'GET', path), rest(call, 'GET', `${path}/check`), rest(call, 'GET', `${path}/graph`)])
      return { version, check, graph }
    },
  },
  search: {
    description: 'Search across documents, buckets, groups, and users in one call and return the matching sections.',
    properties: { q: text('Search text of at least two characters.'), kind: { type: 'string', enum: ['documents', 'buckets', 'groups', 'users'] } },
    required: ['q'],
    async run(call, input) {
      const q = string(input, 'q')
      if (q.length < 2) throw new ToolFailure({ error: 'q must have at least two characters', code: 'Bad request' })
      const types = typeof input.kind === 'string' ? input.kind : 'documents,buckets,groups,users'
      return { results: await rest(call, 'GET', `/search?q=${encodeURIComponent(q)}&types=${types}&limit=10`) }
    },
  },
  list_jobs: {
    description: 'List the caller\'s own jobs on this node, newest first, with optional group, state, and limit filters.',
    properties: { group_id: GROUP_ID, state: text('Optional filter on the job state, such as `failed`.'), limit: { type: 'integer', description: 'Defaults to 50, capped at 200.' } },
    async run(call, input) {
      const query = new URLSearchParams({ limit: String(Math.min(200, Number(input.limit) || 50)) })
      if (typeof input.state === 'string') query.set('state', input.state)
      const page = await rest(call, 'GET', `/compute/jobs?${query}`)
      const jobs = typeof input.group_id === 'string' ? page.jobs.filter((job: any) => job.group_id === input.group_id) : page.jobs
      return { ...page, jobs }
    },
  },
  get_job: {
    description: 'Read one owned job by id: state, timestamps, progress, result, and the stdout and stderr tails the result carries.',
    properties: { id: text('The job\'s bare 26-character ULID.') },
    required: ['id'],
    run: (call, input) => rest(call, 'GET', `/compute/jobs/${encodeURIComponent(string(input, 'id'))}`),
  },
  create_dataset: {
    description: 'Create a new metadata document from an RO-Crate and return the accepted registry summary, including the new document_id.',
    properties: { group_id: GROUP_ID, path: text('Metadata document path inside the group.'), rocrate: { type: 'object', description: 'One RO-Crate JSON-LD object.' }, public: { type: 'boolean' } },
    required: ['group_id', 'path', 'rocrate'],
    write: true,
    run: (call, input) => rest(call, 'POST', '/metadata', { group_id: input.group_id, path: input.path, rocrate: input.rocrate, public: input.public === true }),
  },
  write_object: {
    description: 'Write at most 1 MiB of UTF-8 text to one object and return the bucket, key, new version_id, size, and content type.',
    properties: { bucket: BUCKET, key: text('Object key inside the bucket, relative, with no leading slash.'), text: text('The full UTF-8 body to store.'), content_type: text('MIME type, defaults to text/plain.') },
    required: ['bucket', 'key', 'text'],
    write: true,
    async run(call, input) {
      return writeText(call, string(input, 'bucket'), string(input, 'key'), typeof input.text === 'string' ? input.text : '', typeof input.content_type === 'string' ? input.content_type : 'text/plain; charset=utf-8')
    },
  },
  run_script: {
    description: 'Stage one script into an existing bucket and submit it as a container job, returning job_id and the state at accept.',
    properties: { group_id: GROUP_ID, name: text('Short human name for the run.'), bucket: BUCKET, runtime: { type: 'string', enum: Object.keys(SCRIPT_RUNTIMES) }, script: text('Full source text of the script.'), inputs: { type: 'array', items: { type: 'object' } } },
    required: ['group_id', 'bucket', 'runtime', 'script'],
    write: true,
    async run(call, input) {
      const runtime = SCRIPT_RUNTIMES[string(input, 'runtime')] ?? refuse(400, `runtime must be one of ${Object.keys(SCRIPT_RUNTIMES).join(', ')}`)
      const bucket = string(input, 'bucket')
      const key = `.aruna/scripts/${call.state.nextId('script')}/${runtime.file}`
      await writeText(call, bucket, key, string(input, 'script'), runtime.type)
      const extra = Array.isArray(input.inputs) ? (input.inputs as Input[]) : []
      return rest(call, 'POST', '/compute/jobs', {
        group_id: string(input, 'group_id'),
        ...(typeof input.name === 'string' ? { name: input.name } : {}),
        image: runtime.image,
        command: [...runtime.command, `/work/${runtime.file}`],
        workdir: '/work',
        workspace: { mode: 'existing', bucket },
        inputs: [{ bucket, key, dest_key: runtime.file, container_path: `/work/${runtime.file}`, mode: 'snapshot' }, ...extra],
        outputs: [],
        env: {},
        tags: {},
      })
    },
  },
}

// The automation tools of the node's catalog (frontends/api/src/mcp/automations.rs), over the same routes.
const AUTOMATION_ID = text('26-character ULID of the automation.')
const REVISION = { type: 'number', description: 'Current revision number for optimistic concurrency control.' }
const automationPath = (input: Input, tail = '') => `/compute/automations/${encodeURIComponent(string(input, 'automation_id'))}${tail}`
const revision = (input: Input) => (typeof input.expected_revision === 'number' ? { expected_revision: input.expected_revision } : {})
Object.assign(TOOLS, {
  automation_create: {
    description: 'Create a draft workflow automation in a group. Draft automations never run until a human group admin approves them.',
    properties: { group_id: GROUP_ID, name: text('Human-readable automation name (1 to 120 characters).'), description: text('Optional plain-text description of what the automation does.'), spec: { type: 'object', description: 'Automation spec JSON object with `triggers`, `stages` (up to 16) and `scope`.' } },
    required: ['group_id', 'name', 'spec'],
    write: true,
    run: (call, input) => rest(call, 'POST', '/compute/automations', { group_id: string(input, 'group_id'), name: string(input, 'name'), description: typeof input.description === 'string' ? input.description : '', spec: input.spec }),
  },
  automation_update: {
    description: 'Update a workflow automation using optimistic expected_revision. Widening changes on an active automation are staged as pending until a human group admin approves them.',
    properties: { automation_id: AUTOMATION_ID, expected_revision: REVISION, name: text('Optional replacement name.'), description: text('Optional replacement description.'), spec: { type: 'object', description: 'Optional replacement spec JSON object.' } },
    required: ['automation_id', 'expected_revision'],
    write: true,
    run: (call, input) => rest(call, 'PATCH', automationPath(input), { ...revision(input), ...(typeof input.name === 'string' ? { name: input.name } : {}), ...(typeof input.description === 'string' ? { description: input.description } : {}), ...(input.spec ? { spec: input.spec } : {}) }),
  },
  automation_get: {
    description: 'Read a workflow automation record including its active spec, pending change and approval state.',
    properties: { automation_id: AUTOMATION_ID },
    required: ['automation_id'],
    run: (call, input) => rest(call, 'GET', automationPath(input)),
  },
  automation_check: {
    description: 'Dry-run check a workflow automation\'s DAG, scope, workflow values, copy destination previews and sandbox requirements without side effects.',
    properties: { automation_id: AUTOMATION_ID, sample_values: { type: 'object', description: 'Optional sample trigger values.' } },
    required: ['automation_id'],
    run: (call, input) => rest(call, 'POST', automationPath(input, '/check'), input.sample_values ? { sample_values: input.sample_values } : {}),
  },
  automation_request_approval: {
    description: 'Submit a draft or pending workflow automation change for human group admin approval. Agents cannot approve automations.',
    properties: { automation_id: AUTOMATION_ID, expected_revision: REVISION },
    required: ['automation_id'],
    write: true,
    run: (call, input) => rest(call, 'POST', automationPath(input, '/request-approval'), revision(input)),
  },
  automation_pause: {
    description: 'Pause an active workflow automation so new matched events are kept without starting runs.',
    properties: { automation_id: AUTOMATION_ID, expected_revision: REVISION },
    required: ['automation_id'],
    write: true,
    run: (call, input) => rest(call, 'POST', automationPath(input, '/pause'), revision(input)),
  },
} satisfies Record<string, ToolEntry>)

/** The node's text write: membership, the holding node and a valid key, then one new version. */
function writeText(call: Call, name: string, key: string, body: string, type: string) {
  const { state } = call
  const me = state.actor(new Request(call.origin, { headers: { Authorization: `Bearer ${call.token}` } }))!
  const bucket = state.world.buckets.find((entry) => entry.name === name)
  const group = bucket && state.world.groups.find((entry) => entry.id === bucket.groupId)
  if (!bucket || !group?.members.includes(me.id)) throw new ToolFailure({ error: 'Not found', code: 'Not found' })
  if (key.startsWith('/') || key.split('/').includes('..') || /\p{Cc}/u.test(key)) throw new ToolFailure({ error: 'key is not a valid object key', code: 'Bad request' })
  const bytes = new TextEncoder().encode(body)
  if (bytes.length > 1024 * 1024) throw new ToolFailure({ error: 'text is larger than 1048576 bytes', code: 'Bad request' })
  const version = state.store.put(bucket, key, bytes, type, me.id)
  state.changed()
  return { bucket: bucket.name, key, version_id: version.versionId, size: version.size, content_type: type, node_id: state.node(bucket.nodeSlug).id }
}

function descriptors() {
  return Object.entries(TOOLS).map(([name, tool]) => ({
    name,
    description: tool.description,
    inputSchema: { type: 'object', properties: tool.properties, ...(tool.required ? { required: tool.required } : {}) },
    annotations: { readOnlyHint: !tool.write, destructiveHint: false },
  }))
}

async function callTool(call: Call, name: string, input: Input) {
  const tool = TOOLS[name]
  if (!tool) return { content: [{ type: 'text', text: `Unknown tool ${name}` }], isError: true }
  try {
    const output = await tool.run(call, input ?? {})
    return { content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output }
  } catch (error) {
    const body = error instanceof ToolFailure ? error.body : error instanceof Refusal ? { error: error.message, code: error.code } : { error: String(error) }
    return { content: [{ type: 'text', text: JSON.stringify(body) }], isError: true }
  }
}

interface RpcMessage {
  jsonrpc: '2.0'
  id?: string | number
  method?: string
  params?: any
}

async function answer(call: Call, message: RpcMessage): Promise<unknown> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: message.id, result })
  if (message.method === 'initialize') {
    const version = typeof message.params?.protocolVersion === 'string' ? message.params.protocolVersion : '2025-06-18'
    return reply({ protocolVersion: version, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'aruna-simulated-node', version: '1' } })
  }
  if (message.method === 'ping') return reply({})
  if (message.method === 'tools/list') return reply({ tools: descriptors() })
  if (message.method === 'tools/call') return reply(await callTool(call, String(message.params?.name ?? ''), message.params?.arguments ?? {}))
  return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } }
}

/** One POST of the streamable HTTP transport; notifications get 202, requests one JSON answer. */
export async function handleMcp(state: SimState, node: WorldNode, request: Request, handle: Fetcher): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
  const header = request.headers.get('Authorization') ?? ''
  try {
    if (!state.actor(request)) return Response.json({ error: 'Not authorized', code: 'Not authorized' }, { status: 401 })
  } catch {
    return Response.json({ error: 'Not authorized', code: 'Not authorized' }, { status: 401 })
  }
  const call: Call = { state, node, origin: new URL(request.url).origin, token: header.slice(7).trim(), handle }
  let body: RpcMessage | RpcMessage[]
  try {
    body = await request.json()
  } catch {
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 })
  }
  const messages = Array.isArray(body) ? body : [body]
  const requests = messages.filter((message) => message.id !== undefined && message.method)
  if (!requests.length) return new Response(null, { status: 202 })
  const answers = await Promise.all(requests.map((message) => answer(call, message)))
  return Response.json(Array.isArray(body) ? answers : answers[0])
}
