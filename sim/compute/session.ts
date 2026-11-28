// Notebook session routes: state, cells, interrupt, end, staged inputs, scratch files and events.
// They answer on the executing node only, as the node does; elsewhere a 409 names that node.
import type { SessionInputsResponse, SessionState, SessionSummary, StagedInputRequest } from '../../src/lib/notebook/session'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { contentType } from '../content'
import { json, refuse, Refusal } from '../router'
import type { SimState } from '../state'
import { cellAt, cellTimes, endReason, kernelEvents, sessionSpan, sessionState, type SessionRecord } from './kernel'
import { jobStatus, type SimJob } from './model'
import { computeArea, ownJob } from './store'

const MAX_QUEUED = 64
const KEEP_ALIVE_MS = 15_000
const CREDENTIAL_MS = 3_600_000

/** A refusal of `session_not_here` names the executing node in its body. */
function here(handler: Handler): Handler {
  return async (context) => {
    try {
      return await handler(context)
    } catch (error) {
      if (!(error instanceof ElsewhereRefusal)) throw error
      return json({ error: error.message, code: error.code, executor_node_id: error.executor }, 409)
    }
  }
}

const routes: Record<string, Handler> = {
  'GET /compute/jobs/{job_id}/session': (context) => {
    const { job, record } = served(context)
    return json({ ...summary(context, job, record, context.state.now()), cells: cells(job, record, context.state.now()) } satisfies SessionState)
  },
  'POST /compute/jobs/{job_id}/session/cells': submitCell,
  'POST /compute/jobs/{job_id}/session/interrupt': (context) => {
    const { job, record } = live(context)
    record.interrupts.push({ atMs: context.state.now(), seq: ++record.seq })
    touched(context.state, job, record)
    return json({}, 202)
  },
  'POST /compute/jobs/{job_id}/session/end': (context) => {
    const { job, record } = served(context)
    const now = context.state.now()
    if (sessionState(job, record, now) === 'ended') refuse(409, 'the session has ended', 'session_ended')
    if (sessionState(job, record, now) !== 'starting') {
      record.endReason ??= 'ended'
      job.plan.runMs = Math.min(job.plan.runMs, now + 500 - sessionSpan(job).readyMs)
    } else {
      job.cancelMs ??= now
    }
    context.state.changed()
    return json(jobStatus(job, now, context.state.world, context.origin, context.node.slug), 202)
  },
  'POST /compute/jobs/{job_id}/session/inputs': stageInputs,
  'GET /compute/jobs/{job_id}/session/scratch': listScratch,
  'GET /compute/jobs/{job_id}/session/scratch/read': readScratch,
  'GET /compute/jobs/{job_id}/session/events': streamEvents,
}

export const sessionRoutes: Record<string, Handler> = Object.fromEntries(Object.entries(routes).map(([key, handler]) => [key, here(handler)]))

/** The caller's session job, answered here only once the executing node runs it. */
function served(context: Context): { job: SimJob; record: SessionRecord } {
  const job = ownJob(context.state, signedIn(context), context.params.job_id!)
  const record = computeArea(context.state).sessions.get(job.id) ?? refuse(404, 'Not found')
  const placed = context.state.now() >= job.submittedMs + job.plan.queueMs
  if (placed && job.executor && job.executor !== context.node.slug) {
    throw new ElsewhereRefusal(context.state.node(job.executor).id)
  }
  return { job, record }
}

/** A 409 whose body carries the executing node, as `session_not_here` does. */
export class ElsewhereRefusal extends Refusal {
  constructor(readonly executor: string) {
    super(409, 'the session runs on another node', 'session_not_here')
  }
}

function live(context: Context): { job: SimJob; record: SessionRecord } {
  const found = served(context)
  const state = sessionState(found.job, found.record, context.state.now())
  if (state === 'starting') refuse(409, 'the session is still starting', 'session_starting')
  if (state === 'ended') refuse(409, 'the session has ended', 'session_ended')
  return found
}

