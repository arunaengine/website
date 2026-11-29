// Automation runs (firings): the manual start with its refusals, kept events, and each stage moved on
// when it is read: a run stage follows its workflow run, an approval waits for a group admin.
import type { WorkflowRunRequest } from '../../src/lib/api/workflows'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse, Refusal } from '../router'
import { changeable, readable, requireFeatures, type AutomationEntry } from './automations'
import { admitRun, checkRequest, computeNode, planRun } from './launch'
import { effective, evaluate, needsOf, stageOrder, type Check, type Spec } from './rules'
import { runState } from './runs'
import { canWrite, workflowArea } from './store'

export interface StageRun {
  name: string
  state: string
  attempt: number
  startedAtMs: number | null
  finishedAtMs: number | null
  error: string | null
  receipt: { workflow_run_id: string | null; outputs_count: number; copied: unknown[]; dataset_id: string | null; notified: number | null; approved_by: string | null; rejected_by: string | null; expires_at: string | null; preview: string | null }
}

export interface FiringEntry {
  id: string
  automationId: string
  groupId: string
  revision: number
  attempt: number
  state: string
  triggerKind: string
  triggerEvent: Record<string, unknown>
  spec: Spec
  stages: StageRun[]
  resolutions: Array<{ stage: string; done: boolean; actor: string; note: string | null; at: string }>
  createdAtMs: number
  updatedAtMs: number
  finishedAtMs: number | null
  error: string | null
  reason: string | null
  checked: Check[]
}

export interface KeptEntry {
  id: string
  automationId: string
  kind: string
  resource: string
  revision: string
  reason: string
  keptAtMs: number
  actor: string | null
  event: Record<string, unknown>
  started: boolean
  /** The run its start made; a second start answers that run again (start.rs AlreadySeen). */
  firingId?: string
}

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const ACTIVE_RETRY_SECONDS = 30
const TERMINAL = ['succeeded', 'failed', 'cancelled', 'skipped']
const STAGES_DONE = ['succeeded', 'failed', 'skipped', 'cancelled']
/** The node lists at most this many kept events (events.rs ListEventsOperation). */
const KEPT_PAGE = 100

export const firingRoutes: Record<string, Handler> = {
  'POST /compute/automations/{automation_id}/start': startManual,
  'GET /compute/automations/{automation_id}/events': (context) => {
    const { automation } = readable(context)
    const kept = workflowArea(context.state).kept.filter((entry) => entry.automationId === automation.id && !entry.started).sort((left, right) => right.keptAtMs - left.keptAtMs).slice(0, KEPT_PAGE)
    return json(kept.map((entry) => ({ event_id: entry.id, kind: entry.kind, resource: entry.resource, revision: entry.revision, reason: entry.reason, kept_at: isoTime(entry.keptAtMs), actor: entry.actor, event: entry.event })))
  },
  'POST /compute/automations/{automation_id}/events/start': startKept,
  'GET /compute/automation-runs': listFirings,
  'GET /compute/automation-runs/{firing_id}': (context) => json(firingBody(heldFiring(context, false).firing)),
  'POST /compute/automation-runs/{firing_id}/cancel': cancelFiring,
  'POST /compute/automation-runs/{firing_id}/resolve': resolveStage,
  'POST /compute/automation-runs/{firing_id}/resume': resumeFiring,
  'POST /compute/automation-runs/{firing_id}/stages/{stage}/approve': (context) => decideStage(context, true),
  'POST /compute/automation-runs/{firing_id}/stages/{stage}/reject': (context) => decideStage(context, false),
}

export function firingBody(firing: FiringEntry) {
  return {
    firing_id: firing.id,
    automation_id: firing.automationId,
    group_id: firing.groupId,
    revision: firing.revision,
    attempt: firing.attempt,
    state: firing.state,
    trigger_kind: firing.triggerKind,
    trigger_event: firing.triggerEvent,
    stages: firing.stages.map((stage) => ({ name: stage.name, state: stage.state, attempt: stage.attempt, started_at: stage.startedAtMs === null ? null : isoTime(stage.startedAtMs), finished_at: stage.finishedAtMs === null ? null : isoTime(stage.finishedAtMs), error: stage.error, receipt: stage.receipt })),
    resolutions: firing.resolutions,
    created_at: isoTime(firing.createdAtMs),
    updated_at: isoTime(firing.updatedAtMs),
    finished_at: firing.finishedAtMs === null ? null : isoTime(firing.finishedAtMs),
    error: firing.error,
    reason: firing.reason,
    conditions_checked: firing.checked,
  }
}

