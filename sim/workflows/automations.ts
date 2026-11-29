// Workflow automations under /compute/automations: records, approval, the diff, the dry-run check,
// the graph and the one save of a workflow with its automation. Rules follow rules.ts.
import type { FeatureKey } from '../../src/lib/api'
import { featureState } from '../areas/realm'
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse, Refusal } from '../router'
import type { Person } from '../world'
import { createdBody, addWorkflow, nextVersion, workflowSummary } from './registry'
import { daysText, isWidening, needsOf, normalSpec, pinSpec, specProblem, type Spec } from './rules'
import { canChange, canWrite, requireUlid, workflowArea, type VersionEntry, type WorkflowEntry } from './store'

export interface AutomationEntry {
  id: string
  groupId: string
  name: string
  description: string
  hostNode: string
  lifecycle: 'draft' | 'waiting_for_approval' | 'active' | 'paused' | 'removed'
  pauseReason: string | null
  spec: Spec
  pending: { spec: Spec; requestedBy: string; requestedAtMs: number } | null
  account: string | null
  approvedBy: string | null
  approvedAtMs: number | null
  createdBy: string
  createdAtMs: number
  updatedAtMs: number
  revision: number
  workflowId: string | null
}

export type { FiringEntry, KeptEntry } from './firings'

const LIFECYCLES = ['draft', 'waiting_for_approval', 'active', 'paused', 'removed']
const EMPTY: Spec = normalSpec({ conditions: { mode: 'all', items: [] } })

export const automationRoutes: Record<string, Handler> = {
  'GET /compute/automations': listAutomations,
  'POST /compute/automations': createAutomation,
  'POST /compute/automations/save': saveBundle,
  'GET /compute/automations/{automation_id}': (context) => json(automationBody(readable(context).automation)),
  'PATCH /compute/automations/{automation_id}': patchAutomation,
  'DELETE /compute/automations/{automation_id}': deleteAutomation,
  'POST /compute/automations/{automation_id}/request-approval': (context) => lifecycle(context, 'request'),
  'POST /compute/automations/{automation_id}/approve': (context) => lifecycle(context, 'approve'),
  'POST /compute/automations/{automation_id}/reject': (context) => lifecycle(context, 'reject'),
  'POST /compute/automations/{automation_id}/pause': (context) => lifecycle(context, 'pause'),
  'POST /compute/automations/{automation_id}/resume': (context) => lifecycle(context, 'resume'),
  'GET /compute/automations/{automation_id}/diff': (context) => json(diffBody(context, readable(context).automation)),
  'POST /compute/automations/{automation_id}/check': checkAutomation,
  'GET /compute/automations/{automation_id}/graph': (context) => json(graphBody(readable(context).automation)),
}

export function automationBody(automation: AutomationEntry) {
  return {
    automation_id: automation.id,
    group_id: automation.groupId,
    name: automation.name,
    description: automation.description,
    host_node: automation.hostNode,
    lifecycle: automation.lifecycle,
    pause_reason: automation.pauseReason,
    spec: automation.spec,
    pending: automation.pending ? { spec: automation.pending.spec, requested_by: automation.pending.requestedBy, requested_at: isoTime(automation.pending.requestedAtMs) } : null,
    account: automation.account,
    approved_by: automation.approvedBy,
    approved_at: automation.approvedAtMs === null ? null : isoTime(automation.approvedAtMs),
    created_by: automation.createdBy,
    created_at: isoTime(automation.createdAtMs),
    updated_at: isoTime(automation.updatedAtMs),
    revision: automation.revision,
    workflow_id: automation.workflowId,
  }
}

/**
 * The automation a member of its group reads; an unknown id or another group's is not found.
 * The node keeps automations and their runs in its own store, so only the host node answers.
 */
export function readable(context: Context, id = context.params.automation_id!): { person: Person; automation: AutomationEntry } {
  const person = signedIn(context)
  const automation = workflowArea(context.state).automations.find((entry) => entry.id === id && entry.lifecycle !== 'removed')
  if (!automation || !canWrite(person, context.state, automation.groupId)) refuse(404, 'Not found')
  if (automation.hostNode !== context.node.id) {
    const owner = context.state.world.nodes.find((node) => node.id === automation.hostNode)?.slug ?? automation.hostNode
    context.state.misdirected.push({ path: context.url.pathname, node: context.node.slug, owner })
    refuse(404, 'Not found')
  }
  return { person, automation }
}

