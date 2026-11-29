// The workflow run routes: plan, start, list, read, cancel, resume, repeat, delete, tasks, logs and events.
// Each node answers the runs it coordinates and the copies it holds of runs other nodes coordinate.
import type { WorkflowRunRequest, WorkflowRunSnapshot } from '../../src/lib/api/workflows'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { Person } from '../world'
import { deliver, nextChange, runEvents, taskLog } from './events'
import { admitRun, checkRequest, planRun } from './launch'
import { isActive, runBody, runState, stepSummaries, taskBody, tasksAt, type RunEntry } from './runs'
import { canChange, workflowArea } from './store'

const KEEP_ALIVE_MS = 20_000

export const runRoutes: Record<string, Handler> = {
  'POST /compute/workflow-runs/plan': async (context) => {
    const person = signedIn(context)
    return json(planRun(context.state, checkRequest(context, person, await readJson<WorkflowRunRequest>(context), false)))
  },
  'POST /compute/workflow-runs': startRun,
  'GET /compute/workflow-runs': listRuns,
  'GET /compute/workflow-runs/{run_id}': (context) => {
    const { person, run } = heldRun(context)
    return json(snapshot(context, person, run))
  },
  'DELETE /compute/workflow-runs/{run_id}': (context) => {
    const { run } = writableRun(context)
    if (isActive(runState(run, context.state.now()))) refuse(409, 'the run has not ended')
    const area = workflowArea(context.state)
    area.runs = area.runs.filter((entry) => entry !== run)
    context.state.changed()
    return new Response(null, { status: 204 })
  },
  'GET /compute/workflow-runs/{run_id}/graph': (context) => {
    const { run } = heldRun(context)
    const workflow = workflowArea(context.state).workflows.find((entry) => entry.id === run.workflowId)
    const version = workflow?.versions.find((entry) => entry.number === run.version) ?? refuse(503, 'No workflow coordinator answered')
    return json(version.inspection.graph)
  },
  'GET /compute/workflow-runs/{run_id}/origin': (context) => {
    const { run } = heldRun(context)
    deliver(context.state, run, context.state.now())
    const first = run.delivered?.find((file) => file.bucket && file.key && file.version_id) ?? refuse(404, 'Not found')
    return json({ bucket: first.bucket, key: first.key, version_id: first.version_id })
  },
  'POST /compute/workflow-runs/{run_id}/cancel': (context) => {
    const { person, run } = writableRun(context)
    const now = context.state.now()
    if (!isActive(runState(run, now)) || run.cancelAtMs !== null) refuse(409, 'the run already ended')
    run.cancelAtMs = now
    context.state.changed()
    return json(runBody(context.state, run, now, context.node.slug, canChange(person, context.state, run.groupId)), 202)
  },
  'POST /compute/workflow-runs/{run_id}/resume': (context) => followUp(context, 'resume'),
  'POST /compute/workflow-runs/{run_id}/repeat': (context) => followUp(context, 'repeat'),
  'GET /compute/workflow-runs/{run_id}/tasks': (context) => {
    const { run } = heldRun(context)
    const now = context.state.now()
    deliver(context.state, run, now)
    const step = context.url.searchParams.get('step')
    const wanted = context.url.searchParams.get('state')
    const items = tasksAt(run, now).filter((task) => (!step || task.step === step) && (!wanted || task.state === wanted)).map((task) => taskBody(context.state, run, task))
    const limit = Math.min(500, Math.max(1, Number(context.url.searchParams.get('limit')) || 50))
    const offset = Math.max(0, Number(context.url.searchParams.get('cursor')) || 0)
    return json({ items: items.slice(offset, offset + limit), next_cursor: offset + limit < items.length ? String(offset + limit) : null, total: items.length })
  },
  'GET /compute/workflow-runs/{run_id}/tasks/{task_id}': (context) => {
    const { run } = heldRun(context)
    deliver(context.state, run, context.state.now())
    const task = tasksAt(run, context.state.now()).find((entry) => entry.taskId === context.params.task_id) ?? refuse(404, 'Not found')
    return json(taskBody(context.state, run, task))
  },
  'GET /compute/workflow-runs/{run_id}/tasks/{task_id}/logs': (context) => {
    const { run } = heldRun(context)
    const stream = context.url.searchParams.get('stream') ?? 'stdout'
    if (stream !== 'stdout' && stream !== 'stderr') refuse(400, 'the stream is stdout or stderr')
    const now = context.state.now()
    const task = tasksAt(run, now).find((entry) => entry.taskId === context.params.task_id) ?? refuse(404, 'Not found')
    return json(taskLog(run, task, stream, Math.max(0, Number(context.url.searchParams.get('offset')) || 0), now))
  },
  'GET /compute/workflow-runs/{run_id}/events': runStream,
}

