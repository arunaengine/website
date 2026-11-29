// The example runs of the seed, in every state the portal knows, placed around the time of first use.
import type { PinnedInput } from '../../src/lib/api/workflows'
import { makeUlid } from '../random'
import type { SimState } from '../state'
import { writersOf, type Group } from '../world'
import { computeNode, outputNames, stepOrder } from './launch'
import type { RunEntry, StepPlan } from './runs'
import type { WorkflowEntry } from './store'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

interface Example {
  key: string
  workflow: string
  version: number
  agoMs: number
  /** Milliseconds per task of each step, in step order; a list runs a scatter. */
  taskMs: Array<number | number[]>
  fail?: { step: number; message: string; exitCode: number }
  cancelAfterMs?: number
  protected?: boolean
  unplaced?: boolean
  copies?: string[]
}

const EXAMPLES: Example[] = [
  { key: 'done', workflow: 'quality', version: 3, agoMs: 2 * 24 * HOUR, taskMs: [3 * MINUTE, 6 * MINUTE, MINUTE] },
  { key: 'running', workflow: 'quality', version: 3, agoMs: 6 * MINUTE, taskMs: [4 * MINUTE, 45 * MINUTE, 5 * MINUTE] },
  { key: 'failed', workflow: 'rnaseq', version: 2, agoMs: 26 * HOUR, taskMs: [5 * MINUTE, 12 * MINUTE, 3 * MINUTE], fail: { step: 1, message: 'EXITING because of FATAL ERROR: could not open genome file index/SA', exitCode: 104 } },
  { key: 'cancelled', workflow: 'amplicons', version: 1, agoMs: 3 * HOUR, taskMs: [4 * MINUTE, 20 * MINUTE, 2 * MINUTE], cancelAfterMs: 11 * MINUTE },
  { key: 'quality-failed', workflow: 'quality', version: 3, agoMs: 5 * 24 * HOUR, taskMs: [3 * MINUTE, 2 * MINUTE, MINUTE], fail: { step: 1, message: 'FastQC stopped: S03_R1.fastq.gz ends early, the gzip stream is truncated', exitCode: 2 } },
  { key: 'protected', workflow: 'quality', version: 2, agoMs: 4 * 24 * HOUR, taskMs: [2 * MINUTE, 4 * MINUTE, MINUTE], protected: true },
  { key: 'scatter', workflow: 'quality', version: 3, agoMs: 7 * HOUR, taskMs: [3 * MINUTE, Array.from({ length: 32 }, (_, index) => 2 * MINUTE + index * 7000), 2 * MINUTE] },
  { key: 'elsewhere', workflow: 'hello', version: 1, agoMs: 20 * MINUTE, taskMs: [3 * HOUR], copies: ['n2'] },
  { key: 'unplaced', workflow: 'rnaseq', version: 1, agoMs: 5 * 24 * HOUR, taskMs: [4 * MINUTE, 9 * MINUTE, 2 * MINUTE], unplaced: true },
]

const KEYS: Record<string, string> = { quality: 'Read quality', rnaseq: 'RNA-seq counts', amplicons: 'Soil amplicons', hello: 'Say hello' }

/** The runs of the first groups; bulk groups of a large realm start without runs. */
export function seedRuns(state: SimState, workflows: WorkflowEntry[]): RunEntry[] {
  return state.world.groups.slice(0, 4).flatMap((group) => EXAMPLES.flatMap((example) => {
    const workflow = workflows.find((entry) => entry.groupId === group.id && entry.name === KEYS[example.workflow])
    const version = workflow?.versions.find((entry) => entry.number === example.version)
    return workflow && version ? [exampleRun(state, group, workflow, example)] : []
  }))
}

function exampleRun(state: SimState, group: Group, workflow: WorkflowEntry, example: Example): RunEntry {
  const version = workflow.versions.find((entry) => entry.number === example.version)!
  const createdAtMs = state.now() - example.agoMs
  const compute = computeNode(state)
  const id = makeUlid(createdAtMs, state.seed, 'run', group.id, example.key)
  const order = stepOrder(version)
  const steps: StepPlan[] = order.map((step, index) => ({
    step,
    tool: version.inspection.graph.nodes.find((node) => node.id === step)?.tool ?? null,
    nodeSlug: compute.slug,
    mode: index === 0 ? 'data_to_compute' : 'compute_to_data',
    taskMs: [example.taskMs[index] ?? MINUTE].flat(),
    cached: false,
  }))
  const raw = state.world.buckets.find((bucket) => bucket.groupId === group.id && bucket.nodeSlug === 'n1')
  const results = state.world.buckets.find((bucket) => bucket.groupId === group.id && bucket.nodeSlug === compute.slug)
  const fail = example.fail ? { step: steps[example.fail.step]!.step, task: 0, message: example.fail.message, exitCode: example.fail.exitCode } : null
  return {
    id,
    groupId: group.id,
    workflowId: workflow.id,
    version: version.number,
    workflowName: workflow.name,
    nodeSlug: compute.slug,
    copies: example.copies ?? [],
    createdAtMs,
    createdBy: writersOf(group).at(-1) ?? group.admins[0]!,
    values: valuesOf(workflow, raw?.name ?? 'raw'),
    inputs: raw ? inputsOf(state, raw.name, workflow) : null,
    output: results ? { bucket: results.name, prefix: `runs/${example.key}/`, node_id: compute.id } : null,
    crate: false,
    steps,
    fail,
    cancelAtMs: example.cancelAfterMs ? createdAtMs + example.cancelAfterMs : null,
    protected: example.protected ?? false,
    unplaced: example.unplaced ?? false,
    lineage: id,
    resumes: null,
    repeats: null,
    delivered: null,
    outputNames: outputNames(version),
    automation: null,
  }
}

function valuesOf(workflow: WorkflowEntry, bucket: string): Record<string, unknown> {
  if (workflow.language === 'nextflow') return { input: `s3://${bucket}/metadata/samples.csv`, genome_index: `s3://${bucket}/archive/`, annotation: `s3://${bucket}/metadata/genes.gtf`, outdir: 'results' }
  if (workflow.language === 'cwl') return { message: 'Hello from the simulated node' }
  if (workflow.language === 'uwe') return { reads: [`s3://${bucket}/raw/S01_R1.fastq`, `s3://${bucket}/raw/S01_R2.fastq`] }
  return { reads: `s3://${bucket}/raw/S01_R1.fastq` }
}

// Inputs pin real versions of the bucket, so a page that opens them finds the files.
function inputsOf(state: SimState, name: string, workflow: WorkflowEntry): Record<string, PinnedInput | PinnedInput[]> | null {
  const bucket = state.world.buckets.find((entry) => entry.name === name)!
  const node = state.node(bucket.nodeSlug).id
  const pin = (key: string): PinnedInput[] => {
    const head = state.store.head(bucket, key)
    return head && !head.deleteMarker ? [{ bucket: name, key, version_id: head.versionId, source_node_id: node }] : []
  }
  if (workflow.language === 'cwl') return null
  if (workflow.language === 'nextflow') return { input: pin('metadata/samples.csv') }
  const reads = state.store.list(bucket, 'raw/', '', '', 2).objects.flatMap((entry) => pin(entry.key))
  return reads.length ? { reads } : null
}