function heldFiring(context: Context, change = true): { firing: FiringEntry; automation: AutomationEntry } {
  const firing = workflowArea(context.state).firings.find((entry) => entry.id === context.params.firing_id) ?? refuse(404, 'Not found')
  const { automation } = change ? changeable(context, firing.automationId) : readable(context, firing.automationId)
  advance(context, firing)
  return { firing, automation }
}

export function newFiring(context: Context, automation: AutomationEntry, kind: string, event: Record<string, unknown>, checked: Check[]): FiringEntry {
  const now = context.state.now()
  return {
    id: context.state.nextId('firing'),
    automationId: automation.id,
    groupId: automation.groupId,
    revision: automation.revision,
    attempt: 1,
    state: 'running',
    triggerKind: kind,
    triggerEvent: event,
    spec: automation.spec,
    stages: automation.spec.stages.map((stage) => ({ name: stage.name, state: 'pending', attempt: 1, startedAtMs: null, finishedAtMs: null, error: null, receipt: { workflow_run_id: null, outputs_count: 0, copied: [], dataset_id: null, notified: null, approved_by: null, rejected_by: null, expires_at: null, preview: null } })),
    resolutions: [],
    createdAtMs: now,
    updatedAtMs: now,
    finishedAtMs: null,
    error: null,
    reason: null,
    checked,
  }
}

/** Admits one start, as admit.rs does: conditions, then starts per hour and day, then runs at once. */
function admit(context: Context, automation: AutomationEntry, kind: string, event: Record<string, unknown>, file: { key: string; size: number | null } | null): FiringEntry {
  const area = workflowArea(context.state)
  const now = context.state.now()
  const conditions = evaluate(automation.spec.conditions, now, file)
  if (!conditions.ok) {
    const skipped = { ...newFiring(context, automation, kind, event, conditions.checked), state: 'skipped', stages: [], reason: conditions.reason, finishedAtMs: now }
    area.firings.push(skipped)
    context.state.changed()
    throw new SkippedStart(skipped)
  }
  const limits = effective(automation.spec.scope.limits)
  const mine = area.firings.filter((firing) => firing.automationId === automation.id && firing.state !== 'skipped')
  const inWindow = (span: number) => mine.filter((firing) => Math.floor(firing.createdAtMs / span) === Math.floor(now / span)).length
  const overHour = inWindow(HOUR_MS) + 1 > limits.per_hour!
  const overDay = inWindow(DAY_MS) + 1 > limits.per_day!
  if (overHour || overDay) {
    const until = (span: number) => Math.max(1, Math.ceil(((Math.floor(now / span) + 1) * span - now) / 1000))
    throw new Refusal(429, 'automation rate or byte cap reached', 'automation_limited', { 'Retry-After': String(Math.max(overHour ? until(HOUR_MS) : 1, overDay ? until(DAY_MS) : 1)) })
  }
  for (const firing of mine) advance(context, firing)
  if (mine.filter((firing) => !TERMINAL.includes(firing.state)).length >= limits.max_active_firings!) {
    throw new Refusal(429, 'max_active_firings limit reached', 'automation_limited', { 'Retry-After': String(ACTIVE_RETRY_SECONDS) })
  }
  const firing = newFiring(context, automation, kind, event, conditions.checked)
  area.firings.push(firing)
  advance(context, firing)
  context.state.changed()
  return firing
}

class SkippedStart extends Error {
  constructor(readonly firing: FiringEntry) {
    super('conditions_not_met')
  }
}

async function startManual(context: Context): Promise<Response> {
  const { person, automation } = changeable(context)
  const body = await readJson<{ values?: unknown }>(context).catch(() => ({ values: undefined }))
  requireFeatures(context, automation.groupId, ['automations'])
  if (automation.lifecycle !== 'active') return json({ error: 'automation must be active to start', code: 'Conflict' }, 409)
  if (!automation.spec.triggers.some((trigger) => trigger.kind === 'manual')) refuse(400, 'automation has no manual trigger')
  try {
    const firing = admit(context, automation, 'manual', { kind: 'manual', actor: person.id, values: body.values ?? {} }, null)
    return json(firingBody(firing), 202)
  } catch (error) {
    if (!(error instanceof SkippedStart)) throw error
    const message = error.firing.reason ?? 'Conditions were not met.'
    return json({ error: 'conditions_not_met', code: 'conditions_not_met', message, firing: firingBody(error.firing) }, 409)
  }
}