/** The automation for a change: WRITE on its group, which the viewer role lacks. */
export function changeable(context: Context, id = context.params.automation_id!): { person: Person; automation: AutomationEntry } {
  const held = readable(context, id)
  if (!canChange(held.person, context.state, held.automation.groupId)) refuse(403, 'Forbidden')
  return held
}

const SCOPE_TEXT: Record<string, string> = { node: 'on this node', realm: 'in this realm', group: 'for this group' }

/** The node's 403 when a feature it needs is off for the group (check_features, FeatureRefusal). */
export function requireFeatures(context: Context, groupId: string, keys: FeatureKey[], spec?: { triggers: Array<{ kind: string }> }) {
  const needed = spec?.triggers.some((trigger) => trigger.kind === 'applet_submission') ? [...keys, 'applets' as const] : keys
  for (const feature of needed) {
    const found = featureState(context.state, feature, groupId)
    if (found.state === 'on') continue
    const message = found.reason === 'dependency' ? `The feature \`${feature}\` needs \`${found.dependency}\`, which is turned off.`
      : found.reason === 'default' ? `The feature \`${feature}\` is off until a realm admin turns it on.`
        : `The feature \`${feature}\` is turned off ${SCOPE_TEXT[found.reason] ?? 'in this realm'}.`
    throw new Refusal(403, message, 'feature_disabled', {}, { error: 'feature_disabled', feature, scope: found.reason, message })
  }
}

function checkRevision(automation: AutomationEntry, expected: number | null | undefined) {
  if (expected !== undefined && expected !== null && expected !== automation.revision) refuse(409, 'automation changed meanwhile; read again')
}

function validName(name: string | undefined): string {
  const trimmed = (name ?? '').trim()
  if (!trimmed || [...trimmed].length > 120) refuse(400, 'name needs 1..=120 chars')
  return trimmed
}

function checkedSpec(raw: unknown): Spec {
  const spec = normalSpec(raw as Partial<Spec>)
  const problem = specProblem(spec)
  if (problem) refuse(400, problem)
  return spec
}

/** Links a workflow of the same group that no other automation holds yet. */
function linkWorkflow(context: Context, automation: { id: string; groupId: string }, workflowId: string | null): WorkflowEntry | null {
  if (!workflowId) return null
  requireUlid(workflowId, 'workflow_id')
  const workflow = workflowArea(context.state).workflows.find((entry) => entry.id === workflowId) ?? refuse(404, 'Not found')
  if (workflow.groupId !== automation.groupId) refuse(400, 'workflow belongs to a different group')
  if (workflow.automationId && workflow.automationId !== automation.id) refuse(409, 'workflow is already linked to another automation')
  return workflow
}

function relink(context: Context, automation: AutomationEntry, workflow: WorkflowEntry | null) {
  for (const entry of workflowArea(context.state).workflows) if (entry.automationId === automation.id && entry !== workflow) entry.automationId = null
  if (workflow) workflow.automationId = automation.id
  automation.workflowId = workflow?.id ?? null
}

function listAutomations(context: Context): Response {
  const person = signedIn(context)
  const query = context.url.searchParams
  const groupId = query.get('group_id') ?? refuse(400, 'group_id is required')
  requireUlid(groupId, 'group_id')
  if (!canWrite(person, context.state, groupId)) refuse(404, 'Not found')
  const wanted = query.get('lifecycle')
  if (wanted && !LIFECYCLES.includes(wanted)) refuse(400, `unknown lifecycle \`${wanted}\``)
  const workflowId = query.get('workflow_id')
  const items = workflowArea(context.state).automations
    .filter((entry) => entry.groupId === groupId && entry.hostNode === context.node.id && entry.lifecycle !== 'removed' && (!wanted || entry.lifecycle === wanted))
    .filter((entry) => !workflowId || entry.workflowId === workflowId || entry.spec.stages.some((stage) => stage.kind === 'run' && stage.workflow_id === workflowId))
    .sort((left, right) => (left.id < right.id ? -1 : 1))
  const limit = Math.min(500, Math.max(1, Number(query.get('limit')) || 50))
  const after = query.get('cursor')
  const rest = after ? items.filter((entry) => entry.id > after) : items
  const page = rest.slice(0, limit)
  return json({ items: page.map(automationBody), next_cursor: rest.length > limit ? page[page.length - 1]!.id : null })
}