/** The run this node holds, for a member of its group; any other is not found. */
export function heldRun(context: Context, id = context.params.run_id!): { person: Person; run: RunEntry } {
  const person = signedIn(context)
  const run = workflowArea(context.state).runs.find((entry) => entry.id === id)
  if (!run || (run.nodeSlug !== context.node.slug && !run.copies.includes(context.node.slug))) refuse(404, 'Not found')
  if (!context.state.group(run.groupId).members.includes(person.id)) refuse(404, 'Not found')
  return { person, run }
}

function writableRun(context: Context): { person: Person; run: RunEntry } {
  const held = heldRun(context)
  if (!canChange(held.person, context.state, held.run.groupId)) refuse(403, 'Forbidden')
  return held
}

export function snapshot(context: Context, person: Person, run: RunEntry): WorkflowRunSnapshot {
  const { state } = context
  const now = state.now()
  deliver(state, run, now)
  return {
    ...runBody(state, run, now, context.node.slug, canChange(person, state, run.groupId)),
    steps: stepSummaries(state, run, now),
    values: run.values,
    inputs: run.inputs,
    outputs: run.delivered ?? [],
    output: run.output,
    // A crate becomes a group dataset on the node; the simulation keeps none, so its id stays unknown.
    provenance: run.crate ? { document_id: null, status: null } : null,
    last_event_id: runEvents(state, run, now, context.node.slug).length,
  }
}

async function startRun(context: Context): Promise<Response> {
  const person = signedIn(context)
  const key = context.request.headers.get('Idempotency-Key')
  if (key !== null && (!key || new TextEncoder().encode(key).length > 256)) refuse(400, 'the Idempotency-Key header must hold 1 to 256 bytes')
  const text = await context.request.text()
  let body: WorkflowRunRequest
  try {
    body = JSON.parse(text) as WorkflowRunRequest
  } catch {
    refuse(400, 'Bad request')
  }
  const area = workflowArea(context.state)
  const scope = key ? `${context.node.slug}/${person.id}/${key}` : null
  const earlier = scope ? area.starts.get(scope) : undefined
  if (earlier) {
    if (earlier.request !== text) refuse(409, 'the Idempotency-Key started another run')
    const run = area.runs.find((entry) => entry.id === earlier.runId) ?? refuse(404, 'Not found')
    return json(runBody(context.state, run, context.state.now(), context.node.slug, true), 202)
  }
  const checked = checkRequest(context, person, body, true)
  const plan = planRun(context.state, checked)
  if (!plan.tasks.length) refuse(400, plan.diagnostics.map((entry) => entry.message).join('; ') || 'the workflow has no steps to run')
  const run = admitRun(context, person, checked, plan)
  area.runs.push(run)
  if (scope) area.starts.set(scope, { runId: run.id, request: text })
  context.state.changed()
  return json(runBody(context.state, run, context.state.now(), context.node.slug, true), 202)
}