async function startKept(context: Context): Promise<Response> {
  const { automation } = changeable(context)
  const body = await readJson<{ event_ids?: string[] }>(context)
  const ids = [...new Set(body.event_ids ?? [])]
  if (!ids.length) refuse(400, 'select at least one event_id')
  requireFeatures(context, automation.groupId, ['automations'], automation.spec)
  const area = workflowArea(context.state)
  const chosen = ids.flatMap((id) => area.kept.filter((entry) => entry.id === id && entry.automationId === automation.id))
  if (!chosen.length) refuse(404, 'Not found')
  if (automation.lifecycle !== 'active') refuse(409, 'automation must be active to start')
  const started = chosen.map((entry) => {
    const earlier = entry.firingId ? area.firings.find((firing) => firing.id === entry.firingId) : undefined
    if (earlier) return earlier
    const file = entry.kind === 'data_uploaded' ? { key: String(entry.event.key), size: (entry.event.size_bytes as number | null) ?? null } : null
    try {
      const firing = admit(context, automation, entry.kind, entry.event, file)
      entry.started = true
      entry.firingId = firing.id
      return firing
    } catch (error) {
      // A skipped start leaves its event kept and writes no replay (admit.rs write_skipped).
      if (error instanceof SkippedStart) return error.firing
      throw error
    }
  })
  return json(started.map(firingBody), 202)
}

function listFirings(context: Context): Response {
  const person = signedIn(context)
  const query = context.url.searchParams
  const groupId = query.get('group_id')
  const automationId = query.get('automation_id')
  const wanted = query.get('state')
  if (wanted && !['running', 'waiting_for_approval', 'needs_attention', 'cancelling', 'succeeded', 'failed', 'cancelled', 'skipped'].includes(wanted)) refuse(400, `unknown firing state \`${wanted}\``)
  if (automationId) readable(context, automationId)
  else if (!groupId) refuse(400, 'provide group_id or automation_id')
  else if (!canWrite(person, context.state, groupId)) refuse(404, 'Not found')
  const hosted = new Set(workflowArea(context.state).automations.filter((entry) => entry.hostNode === context.node.id).map((entry) => entry.id))
  const all = workflowArea(context.state).firings.filter((firing) => hosted.has(firing.automationId) && (!groupId || firing.groupId === groupId) && (!automationId || firing.automationId === automationId) && canWrite(person, context.state, firing.groupId))
  for (const firing of all) advance(context, firing)
  const items = all.filter((firing) => !wanted || firing.state === wanted).sort((left, right) => (left.id < right.id ? 1 : -1))
  const after = query.get('cursor')
  const rest = after ? items.filter((firing) => firing.id < after) : items
  const limit = Math.min(500, Math.max(1, Number(query.get('limit')) || 50))
  const page = rest.slice(0, limit)
  return json({ items: page.map(firingBody), next_cursor: rest.length > limit ? page[page.length - 1]!.id : null })
}

function cancelFiring(context: Context): Response {
  const { firing } = heldFiring(context)
  if (TERMINAL.includes(firing.state)) return json(firingBody(firing))
  const now = context.state.now()
  firing.state = 'cancelling'
  for (const stage of firing.stages) {
    const run = runOf(context, stage)
    if (stage.state === 'pending' || stage.state === 'ready' || stage.state === 'waiting_for_approval') {
      stage.state = 'cancelled'
      stage.finishedAtMs = now
    } else if (stage.state === 'running' || stage.state === 'cancelling') {
      stage.state = 'cancelling'
      if (run && run.cancelAtMs === null && !['succeeded', 'failed', 'cancelled'].includes(runState(run, now))) run.cancelAtMs = now
    }
  }
  advance(context, firing)
  context.state.changed()
  return json(firingBody(firing))
}

async function resolveStage(context: Context): Promise<Response> {
  const { firing } = heldFiring(context)
  const body = await readJson<{ stage?: string; done?: boolean; note?: string | null }>(context)
  if (firing.state === 'cancelling' || TERMINAL.includes(firing.state)) refuse(409, `firing is already ${firing.state}`)
  const stage = firing.stages.find((entry) => entry.name === body.stage) ?? refuse(409, `unknown stage \`${body.stage}\``)
  if (stage.state !== 'needs_attention') refuse(409, `stage \`${stage.name}\` is not in needs_attention`)
  const person = signedIn(context)
  const now = context.state.now()
  stage.state = body.done ? 'succeeded' : 'failed'
  stage.finishedAtMs = now
  firing.resolutions.push({ stage: stage.name, done: Boolean(body.done), actor: person.id, note: body.note ?? null, at: isoTime(now) })
  advance(context, firing)
  context.state.changed()
  return json(firingBody(firing))
}