/** A new draft; `save` builds one the same way. */
function draftOf(context: Context, person: Person, body: { group_id: string; name?: string; description?: string; spec?: unknown; workflow_id?: string | null }): AutomationEntry {
  const now = context.state.now()
  return {
    id: context.state.nextId('automation'),
    groupId: body.group_id,
    name: validName(body.name),
    description: (body.description ?? '').trim(),
    hostNode: context.node.id,
    lifecycle: 'draft',
    pauseReason: null,
    spec: checkedSpec(body.spec),
    pending: null,
    account: null,
    approvedBy: null,
    approvedAtMs: null,
    createdBy: person.id,
    createdAtMs: now,
    updatedAtMs: now,
    revision: 1,
    workflowId: null,
  }
}

async function createAutomation(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<{ group_id: string; name?: string; description?: string; spec?: unknown; workflow_id?: string | null }>(context)
  requireUlid(body.group_id ?? '', 'group_id')
  validName(body.name)
  requireFeatures(context, body.group_id, ['automations'], checkedSpec(body.spec))
  if (!canChange(person, context.state, body.group_id)) refuse(403, 'Forbidden')
  const automation = draftOf(context, person, body)
  const workflow = linkWorkflow(context, automation, body.workflow_id ?? null)
  workflowArea(context.state).automations.push(automation)
  relink(context, automation, workflow)
  context.state.changed()
  return json(automationBody(automation), 201)
}

/** An edit: a wider spec of an approved automation waits as `pending` (change.rs apply_change). */
function applyUpdate(automation: AutomationEntry, person: Person, now: number, change: { name?: string; description?: string; spec?: Spec }) {
  if (automation.lifecycle === 'removed') refuse(409, 'automation has been removed')
  if (change.name !== undefined) automation.name = validName(change.name)
  if (change.description !== undefined) automation.description = change.description.trim()
  if (change.spec) {
    if (automation.approvedBy && isWidening(automation.spec, change.spec)) automation.pending = { spec: change.spec, requestedBy: person.id, requestedAtMs: now }
    else {
      automation.spec = change.spec
      automation.pending = automation.lifecycle === 'waiting_for_approval' ? { spec: change.spec, requestedBy: person.id, requestedAtMs: now } : null
    }
  }
  automation.updatedAtMs = now
  automation.revision++
}

async function patchAutomation(context: Context): Promise<Response> {
  const { person, automation } = readable(context)
  if (!canChange(person, context.state, automation.groupId)) refuse(403, 'Forbidden')
  const body = await readJson<{ expected_revision?: number; name?: string; description?: string; spec?: unknown; workflow_id?: string | null }>(context)
  if (typeof body.expected_revision !== 'number') refuse(400, 'expected_revision is required')
  checkRevision(automation, body.expected_revision)
  const spec = body.spec === undefined ? undefined : checkedSpec(body.spec)
  requireFeatures(context, automation.groupId, ['automations'], spec ?? automation.spec)
  const workflow = body.workflow_id === undefined ? undefined : linkWorkflow(context, automation, body.workflow_id)
  applyUpdate(automation, person, context.state.now(), { name: body.name, description: body.description, spec })
  if (workflow !== undefined) relink(context, automation, workflow)
  context.state.changed()
  return json(automationBody(automation))
}

async function deleteAutomation(context: Context): Promise<Response> {
  const { person, automation } = readable(context)
  if (!canChange(person, context.state, automation.groupId)) refuse(403, 'Forbidden')
  const area = workflowArea(context.state)
  if (area.firings.some((firing) => firing.automationId === automation.id && ['running', 'waiting_for_approval', 'needs_attention', 'cancelling'].includes(firing.state))) {
    refuse(409, 'cannot delete automation while active firings exist')
  }
  automation.lifecycle = 'removed'
  automation.pending = null
  automation.account = null
  relink(context, automation, null)
  automation.updatedAtMs = context.state.now()
  automation.revision++
  context.state.changed()
  return new Response(null, { status: 204 })
}

