// Turns a native or a TES submission into a simulated job, with the plan a new run follows.
import type { SubmitExecutionRequest } from '../../src/lib/jobs'
import type { TesTask } from '../../src/lib/tes'
import type { Context } from '../context'
import { hashParts } from '../random'
import { refuse } from '../router'
import type { Person } from '../world'
import { openSession, printedText } from './kernel'
import { transferOf, type JobSpec, type Plan, type SimJob } from './model'
import { computeArea } from './store'

export const GROUP_TAG = 'aruna-engine.org/group'
export const WORKFLOW_TAG = 'aruna-engine.org/workflow-run'
const SESSION_TAG = 'aruna-engine.org/session'
const RUNTIME_TAG = 'aruna-engine.org/session-runtime'
const DERIVED_TAGS = ['job-id', 'logical-state', 'executor-kind', 'estimated-transfer-bytes', 'node-id', 'waiting-for'].map((name) => `aruna-engine.org/${name}`)
const EXECUTOR_SLUG = 'n3'

/** The node's session catalog (core compute/runtimes.rs). */
const RUNTIMES: Record<string, { image: string; env: Record<string, string> }> = {
  'python-notebook': { image: 'ghcr.io/arunaengine/aruna-session-python:0.2.0', env: { PYTHONUNBUFFERED: '1' } },
  'deno-notebook': { image: 'ghcr.io/arunaengine/aruna-session-deno:0.1.0', env: { DENO_DIR: '.deno-cache' } },
}

/** The group a run is for; the caller needs WRITE on its data, which the viewer role lacks. */
function writableGroup(context: Context, person: Person, groupId: string | undefined): string {
  if (!groupId) refuse(400, `a \`${GROUP_TAG}\` tag is required for bearer authentication`)
  const group = context.state.world.groups.find((entry) => entry.id === groupId) ?? refuse(403, 'Forbidden')
  context.state.requireWriter(person, group)
  return group.id
}

function replay(context: Context, person: Person, key: string | undefined): SimJob | null {
  if (!key) return null
  return computeArea(context.state).jobs.find((job) => job.userId === person.id && job.idempotencyKey === key && !job.deleted) ?? null
}

export function tesSubmit(context: Context, person: Person, task: TesTask): { job: SimJob; created: boolean } {
  const tags = task.tags ?? {}
  const groupId = writableGroup(context, person, tags[GROUP_TAG])
  if (task.id || task.state || task.logs?.length || task.creation_time) refuse(400, 'task id, state, logs, and creation_time are read-only')
  const reserved = Object.keys(tags).find((key) => DERIVED_TAGS.includes(key))
  if (reserved) refuse(400, `tag \`${reserved}\` is derived at read time and read-only`, 'reserved_tag')
  if (tags['aruna-engine.org/target'] === 'local') refuse(400, '`aruna-engine.org/target` `local` is served by a user device only')
  const executors = task.executors ?? []
  if (executors.length !== 1) refuse(400, executors.length ? 'multiple executors are not supported; this facade runs a single executor per task' : 'a task requires exactly one executor')
  const [executor] = executors
  if (!executor!.image?.trim()) refuse(400, 'executor image is required')
  if (!executor!.command?.length) refuse(400, 'executor command is required')
  const known = replay(context, person, tags['aruna-engine.org/idempotency-key'])
  if (known) return { job: known, created: false }
  for (const output of task.outputs ?? []) outputBucket(context, output.url)
  const spec: JobSpec = {
    ...(task.name ? { name: task.name } : {}),
    ...(task.description ? { description: task.description } : {}),
    image: executor!.image,
    command: executor!.command,
    env: executor!.env ?? {},
    tags: { ...tags },
    workdir: executor!.workdir ?? null,
    resources: { ...(task.resources?.cpu_cores ? { cpu_cores: task.resources.cpu_cores } : {}), ...(task.resources?.ram_gb ? { ram_gb: task.resources.ram_gb } : {}), ...(task.resources?.disk_gb ? { disk_gb: task.resources.disk_gb } : {}) },
    inputs: (task.inputs ?? []).map(({ type: _type, ...input }) => input),
    outputs: (task.outputs ?? []).map(({ type: _type, ...output }) => output),
  }
  const job = admit(context, person, groupId, spec, tags['aruna-engine.org/idempotency-key'])
  return { job, created: true }
}