function resumeFiring(context: Context): Response {
  const { firing } = heldFiring(context)
  requireFeatures(context, firing.groupId, ['automations'])
  if (firing.stages.some((stage) => stage.state === 'needs_attention')) refuse(409, 'resolve every needs_attention stage before resuming')
  if (firing.state !== 'failed') refuse(409, 'only failed firings can be resumed')
  const needs = needsOf(firing.spec.stages)
  const reset = new Set<string>()
  for (const index of stageOrder(firing.spec.stages) ?? []) {
    const stage = firing.stages[index]!
    const upstream = needs[index]!.some((name) => reset.has(name))
    if (stage.state === 'failed' || (upstream && (stage.state === 'skipped' || stage.state === 'pending'))) reset.add(stage.name)
  }
  if (!reset.size) refuse(409, 'no failed stages remain to resume')
  for (const stage of firing.stages.filter((entry) => reset.has(entry.name))) {
    stage.state = 'pending'
    stage.attempt = firing.attempt + 1
    stage.startedAtMs = null
    stage.finishedAtMs = null
    stage.error = null
    stage.receipt = { ...stage.receipt, workflow_run_id: null, approved_by: null, rejected_by: null, expires_at: null }
  }
  firing.attempt++
  firing.state = 'running'
  firing.finishedAtMs = null
  firing.error = null
  advance(context, firing)
  context.state.changed()
  return json(firingBody(firing))
}

async function decideStage(context: Context, approve: boolean): Promise<Response> {
  const { firing, automation } = heldFiring(context)
  const person = signedIn(context)
  if (!context.state.group(automation.groupId).admins.includes(person.id) && !person.realmAdmin) refuse(403, 'Forbidden')
  if (approve) requireFeatures(context, automation.groupId, ['automations'])
  const body = await readJson<{ note?: string | null }>(context).catch(() => ({ note: null }))
  if (firing.state === 'cancelling' || TERMINAL.includes(firing.state)) refuse(409, `firing is already ${firing.state}`)
  const index = firing.stages.findIndex((entry) => entry.name === context.params.stage)
  if (index < 0) refuse(404, 'Not found')
  const stage = firing.stages[index]!
  if (firing.spec.stages[index]!.kind !== 'approval' || stage.state !== 'waiting_for_approval') refuse(409, 'stage is not waiting for approval')
  const now = context.state.now()
  if (stage.receipt.expires_at && now >= Date.parse(stage.receipt.expires_at)) refuse(409, 'approval stage expired')
  stage.state = approve ? 'succeeded' : 'failed'
  stage.finishedAtMs = now
  if (approve) stage.receipt.approved_by = person.id
  else {
    stage.receipt.rejected_by = person.id
    stage.error = body.note || 'rejected by approver'
  }
  advance(context, firing)
  context.state.changed()
  return json(firingBody(firing))
}

function runOf(context: Context, stage: StageRun) {
  return stage.receipt.workflow_run_id ? workflowArea(context.state).runs.find((run) => run.id === stage.receipt.workflow_run_id) : undefined
}