/** A submit or an interrupt resets the idle timer and wakes open streams. */
function touched(state: SimState, job: SimJob, record: SessionRecord) {
  const { readyMs } = sessionSpan(job)
  const last = cellTimes(job, record).reduce((latest, entry) => Math.max(latest, entry.endMs), state.now())
  if (record.endReason === null) job.plan.runMs = Math.max(job.plan.runMs, last + record.idleAfterMs - readyMs)
  state.changed()
}

function summary(context: Context, job: SimJob, record: SessionRecord, atMs: number, eventId?: number): SessionSummary {
  const { state } = context
  const { readyMs, endMs } = sessionSpan(job)
  const run = sessionState(job, record, atMs)
  const events = kernelEvents(job, record, () => ({}) as SessionSummary).filter((event) => event.atMs <= atMs).length
  const answer: SessionSummary = {
    job_id: job.id,
    ...(job.groupId ? { group_id: job.groupId } : {}),
    state: run,
    runtime: job.runtime ?? '',
    workspace_bucket: job.workspace.bucket ?? '',
    executor_node_id: state.node(job.executor ?? job.home).id,
    started_at_ms: readyMs,
    idle_after_ms: record.idleAfterMs,
    idle_deadline_ms: endMs,
    credential_expires_at_ms: readyMs + CREDENTIAL_MS * (1 + Math.floor(Math.max(0, atMs - readyMs) / CREDENTIAL_MS)),
    last_event_id: eventId ?? events,
  }
  if (run === 'ended') answer.ended = { reason: endReason(job, record), ended_at_ms: endMs }
  return answer
}

function cells(job: SimJob, record: SessionRecord, now: number) {
  return cellTimes(job, record).filter((entry) => entry.cell.submittedMs <= now).map((entry) => cellAt(entry, now))
}

async function submitCell(context: Context): Promise<Response> {
  const { job, record } = live(context)
  const body = await readJson<{ cell_id?: string; code?: string }>(context)
  const cellId = body.cell_id ?? ''
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(cellId)) refuse(400, 'a cell id is 1 to 64 characters of A-Z, a-z, 0-9, _ and -')
  if (typeof body.code !== 'string' || body.code.length > 256 * 1024) refuse(400, 'cell code is larger than 262144 bytes')
  const now = context.state.now()
  const open = cells(job, record, now).filter((cell) => cell.state === 'queued' || cell.state === 'running')
  if (open.some((cell) => cell.cell_id === cellId)) refuse(409, 'that cell is already queued or running', 'cell_busy')
  if (open.length >= MAX_QUEUED) refuse(429, 'too many cells queued or submitted', 'session_busy')
  record.cells.push({ cellId, code: body.code, submittedMs: now, seq: ++record.seq })
  touched(context.state, job, record)
  return json({ cell_id: cellId, position: open.length + 1 }, 202)
}

async function stageInputs(context: Context): Promise<Response> {
  const { job } = live(context)
  const person = signedIn(context)
  const { items } = await readJson<{ items: StagedInputRequest[] }>(context)
  const workspace = context.state.bucket(job.workspace.bucket ?? '')
  const answer: SessionInputsResponse = { staged: [], pending: [], failed: [] }
  for (const item of items ?? []) {
    const bucket = context.state.world.buckets.find((entry) => entry.name === item.bucket)
    const group = bucket && context.state.world.groups.find((entry) => entry.id === bucket.groupId)
    const version = bucket && group?.members.includes(person.id) ? context.state.store.head(bucket, item.key, item.version_id) : null
    if (!bucket || !version || version.deleteMarker) {
      answer.failed.push({ dest_key: item.dest_key, error: 'The source object could not be read.' })
      continue
    }
    context.state.store.copy(version, workspace, item.dest_key, person.id)
    // The simulated store keeps no BLAKE3 digests, so none is claimed here.
    answer.staged.push({ dest_key: item.dest_key, bytes: version.size, blake3: '', source_node_id: context.state.node(bucket.nodeSlug).id, version_id: version.versionId })
  }
  context.state.changed()
  return json(answer, 202)
}