async function lifecycle(context: Context, change: 'request' | 'approve' | 'reject' | 'pause' | 'resume'): Promise<Response> {
  const { person, automation } = readable(context)
  const group = context.state.group(automation.groupId)
  if ((change === 'approve' || change === 'reject') && !group.admins.includes(person.id) && !person.realmAdmin) refuse(403, 'Forbidden')
  if (!canChange(person, context.state, group.id) && !person.realmAdmin) refuse(403, 'Forbidden')
  const body = await readJson<{ expected_revision?: number | null }>(context).catch(() => ({ expected_revision: null }))
  if (change === 'request' || change === 'approve') requireFeatures(context, automation.groupId, ['automations'], automation.pending?.spec ?? automation.spec)
  if (change === 'resume') requireFeatures(context, automation.groupId, ['automations'], automation.spec)
  checkRevision(automation, body.expected_revision)
  const now = context.state.now()
  if (change === 'request' || change === 'approve') {
    const target = automation.pending?.spec ?? automation.spec
    const problem = specProblem(target)
    if (problem) refuse(400, problem)
    if (change === 'request') {
      automation.pending = { spec: target, requestedBy: person.id, requestedAtMs: now }
      if (automation.lifecycle === 'draft' || automation.lifecycle === 'paused') automation.lifecycle = 'waiting_for_approval'
    } else {
      automation.spec = target
      automation.pending = null
      automation.lifecycle = 'active'
      automation.pauseReason = null
      automation.approvedBy = person.id
      automation.approvedAtMs = now
      // identity.rs gives an approved automation its own service account.
      automation.account ??= context.state.nextId('account')
    }
  } else if (change === 'reject') {
    automation.pending = null
    if (automation.lifecycle === 'waiting_for_approval') automation.lifecycle = automation.approvedBy ? 'paused' : 'draft'
  } else if (change === 'pause') {
    if (automation.lifecycle !== 'active') refuse(409, 'only active automations can be paused')
    automation.lifecycle = 'paused'
    automation.pauseReason = 'owner'
  } else {
    if (automation.lifecycle !== 'paused' || !automation.approvedBy) refuse(409, 'only approved paused automations can resume')
    automation.lifecycle = 'active'
    automation.pauseReason = null
  }
  automation.updatedAtMs = now
  automation.revision++
  context.state.changed()
  return json(automationBody(automation))
}

function listDiff<T>(before: T[], after: T[]): [T[], T[]] {
  const same = (left: T, right: T) => JSON.stringify(left) === JSON.stringify(right)
  return [after.filter((item) => !before.some((other) => same(item, other))), before.filter((item) => !after.some((other) => same(item, other)))]
}

/** What approval would grant, against the approved spec, or against nothing before the first approval. */
function diffBody(context: Context, automation: AutomationEntry) {
  const before = automation.approvedBy ? automation.spec : EMPTY
  const after = automation.pending?.spec ?? automation.spec
  const pair = <K extends keyof Spec['scope']>(key: K) => listDiff(before.scope[key] as unknown[], after.scope[key] as unknown[])
  const names = (spec: Spec) => spec.stages.map((stage) => stage.name)
  const targets = after.stages.flatMap((stage) => (stage.kind === 'run' ? [`${stage.output_bucket}/${stage.output_prefix ?? ''}`] : stage.kind === 'copy' ? [`${stage.dest_bucket}/${String(stage.dest_template).split('{')[0]}`] : []))
  const loops = workflowArea(context.state).automations
    .filter((other) => other.id !== automation.id && other.groupId === automation.groupId && other.lifecycle !== 'removed')
    .flatMap((other) => other.spec.triggers.filter((trigger) => trigger.kind === 'data_uploaded').flatMap((trigger) => {
      const watched = `${trigger.bucket}/${trigger.prefix ?? ''}`
      return targets.filter((target) => target.startsWith(watched) || watched.startsWith(target)).map((target) => `${automation.name} writes to ${target}, where ${other.name} starts.`)
    }))
  const [triggersAdded, triggersRemoved] = listDiff(before.triggers, after.triggers)
  const [conditionsAdded, conditionsRemoved] = listDiff(before.conditions.items, after.conditions.items)
  return {
    pending: automation.pending !== null,
    revision: automation.revision,
    triggers_added: triggersAdded,
    triggers_removed: triggersRemoved,
    conditions_added: conditionsAdded,
    conditions_removed: conditionsRemoved,
    conditions_mode_before: automation.approvedBy ? before.conditions.mode : null,
    conditions_mode_after: after.conditions.mode,
    read_added: pair('read')[0], read_removed: pair('read')[1],
    write_added: pair('write')[0], write_removed: pair('write')[1],
    metadata_added: pair('metadata')[0], metadata_removed: pair('metadata')[1],
    workflows_added: pair('workflows')[0], workflows_removed: pair('workflows')[1],
    audiences_added: pair('audiences')[0], audiences_removed: pair('audiences')[1],
    secrets_added: pair('secrets')[0], secrets_removed: pair('secrets')[1],
    allow_downgrade_before: before.scope.allow_downgrade, allow_downgrade_after: after.scope.allow_downgrade,
    outside_input_before: before.scope.allow_outside_input, outside_input_after: after.scope.allow_outside_input,
    stages_added: names(after).filter((name) => !names(before).includes(name)),
    stages_removed: names(before).filter((name) => !names(after).includes(name)),
    stages_changed: after.stages.filter((stage) => before.stages.some((other) => other.name === stage.name && JSON.stringify(other) !== JSON.stringify(stage))).map((stage) => stage.name),
    limits_before: automation.approvedBy ? before.scope.limits : null,
    limits_after: after.scope.limits,
    outside_input: after.scope.allow_outside_input,
    unsandboxed: false,
    loop_warnings: loops,
    applet_warnings: [],
    linked_applets: [],
  }
}

