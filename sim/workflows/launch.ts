// Starting a workflow run: the request's checks, the placement plan and the run it admits.
import type { PinnedInput, WorkflowRunOutput, WorkflowRunPlan, WorkflowRunRequest, WorkflowStepPlan } from '../../src/lib/api/workflows'
import type { Context } from '../context'
import { hashParts } from '../random'
import { refuse } from '../router'
import type { SimState } from '../state'
import type { Person, WorldNode } from '../world'
import { checkValues } from './check'
import type { RunEntry, StepPlan } from './runs'
import { canChange, requireUlid, versionOf, visibleWorkflow, type VersionEntry, type WorkflowEntry } from './store'

const STAGE_BYTES_PER_SECOND = 50 * 1024 * 1024

export interface CheckedRequest {
  groupId: string
  workflow: WorkflowEntry
  version: VersionEntry
  values: Record<string, unknown>
  inputs: Record<string, PinnedInput | PinnedInput[]> | null
  output: WorkflowRunOutput | null
  crate: boolean
}

/** The checks plan and start share; a start also needs an output it may write. */
export function checkRequest(context: Context, person: Person, body: WorkflowRunRequest, start: boolean): CheckedRequest {
  const { state } = context
  requireUlid(body.group_id ?? '', 'group_id')
  requireUlid(body.workflow_id ?? '', 'workflow_id')
  if (!state.world.groups.some((group) => group.id === body.group_id && group.members.includes(person.id))) refuse(404, 'Not found')
  const workflow = visibleWorkflow(context, person, body.workflow_id)
  if (!/^\d+$/.test(String(body.version ?? ''))) refuse(400, 'version is no number')
  const version = versionOf(workflow, String(body.version))
  if (!body.values || typeof body.values !== 'object' || Array.isArray(body.values)) refuse(400, 'values must be an object')
  if (body.placement?.node_id && body.placement.node_id !== context.node.id) refuse(400, 'the run is placed on the node that takes the request; send it there')
  for (const pin of Object.values(body.inputs ?? {}).flat()) {
    const bucket = state.world.buckets.find((entry) => entry.name === pin.bucket) ?? refuse(400, `the input bucket ${pin.bucket} does not exist`)
    if (bucket.nodeSlug === context.node.slug && !state.group(bucket.groupId).members.includes(person.id)) refuse(403, 'Forbidden')
  }
  if (start) {
    if (!canChange(person, state, body.group_id)) refuse(403, 'Forbidden')
    const output = body.output ?? refuse(400, 'a run needs an output bucket')
    const bucket = state.world.buckets.find((entry) => entry.name === output.bucket) ?? refuse(400, `the output bucket ${output.bucket} does not exist`)
    if (!state.group(bucket.groupId).members.includes(person.id)) refuse(403, 'Forbidden')
  }
  return { groupId: body.group_id, workflow, version, values: body.values as Record<string, unknown>, inputs: body.inputs ?? null, output: body.output ?? null, crate: body.provenance?.crate === true }
}

export function computeNode(state: SimState): WorldNode {
  return state.world.nodes.find((node) => node.compute) ?? state.world.nodes[0]!
}

/** The steps of a version in the order they run: a step after every step it reads from. */
export function stepOrder(version: VersionEntry): string[] {
  const graph = version.inspection.graph
  const steps = graph.nodes.filter((node) => node.kind === 'step' || node.kind === 'subworkflow').map((node) => node.id)
  const ordered: string[] = []
  while (ordered.length < steps.length) {
    const ready = steps.filter((step) => !ordered.includes(step) && graph.edges.every((edge) => edge.to.node !== step || !steps.includes(edge.from.node) || ordered.includes(edge.from.node)))
    if (!ready.length) return [...ordered, ...steps.filter((step) => !ordered.includes(step))]
    ordered.push(...ready)
  }
  return ordered
}