function listRuns(context: Context): Response {
  const person = signedIn(context)
  const query = context.url.searchParams
  const now = context.state.now()
  for (const name of ['group_id', 'workflow_id', 'automation_id', 'firing_id', 'cursor']) {
    const value = query.get(name)
    if (value && !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(value)) refuse(400, `${name} is not a ULID`)
  }
  const wanted = query.get('state')
  if (wanted && !['queued', 'planning', 'running', 'succeeded', 'failed', 'cancelling', 'cancelled', 'unknown'].includes(wanted)) refuse(400, `${wanted} is no run state`)
  const cursor = query.get('cursor')
  const all = workflowArea(context.state).runs
    .filter((run) => run.nodeSlug === context.node.slug || run.copies.includes(context.node.slug))
    .filter((run) => context.state.group(run.groupId).members.includes(person.id))
    .filter((run) => (!query.get('group_id') || run.groupId === query.get('group_id')) && (!query.get('workflow_id') || run.workflowId === query.get('workflow_id')))
    .filter((run) => (!query.get('automation_id') || run.automation?.automationId === query.get('automation_id')) && (!query.get('firing_id') || run.automation?.firingId === query.get('firing_id')))
    .filter((run) => !wanted || runState(run, now) === wanted)
    .sort((left, right) => (left.id < right.id ? 1 : -1))
  const after = cursor ? all.filter((run) => run.id < cursor) : all
  const limit = Math.min(500, Math.max(1, Number(query.get('limit')) || 50))
  const page = after.slice(0, limit)
  for (const run of page) deliver(context.state, run, now)
  return json({
    items: page.map((run) => runBody(context.state, run, now, context.node.slug, canChange(person, context.state, run.groupId))),
    next_cursor: after.length > limit ? page[page.length - 1]!.id : null,
    total: all.length,
  })
}

// Resume reuses the steps that finished; repeat runs every task again with a cache of its own.
function followUp(context: Context, kind: 'resume' | 'repeat'): Response {
  const { person, run } = writableRun(context)
  const { state } = context
  const now = state.now()
  const active = isActive(runState(run, now))
  const copy = run.nodeSlug !== context.node.slug
  if (active && (!copy || kind === 'repeat')) refuse(409, 'the run has not ended')
  if (copy && active && run.createdBy !== person.id && !person.realmAdmin) refuse(403, 'Forbidden')
  const finished = new Set(stepSummaries(state, run, now).filter((step) => step.state === 'succeeded').map((step) => step.step))
  const id = state.nextId('run')
  const next: RunEntry = {
    ...run,
    id,
    nodeSlug: context.node.slug,
    copies: [],
    createdAtMs: now,
    createdBy: person.id,
    steps: run.steps.map((step) => ({ ...step, cached: kind === 'resume' && finished.has(step.step) })),
    fail: kind === 'resume' && run.fail && !finished.has(run.fail.step) ? null : run.fail,
    cancelAtMs: null,
    resumes: kind === 'resume' ? run.id : null,
    repeats: kind === 'repeat' ? run.id : null,
    delivered: null,
    automation: null,
  }
  workflowArea(state).runs.push(next)
  state.changed()
  return json(runBody(state, next, now, context.node.slug, true), 202)
}

// The stored events after the last one seen, then each new one as the run reaches it, until it ends.
function runStream(context: Context): Response {
  const { run } = heldRun(context)
  const { state } = context
  const header = Number(context.request.headers.get('Last-Event-ID'))
  let sent = Math.max(Number(context.url.searchParams.get('after')) || 0, Number.isSafeInteger(header) ? header : 0)
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    // A pull that enqueues nothing is not called again, so it waits until it has something to send.
    pull: async (controller) => {
      for (;;) {
        const now = state.now()
        if (!workflowArea(state).runs.includes(run)) return controller.close()
        deliver(state, run, now)
        const fresh = runEvents(state, run, now, context.node.slug).filter((event) => event.id > sent)
        if (fresh.length) {
          sent = fresh[fresh.length - 1]!.id
          return controller.enqueue(encoder.encode(fresh.map((event) => `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`).join('')))
        }
        if (!isActive(runState(run, now))) return controller.close()
        const next = nextChange(run, now)
        const seen = state.revision
        const pause = Math.max(50, Math.min(KEEP_ALIVE_MS, (next ?? now + KEEP_ALIVE_MS) - now))
        await state.waitForChange(seen, pause)
        if (state.revision === seen && (state.now() === now || pause === KEEP_ALIVE_MS)) return controller.enqueue(encoder.encode(': keep-alive\n\n'))
      }
    },
  })
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' } })
}