export function nativeSubmit(context: Context, person: Person, request: SubmitExecutionRequest): { job: SimJob; created: boolean } {
  const groupId = writableGroup(context, person, request.group_id?.trim())
  const local = request.target === 'local'
  if (local && context.node.kind !== 'user') refuse(400, 'target `local` is served by a user device only')
  const tags = { ...(request.tags ?? {}) }
  const session = tags[SESSION_TAG] === 'notebook'
  if (session && !request.runtime) refuse(400, 'a session job needs a `runtime`')
  if (request.runtime && !session) refuse(400, '`runtime` is refused outside a session job')
  const runtime = request.runtime ? RUNTIMES[request.runtime] ?? refuse(400, `unknown session runtime \`${request.runtime}\``) : null
  if (runtime && (request.image || request.command?.length || request.entrypoint?.length)) refuse(400, 'a session job leaves image, entrypoint and command empty')
  if (!runtime && !request.image?.trim()) refuse(400, 'image is required')
  const workspace = request.workspace?.mode === 'existing' ? { mode: 'existing' as const, bucket: request.workspace.bucket ?? refuse(400, 'workspace mode `existing` needs a bucket') } : { mode: 'none' as const }
  if (workspace.mode === 'existing') {
    const bucket = context.state.world.buckets.find((entry) => entry.name === workspace.bucket) ?? refuse(404, 'Not found')
    if (bucket.groupId !== groupId) refuse(400, 'the workspace bucket belongs to another group')
  }
  if (session && workspace.mode !== 'existing') refuse(400, 'a session job works in an existing workspace bucket')
  const known = replay(context, person, request.idempotency_key)
  if (known) return { job: known, created: false }
  if (runtime) tags[RUNTIME_TAG] = request.runtime!
  const spec: JobSpec = {
    ...(request.name ? { name: request.name } : {}),
    ...(request.description ? { description: request.description } : {}),
    image: runtime?.image ?? request.image,
    command: runtime ? ['/opt/aruna/session-start'] : [...(request.entrypoint ?? []), ...request.command],
    env: { ...(runtime?.env ?? {}), ...request.env },
    tags: { [GROUP_TAG]: groupId, ...tags },
    workdir: runtime ? '/work' : request.workdir,
    resources: { ...(request.cpu_cores ? { cpu_cores: request.cpu_cores } : {}), ...(request.ram_bytes ? { ram_gb: request.ram_bytes / 1e9 } : {}) },
    inputs: request.inputs.map((input) => ({ name: input.dest_key, url: `s3://${input.bucket}/${input.key}`, path: input.container_path ?? `/inputs/${input.dest_key}` })),
    outputs: request.outputs.map((output) => ({ name: output.dest_key, url: `s3://${output.bucket ?? workspace.bucket}/${output.dest_key}`, path: output.container_path })),
  }
  const job = admit(context, person, groupId, spec, request.idempotency_key, workspace, local ? context.node.slug : EXECUTOR_SLUG)
  if (runtime) {
    const area = computeArea(context.state)
    job.runtime = request.runtime
    job.plan = { queueMs: 1_500, prepareMs: 2_500, runMs: 0, fate: 'succeeded', exitCode: 0, stdout: '', stderr: '' }
    const idle = Math.min(request.session_idle_after_ms ?? Infinity, area.config.session_idle_after_ms)
    const mount = { prefix: request.session_mount?.prefix ?? 'data/', path: request.session_mount?.path ?? '/work/data' }
    const record = openSession(job, idle, mount)
    job.plan.runMs = idle
    area.sessions.set(job.id, record)
  }
  return { job, created: true }
}

function outputBucket(context: Context, url: string) {
  const name = /^s3:\/\/([^/]+)\//.exec(url)?.[1]
  if (name && !context.state.world.buckets.some((bucket) => bucket.name === name)) refuse(400, `output bucket \`${name}\` does not exist`)
}