async function checkAutomation(context: Context): Promise<Response> {
  const { automation } = readable(context)
  const body = await readJson<{ sample_values?: Record<string, unknown> | null }>(context).catch(() => ({ sample_values: null }))
  const spec = automation.pending?.spec ?? automation.spec
  const diagnostics: string[] = []
  const problem = specProblem(spec)
  if (problem) diagnostics.push(problem)
  const workflows = workflowArea(context.state).workflows
  for (const entry of spec.scope.workflows) {
    if (!workflows.find((workflow) => workflow.id === entry.workflow_id)?.versions.some((version) => version.number === entry.version)) diagnostics.push(`workflow ${entry.workflow_id} version ${entry.version} is not known`)
  }
  const file = String(body.sample_values?.key ?? 'sample.fastq.gz').split('/').pop()
  const date = new Date(context.state.now()).toISOString().slice(0, 10)
  const copyPreviews = spec.stages.filter((stage) => stage.kind === 'copy').map((stage) => {
    const key = String(stage.dest_template).replace('{date}', date).replace('{run_id}', '01K00000000000000000000000').replace('{filename}', file ?? '')
    const inside = spec.scope.write.some((path) => path.includes(`/${stage.dest_bucket}/`) && key.startsWith(path.split(`/${stage.dest_bucket}/`)[1]!.replace(/\*\*$/, '')))
    if (!inside) diagnostics.push(`copy \`${stage.name}\` path \`${stage.dest_bucket}/${key}\` is outside scope.write`)
    return { stage: stage.name, dest_bucket: String(stage.dest_bucket), sample_key: key, within_scope: inside }
  })
  return json({ ok: !diagnostics.length, diagnostics, outside_input: spec.scope.allow_outside_input, unsandboxed: false, copy_previews: copyPreviews, workflows_checked: spec.scope.workflows.length })
}

/** The label of a trigger node (graph.rs trigger_label). */
function triggerLabel(trigger: Spec['triggers'][number]): string {
  if (trigger.kind === 'manual') return 'Manual start'
  if (trigger.kind === 'data_uploaded') return `${trigger.bucket}/${trigger.prefix ?? ''}`
  if (trigger.kind === 'run_finished') return `Workflow ${trigger.workflow_id}`
  if (trigger.kind === 'applet_submission') return trigger.applet_id ? `Applet ${trigger.applet_id}` : 'Any linked applet'
  if (trigger.every === 'week') return `${daysText((trigger.days as string[] | undefined) ?? [])} at ${trigger.at} ${trigger.zone}`
  if (trigger.every === 'hours') return `Every ${trigger.hours ?? 1} ${trigger.hours === 1 || trigger.hours === undefined ? 'hour' : 'hours'} from ${trigger.at} ${trigger.zone}`
  return `Every day at ${trigger.at} ${trigger.zone}`
}

function graphBody(automation: AutomationEntry) {
  const spec = automation.pending?.spec ?? automation.spec
  const needs = needsOf(spec.stages)
  const nodes = [
    ...spec.triggers.map((trigger, index) => ({ id: `trigger:${index}`, kind: 'input', label: triggerLabel(trigger), tool: trigger.kind, version: null })),
    ...spec.stages.map((stage) => ({ id: `stage:${stage.name}`, kind: stage.kind === 'run' ? 'subworkflow' : stage.kind === 'copy' || stage.kind === 'dataset' ? 'output' : 'step', label: stage.name, tool: stage.kind, version: stage.kind === 'run' ? `v${stage.version}` : null })),
  ]
  const edges = spec.stages.flatMap((stage, index) => (needs[index]!.length
    ? needs[index]!.map((need) => ({ from: { node: `stage:${need}`, port: stage.when ?? 'passed' }, to: { node: `stage:${stage.name}`, port: 'in' }, scatter: null, fit: null }))
    : spec.triggers.map((_, at) => ({ from: { node: `trigger:${at}`, port: 'fire' }, to: { node: `stage:${stage.name}`, port: 'in' }, scatter: null, fit: null }))))
  return { nodes, edges, complete: true }
}