/** Moves the stages on as far as the clock and the decisions allow, then sets the firing's state. */
export function advance(context: Context, firing: FiringEntry) {
  if (TERMINAL.includes(firing.state)) return
  const now = context.state.now()
  for (const stage of firing.stages) {
    if (stage.state === 'waiting_for_approval' && stage.receipt.expires_at && now >= Date.parse(stage.receipt.expires_at)) {
      stage.state = 'failed'
      stage.finishedAtMs = now
      stage.error = 'approval stage expired'
    }
    const run = runOf(context, stage)
    if (!run || (stage.state !== 'running' && stage.state !== 'cancelling')) continue
    const ran = runState(run, now)
    if (ran !== 'succeeded' && ran !== 'failed' && ran !== 'cancelled') continue
    stage.state = stage.state === 'cancelling' && ran !== 'succeeded' ? 'cancelled' : ran
    stage.finishedAtMs = now
    stage.error = ran === 'succeeded' ? null : `workflow run ${run.id} ${ran}`
    stage.receipt.outputs_count = run.outputNames.length
  }
  if (firing.state !== 'cancelling') {
    const needs = needsOf(firing.spec.stages)
    for (const index of stageOrder(firing.spec.stages) ?? []) {
      const stage = firing.stages[index]!
      if (stage.state !== 'pending') continue
      const before = needs[index]!.map((name) => firing.stages.find((entry) => entry.name === name)!.state)
      if (before.some((state) => !STAGES_DONE.includes(state))) continue
      const when = firing.spec.stages[index]!.when ?? 'passed'
      const ready = !before.length || (when === 'passed' ? before.every((state) => state === 'succeeded') : when === 'failed' ? before.includes('failed') : before.some((state) => state === 'succeeded' || state === 'failed'))
      if (!ready) {
        stage.state = 'skipped'
        stage.finishedAtMs = now
        continue
      }
      stage.startedAtMs = now
      startStage(context, firing, stage, firing.spec.stages[index]!)
    }
  }
  const has = (state: string) => firing.stages.some((stage) => stage.state === state)
  if (firing.state === 'cancelling') {
    if (!has('running') && !has('cancelling')) firing.state = 'cancelled'
  } else {
    // firing.rs recompute_state, in its order.
    firing.state = has('running') || has('ready') ? 'running' : has('needs_attention') ? 'needs_attention' : has('waiting_for_approval') ? 'waiting_for_approval'
      : has('pending') || has('cancelling') ? 'running' : has('cancelled') ? 'cancelled' : has('failed') ? 'failed' : 'succeeded'
  }
  if (TERMINAL.includes(firing.state)) {
    firing.finishedAtMs = firing.finishedAtMs ?? now
    firing.error = firing.state === 'failed' ? firing.stages.find((stage) => stage.state === 'failed')?.error ?? null : null
  }
  firing.updatedAtMs = now
}

/** `{{trigger.<key>}}` of a start by hand, as run_stage.rs renders it: a whole string keeps the value's type. */
function rendered(raw: string, event: Record<string, unknown>): Record<string, unknown> {
  const vars = (event.kind === 'manual' && event.values && typeof event.values === 'object' ? event.values : {}) as Record<string, unknown>
  const text = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))
  const swap = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(swap)
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, swap(inner)]))
    if (typeof value !== 'string') return value
    const whole = /^\{\{trigger\.(\w+)\}\}$/.exec(value)
    if (whole && whole[1]! in vars) return vars[whole[1]!]
    return value.replace(/\{\{trigger\.(\w+)\}\}/g, (found, key: string) => (key in vars ? text(vars[key]) : found))
  }
  return swap(JSON.parse(raw)) as Record<string, unknown>
}

function startStage(context: Context, firing: FiringEntry, stage: StageRun, spec: Spec['stages'][number]) {
  const { state } = context
  const automation = workflowArea(state).automations.find((entry) => entry.id === firing.automationId)!
  if (spec.kind === 'run') {
    const request: WorkflowRunRequest = {
      group_id: firing.groupId,
      workflow_id: String(spec.workflow_id),
      version: String(spec.version),
      values: rendered(String(spec.values_json ?? '{}'), firing.triggerEvent),
      output: { bucket: String(spec.output_bucket), prefix: spec.output_prefix ? String(spec.output_prefix) : undefined },
    }
    try {
      const creator = state.world.people.find((person) => person.id === automation.createdBy)!
      const compute = { ...context, node: computeNode(state) }
      const checked = checkRequest(compute, creator, request, true)
      const run = admitRun(compute, creator, checked, planRun(state, checked))
      run.automation = { automationId: automation.id, firingId: firing.id }
      workflowArea(state).runs.push(run)
      stage.state = 'running'
      stage.receipt.workflow_run_id = run.id
    } catch (error) {
      stage.state = 'failed'
      stage.finishedAtMs = state.now()
      stage.error = error instanceof Error ? error.message : String(error)
    }
  } else if (spec.kind === 'notify') {
    const group = state.group(firing.groupId)
    const audience = spec.audience === 'group_admins' ? group.admins : group.members
    for (const userId of audience) state.notify({ userId, kind: 'automation_notice', category: 'automations', groupId: group.id })
    stage.state = 'succeeded'
    stage.finishedAtMs = state.now()
    stage.receipt.notified = audience.length
  } else if (spec.kind === 'approval') {
    stage.state = 'waiting_for_approval'
    stage.receipt.preview = String(spec.message ?? '')
    if (spec.timeout_ms) stage.receipt.expires_at = isoTime(state.now() + Number(spec.timeout_ms))
  } else {
    // Copies and datasets write through other parts of the node the simulation does not model here.
    stage.state = 'needs_attention'
    stage.error = `the simulated node does not carry out ${spec.kind} stages; resolve it by hand`
  }
}