export function planRun(state: SimState, checked: CheckedRequest): WorkflowRunPlan {
  const values = checkValues(checked.version.inspection.schema, checked.values)
  if (!values.ok) return { complete: false, tasks: [], diagnostics: values.diagnostics.map((entry) => ({ ...entry, severity: 'error' })) as WorkflowRunPlan['diagnostics'], rejected: [] }
  const compute = computeNode(state)
  const graph = checked.version.inspection.graph
  const pins = Object.values(checked.inputs ?? {}).flat()
  const away = pins.filter((pin) => state.world.buckets.find((bucket) => bucket.name === pin.bucket)?.nodeSlug !== compute.slug)
  const bytes = away.reduce((sum, pin) => {
    const bucket = state.world.buckets.find((entry) => entry.name === pin.bucket)
    const head = bucket ? state.store.head(bucket, pin.key, pin.version_id) : null
    return sum + (head?.size ?? 0)
  }, 0)
  const tasks = stepOrder(checked.version).map((step): WorkflowStepPlan => {
    const readsInputs = graph.edges.some((edge) => edge.to.node === step && edge.from.node.startsWith('input:')) || !graph.edges.some((edge) => edge.to.node === step)
    if (!readsInputs) return { step, node_id: compute.id, mode: 'placed_at_runtime', bytes: null, transfer_ms: null, cached: false, task_count: 1 }
    const mode = away.length ? 'data_to_compute' : 'compute_to_data'
    return { step, node_id: compute.id, mode, bytes: away.length ? bytes : 0, transfer_ms: away.length ? Math.ceil((bytes / STAGE_BYTES_PER_SECOND) * 1000) : 0, cached: false, task_count: 1 }
  })
  const rejected = state.world.nodes.filter((node) => !node.compute).map((node) => ({ node_id: node.id, verdict: 'the node runs no compute' }))
  return { complete: graph.complete && !tasks.some((task) => task.mode === 'placed_at_runtime'), tasks, diagnostics: [], rejected }
}

/** The file names a run delivers: the outputs of a composed workflow, or what the code writes. */
export function outputNames(version: VersionEntry): string[] {
  const outputs = version.inspection.graph.nodes.filter((node) => node.kind === 'output')
  if (outputs.length) {
    return outputs.map((node) => {
      const edge = version.inspection.graph.edges.find((entry) => entry.to.node === node.id)
      const port = version.inspection.graph.nodes.find((entry) => entry.id === edge?.from.node)?.outputs?.find((entry) => entry.name === edge?.from.port)
      const term = port?.format && 'terms' in port.format ? port.format.terms[0] ?? '' : ''
      const extension = term.endsWith('2331') ? 'html' : term.endsWith('1930') ? 'fastq' : term.endsWith('3475') ? 'tsv' : 'txt'
      return `${node.label}.${extension}`
    })
  }
  if (version.language === 'nextflow') return ['counts.tsv', 'pipeline_info/execution_report.html']
  if (version.language === 'snakemake') return ['results/asv_table.tsv']
  if (version.language === 'cwl') return ['said.txt']
  return ['results.txt']
}

/** A new run of a checked request on the answering node, its steps placed on the compute node. */
export function admitRun(context: Context, person: Person, checked: CheckedRequest, plan: WorkflowRunPlan): RunEntry {
  const { state } = context
  const id = state.nextId('run')
  const compute = computeNode(state)
  const failing = checked.version.inspection.check.diagnostics.find((entry) => entry.severity === 'error' && entry.node)
  const steps: StepPlan[] = plan.tasks.map((task) => ({
    step: task.step,
    tool: checked.version.inspection.graph.nodes.find((node) => node.id === task.step)?.tool ?? null,
    nodeSlug: compute.slug,
    mode: task.mode === 'placed_at_runtime' ? 'compute_to_data' : task.mode,
    taskMs: [4000 + (hashParts(id, task.step) % 6000)],
    cached: false,
  }))
  return {
    id,
    groupId: checked.groupId,
    workflowId: checked.workflow.id,
    version: checked.version.number,
    workflowName: checked.workflow.name,
    nodeSlug: context.node.slug,
    copies: [],
    createdAtMs: state.now(),
    createdBy: person.id,
    values: checked.values,
    inputs: checked.inputs,
    output: checked.output,
    crate: checked.crate,
    steps,
    // A version whose check refuses a step fails there, as the coordinator would.
    fail: failing && steps.some((step) => step.step === failing.node) ? { step: failing.node!, task: 0, message: failing.message, exitCode: 1 } : null,
    cancelAtMs: null,
    protected: false,
    unplaced: false,
    lineage: id,
    resumes: null,
    repeats: null,
    delivered: null,
    outputNames: outputNames(checked.version),
    automation: null,
  }
}