/** The working directory holds the mounted folder; inside it, the workspace bucket's files. */
function scratchPlace(context: Context, job: SimJob, record: SessionRecord, path: string) {
  if (path.split('/').includes('..')) refuse(400, 'a scratch path is relative to the working directory and carries no `..`')
  const mount = record.mount.path.replace(/^\/work\/?/, '').replace(/\/$/, '')
  const clean = path.replace(/^\/+|\/+$/g, '')
  const inside = clean === mount || clean.startsWith(`${mount}/`)
  return { mount, clean, inside, prefix: inside ? `${record.mount.prefix}${clean.slice(mount.length + 1)}${clean === mount ? '' : '/'}`.replace(/\/\/$/, '/') : '', bucket: context.state.bucket(job.workspace.bucket ?? '') }
}

function listScratch(context: Context): Response {
  const { job, record } = live(context)
  const path = context.url.searchParams.get('path') ?? ''
  const place = scratchPlace(context, job, record, path)
  const now = context.state.now()
  if (!place.clean) return json({ path: '', entries: [{ name: place.mount, kind: 'dir', bytes: 0, modified_ms: sessionSpan(job).readyMs }] })
  if (!place.inside) refuse(404, 'Not found')
  const page = context.state.store.list(place.bucket, place.prefix, '/', '', 1000)
  const entries = [
    ...page.prefixes.map((prefix) => ({ name: prefix.slice(place.prefix.length).replace(/\/$/, ''), kind: 'dir' as const, bytes: 0, modified_ms: now })),
    ...page.objects.map((object) => ({ name: object.key.slice(place.prefix.length), kind: 'file' as const, bytes: object.size, modified_ms: object.lastModifiedMs })),
  ]
  return json({ path: place.clean, entries })
}

function readScratch(context: Context): Response {
  const { job, record } = live(context)
  const place = scratchPlace(context, job, record, context.url.searchParams.get('path') ?? '')
  const key = place.prefix.replace(/\/$/, '')
  const version = place.inside ? context.state.store.head(place.bucket, key) : null
  if (!version || version.deleteMarker) refuse(404, 'Not found')
  if (version.size > 8 * 1024 * 1024) refuse(413, 'the file is larger than 8 MiB', 'Payload too large')
  return new Response(context.state.store.read(version, 0, version.size).slice().buffer as ArrayBuffer, { headers: { 'Content-Type': contentType(key) } })
}

// Events are a function of the clock; the stream sends each once its time has come and closes after `ended`.
function streamEvents(context: Context): Response {
  const { job, record } = served(context)
  const { state } = context
  const after = Number(context.url.searchParams.get('after') ?? context.request.headers.get('last-event-id') ?? 0) || 0
  const encoder = new TextEncoder()
  let sent = after
  let closed = false
  const frame = (type: string, data: unknown, id?: number) => encoder.encode(`${id ? `id: ${id}\n` : ''}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
  const due = () => {
    const now = state.now()
    const all = kernelEvents(job, record, (atMs, id) => summary(context, job, record, atMs, id))
    const ready = all.filter((event) => event.atMs <= now)
    return { all, ready, now }
  }
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(frame('session', summary(context, job, record, state.now()))),
    pull: async (controller) => {
      if (closed) return controller.close()
      const seen = state.revision
      const { all, ready, now } = due()
      const fresh = ready.slice(sent)
      if (fresh.length) {
        for (const [index, event] of fresh.entries()) {
          const id = sent + index + 1
          controller.enqueue(frame(event.type, event.data(id), id))
          if (event.type === 'ended') closed = true
        }
        sent = ready.length
        return
      }
      const next = all[ready.length]?.atMs
      const waitMs = next === undefined ? KEEP_ALIVE_MS : Math.max(1, Math.min(KEEP_ALIVE_MS, next - now))
      await state.waitForChange(seen, waitMs)
      if (state.now() < (next ?? Infinity) && state.revision === seen) controller.enqueue(encoder.encode(': keep-alive\n\n'))
    },
  })
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' } })
}