function admit(context: Context, person: Person, groupId: string, spec: JobSpec, key: string | undefined, workspace: SimJob['workspace'] = { mode: 'none' }, executor = EXECUTOR_SLUG): SimJob {
  const { state } = context
  const area = computeArea(state)
  const id = state.nextId('job')
  const job: SimJob = {
    id,
    kind: 'execution',
    userId: person.id,
    groupId,
    home: context.node.slug,
    executor,
    submittedMs: state.now(),
    plan: runPlan(context, id, spec),
    cancelMs: null,
    deleted: false,
    spec,
    workspace,
    progress: { unit: 'phases' },
    transfer: transferOf(spec.inputs, state.world, executor, sizeIn(context)),
    written: null,
  }
  if (key) job.idempotencyKey = key
  // A drained executor takes no new work; the run waits until the drain ends.
  if (area.draining.has(executor)) job.plan.queueMs = Infinity
  area.jobs.unshift(job)
  state.changed()
  return job
}

const FAILS = /\braise\b|sys\.exit\(\s*[1-9]|\bexit\s+[1-9]|process\.exit\(\s*[1-9]|Deno\.exit\(\s*[1-9]|\bstop\(/

/** A new run takes a few seconds; it fails when its command or a script it reads says so. */
function runPlan(context: Context, id: string, spec: JobSpec): Plan {
  const scripts = spec.inputs.map((input) => scriptText(context, input.url ?? '')).join('\n')
  const text = `${spec.command.join(' ')}\n${scripts}`
  const runMs = 12_000 + (hashParts(id) % 12_000)
  const printed = printedText(scripts, /deno|node/.test(spec.image))
  const stamp = (lines: string[], fromMs: number) => lines.map((line, index) => `${new Date(fromMs + index * 900).toISOString()} ${line}`).join('\n') + '\n'
  const startMs = context.state.now() + 3_000 + 4_000
  const head = [`Pulled ${spec.image}`, `Staged ${spec.inputs.length} input${spec.inputs.length === 1 ? '' : 's'}`, ...printed]
  if (FAILS.test(text)) {
    return {
      queueMs: 3_000, prepareMs: 4_000, runMs, fate: 'failed', exitCode: 1,
      stdout: stamp(head, startMs),
      stderr: stamp(['Traceback (most recent call last):', '  File "/inputs/script.py", line 3, in <module>', 'RuntimeError: the script stopped with an error'], startMs + runMs - 3_000),
      error: { message: 'The container exited with code 1.', kind: 'permanent' },
    }
  }
  const tail = spec.outputs.map((output) => `Wrote ${output.path}`)
  // Outputs are written as the run ends, so a run stopped early never says it wrote them.
  const stdout = stamp(head, startMs) + (tail.length ? stamp(tail, startMs + runMs - tail.length * 900) : '')
  return { queueMs: 3_000, prepareMs: 4_000, runMs, fate: 'succeeded', exitCode: 0, stdout, stderr: '' }
}

/** A small script the portal uploaded, read back from the store; generated files say nothing. */
function scriptText(context: Context, url: string): string {
  const s3 = /^s3:\/\/([^/]+)\/(.+)$/.exec(url)
  const arn = /^arn:aruna:[^:]+:[^:]+:s3\/([^/]+)\/(.+)@([0-9A-Z]{26})$/.exec(url)
  const [bucketName, rawKey, versionId] = s3 ? [s3[1], s3[2], undefined] : arn ? [arn[1], arn[2], arn[3]] : []
  const bucket = context.state.world.buckets.find((entry) => entry.name === bucketName)
  if (!bucket || !rawKey) return ''
  let key = rawKey
  try {
    key = rawKey.split('/').map(decodeURIComponent).join('/')
  } catch {
    return ''
  }
  const version = context.state.store.head(bucket, key, versionId)
  if (!version?.body || version.body.length > 65_536) return ''
  return new TextDecoder().decode(version.body)
}

/** The stored size of a version, for the transfer estimate; null when it is not known. */
export function sizeIn(context: Pick<Context, 'state'>) {
  return (bucketName: string, key: string, version?: string): number | null => {
    const bucket = context.state.world.buckets.find((entry) => entry.name === bucketName)
    const found = bucket ? context.state.store.head(bucket, key, version) : null
    return found && !found.deleteMarker ? found.size : null
  }
}