interface SaveBody {
  group_id: string
  workflow: { workflow_id?: string; name?: string; description?: string | null; language?: WorkflowEntry['language']; visibility?: 'group' | 'public'; message?: string; source?: Record<string, unknown> }
  automation: { automation_id?: string; expected_revision?: number; name?: string; description?: string; spec?: unknown; pin_version?: boolean }
}

// Every check runs before the first write, so a refusal leaves the workflow and the automation as they were.
async function saveBundle(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<SaveBody>(context)
  requireUlid(body.group_id ?? '', 'group_id')
  if (!canChange(person, context.state, body.group_id)) refuse(403, 'Forbidden')
  const area = workflowArea(context.state)
  const spec = checkedSpecLoose(body.automation?.spec)
  requireFeatures(context, body.group_id, ['workflows', 'automations'], spec)
  const existing = body.automation.automation_id ? readable(context, body.automation.automation_id).automation : null
  if (existing && existing.groupId !== body.group_id) refuse(400, 'automation belongs to a different group')
  if (existing && typeof body.automation.expected_revision !== 'number') refuse(400, 'expected_revision is required when updating an automation')
  if (existing) checkRevision(existing, body.automation.expected_revision)
  let workflow: WorkflowEntry
  let version: VersionEntry | null = null
  if (body.workflow.workflow_id) {
    requireUlid(body.workflow.workflow_id, 'workflow_id')
    workflow = area.workflows.find((entry) => entry.id === body.workflow.workflow_id) ?? refuse(404, 'Not found')
    if (workflow.groupId !== body.group_id) refuse(400, 'workflow belongs to a different group')
    if (body.workflow.source) version = nextVersion(context, person, workflow, { ...body.workflow.source, message: body.workflow.message })
  } else {
    if (!body.workflow.source) refuse(400, 'creating a new workflow requires a workflow source')
    const made = addWorkflow(context, person, { group_id: body.group_id, name: body.workflow.name, description: body.workflow.description, language: body.workflow.language, visibility: body.workflow.visibility, message: body.workflow.message, ...body.workflow.source })
    workflow = made.workflow
    version = made.version
  }
  if (workflow.automationId && workflow.automationId !== existing?.id) refuse(409, 'workflow is already linked to another automation')
  const target = version?.number ?? workflow.versions.length
  if (target > 0) pinSpec(spec, workflow.id, target, body.automation.pin_version !== false && version !== null)
  const problem = specProblem(spec)
  if (problem) refuse(400, problem)
  const automation = existing ?? draftOf(context, person, { group_id: body.group_id, name: body.automation.name, description: body.automation.description, spec })
  if (existing) applyUpdate(existing, person, context.state.now(), { name: body.automation.name, description: body.automation.description, spec })
  if (body.workflow.workflow_id) {
    if (body.workflow.name !== undefined) workflow.name = body.workflow.name.trim() || refuse(400, 'a workflow needs a name')
    if (body.workflow.description !== undefined) workflow.description = body.workflow.description?.trim() || null
    if (body.workflow.visibility) workflow.visibility = body.workflow.visibility
  } else area.workflows.push(workflow)
  if (version && body.workflow.workflow_id) workflow.versions.push(version)
  if (version) workflow.updatedAtMs = version.createdAtMs
  if (!existing) area.automations.push(automation)
  relink(context, automation, workflow)
  context.state.changed()
  return json({
    workflow: workflowSummary(context.state, person, workflow),
    version: version ? createdBody(workflow, version) : null,
    automation: automationBody(automation),
    identity_synced: automation.lifecycle !== 'active' || automation.account !== null,
  })
}

// The save checks the spec after it pinned the run stages, so a nil workflow id passes here.
function checkedSpecLoose(raw: unknown): Spec {
  if (!raw || typeof raw !== 'object') refuse(400, 'the automation part needs a spec')
  return normalSpec(raw as Partial<Spec>)
}
