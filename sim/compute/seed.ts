// Example runs, notebook sessions and system jobs of the example people, made from the seed.
// Their times count back from when the area is first used, so they stay recent on every start.
import { isoTime } from '../context'
import { makeUlid } from '../random'
import type { SimState } from '../state'
import type { Bucket, Group } from '../world'
import { cellAnswer, openSession, type SessionRecord } from './kernel'
import { transferOf, type JobSpec, type Plan, type SimJob } from './model'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

interface Draft {
  person: string
  group: string
  kind?: string
  /** Minutes before the area's start. */
  ago: number
  plan: Partial<Plan> & Pick<Plan, 'runMs'>
  spec?: Partial<JobSpec>
  home?: 'n1' | 'n2' | 'n3'
  cancelAfter?: number
  runtime?: string
  target?: 'n1' | 'n2' | 'n3'
  progress?: { unit: string; total?: number }
  result?: Record<string, unknown>
  awaiting?: 'n2'
  output?: { key: string; path: string }
}

export function seedJobs(state: SimState): { jobs: SimJob[]; sessions: Map<string, SessionRecord> } {
  const anchor = state.now()
  const world = state.world
  const jobs: SimJob[] = []
  const sessions = new Map<string, SessionRecord>()
  const groupNamed = (name: string) => world.groups.find((group) => group.name === name)
  const bucketOn = (group: Group, slug: string): Bucket | undefined => world.buckets.find((bucket) => bucket.groupId === group.id && bucket.nodeSlug === slug)
  const personNamed = (name: string) => world.people.find((person) => person.name === name)

  DRAFTS.forEach((draft, index) => {
    const group = groupNamed(draft.group)
    const person = personNamed(draft.person)
    if (!group || !person) return
    const home = draft.home ?? 'n3'
    const results = bucketOn(group, home)
    const raw = bucketOn(group, 'n1')
    if (!results || !raw) return
    const submittedMs = anchor - draft.ago * MINUTE
    const kind = draft.kind ?? 'execution'
    const plan: Plan = { queueMs: 30_000, prepareMs: 40_000, fate: 'succeeded', exitCode: 0, stdout: '', stderr: '', ...draft.plan }
    const started = submittedMs + plan.queueMs + plan.prepareMs
    plan.stdout = stamp(plan.stdout, started)
    plan.stderr = stamp(plan.stderr, started + plan.runMs - plan.stderr.split('\n').length * 1_700)
    const output = draft.output ?? { key: 'results/output.tsv', path: '/outputs/output.tsv' }
    const spec: JobSpec = {
      image: 'docker.io/library/python:3.13-slim',
      command: ['python', '/inputs/script.py'],
      env: {},
      tags: { 'aruna-engine.org/group': group.id },
      workdir: '/work',
      resources: { cpu_cores: 2, ram_gb: 4 },
      inputs: [{ name: 'samples.csv', url: `s3://${raw.name}/metadata/samples.csv`, path: '/inputs/samples.csv' }],
      outputs: [{ name: output.path.split('/').pop(), url: `s3://${results.name}/${output.key}`, path: output.path }],
      ...draft.spec,
    }
    const id = makeUlid(submittedMs, state.seed, 'job', index)
    const job: SimJob = {
      id,
      kind,
      userId: person.id,
      groupId: group.id,
      home: kind === 'execution' ? home : (draft.target ?? home),
      executor: kind === 'execution' ? 'n3' : null,
      submittedMs,
      plan,
      cancelMs: draft.cancelAfter === undefined ? null : submittedMs + draft.cancelAfter * MINUTE,
      deleted: false,
      spec: kind === 'execution' ? spec : { ...spec, inputs: [], outputs: [] },
      workspace: draft.runtime ? { mode: 'existing', bucket: results.name } : { mode: 'none' },
      progress: draft.progress ?? { unit: 'phases' },
      transfer: 0,
      written: kind === 'execution' ? null : [],
    }
    if (draft.runtime) {
      job.runtime = draft.runtime
      job.spec.tags = { 'aruna-engine.org/group': group.id, 'aruna-engine.org/session': 'notebook', 'aruna-engine.org/session-runtime': draft.runtime }
    }
    if (draft.result) job.result = draft.result
    if (kind !== 'execution') job.target = { bucket: bucketOn(group, draft.target ?? home)?.name ?? results.name, path: 'raw/' }
    if (draft.awaiting) {
      const locked = bucketOn(group, draft.awaiting)
      if (locked) job.awaiting = { bucket: locked.name, node: draft.awaiting, groupId: group.id }
    }
    if (kind === 'execution') job.transfer = transferOf(job.spec.inputs, world, 'n3', (name, key) => {
      const bucket = world.buckets.find((entry) => entry.name === name)
      return bucket ? state.store.head(bucket, key)?.size ?? null : null
    })
    jobs.push(job)
    if (draft.runtime) {
      const session = openSession(job, 1_800_000)
      const at = submittedMs + 5 * MINUTE
      session.cells.push({ cellId: 'cell-1', code: 'print("Reading the sample sheet")', submittedMs: at, seq: ++session.seq })
      session.cells.push({ cellId: 'cell-2', code: 'import pandas as pd\nsamples = pd.read_csv("data/metadata/samples.csv")\nsamples.head()', submittedMs: at + 20_000, seq: ++session.seq })
      job.plan.runMs = at + 20_000 + session.idleAfterMs - started
      sessions.set(job.id, session)
      writeNotebook(state, results, job, session)
    }
  })
  return { jobs: jobs.sort((left, right) => right.submittedMs - left.submittedMs), sessions }
}

/** The notebook file of a seeded session, so the Notebooks tab finds it and it attaches to its kernel. */
function writeNotebook(state: SimState, bucket: Bucket, job: SimJob, session: SessionRecord) {
  const cells = session.cells.map((cell, index) => ({
    id: cell.cellId,
    cell_type: 'code',
    source: cell.code,
    outputs: cellAnswer(cell.code, job.runtime ?? '').outputs.map((output) => (output.output_type === 'execute_result' ? { ...output, execution_count: index + 1 } : output)),
    execution_count: index + 1,
    metadata: {},
  }))
  const aruna = { version: 1, runtime: job.runtime, workspace_bucket: bucket.name, group_id: job.groupId, job_id: job.id, executor_node_id: state.node('n3').id, mount: session.mount }
  const text = JSON.stringify({ cells, metadata: { aruna }, nbformat: 4, nbformat_minor: 5 }, null, 1)
  state.store.put(bucket, `notebooks/${job.spec.name}`, new TextEncoder().encode(text), 'application/x-ipynb+json', job.userId)
}

/** Puts a time in front of each line, as a node's executor log carries it. */
function stamp(text: string, fromMs: number): string {
  if (!text) return ''
  return text.split('\n').map((line, index) => `${isoTime(fromMs + index * 1_700)} ${line}`).join('\n') + '\n'
}

const TOOL = (name: string, image: string, command: string[], description?: string): Partial<JobSpec> => ({ name, image, command, ...(description ? { description } : {}) })

const DRAFTS: Draft[] = [
  {
    person: 'Lena Fischer', group: 'Plant genomics', ago: 180,
    plan: { runMs: 14 * MINUTE, stdout: 'Reading /inputs/samples.csv\nCounting reads in 24 samples\nWrote /outputs/counts.tsv (24 rows)' },
    spec: TOOL('Count reads per sample', 'quay.io/biocontainers/samtools:1.21--h50ea8bc_0', ['samtools', 'idxstats', '/inputs/samples.csv'], 'Read counts of the drought trial'),
    output: { key: 'results/read-counts/counts.tsv', path: '/outputs/counts.tsv' },
  },
  {
    person: 'Lena Fischer', group: 'Climate models', ago: 25,
    plan: { runMs: 6 * HOUR },
    spec: TOOL('Plot yield by condition', 'docker.io/library/python:3.13-slim', ['python', '/inputs/plot_yield.py'], 'Python script'),
    output: { key: 'results/yield/', path: '/outputs/*.png' },
  },
  {
    person: 'Lena Fischer', group: 'Plant genomics', ago: 300,
    plan: {
      runMs: 22 * MINUTE, fate: 'failed', exitCode: 1,
      stdout: 'Reading 12 read pairs\nBuilding the de Bruijn graph with k=55',
      stderr: 'Traceback (most recent call last):\n  File "/opt/spades/bin/spades.py", line 412, in main\n    assembler.run(reads)\nMemoryError: the graph needs 18 GiB, 4 GiB were requested',
      error: { message: 'The container exited with code 1.', kind: 'permanent' },
    },
    spec: TOOL('Assemble contigs', 'quay.io/biocontainers/spades:4.0.0--h5fb382e_1', ['spades.py', '-1', '/inputs/samples.csv', '-o', '/outputs']),
  },
  {
    person: 'Lena Fischer', group: 'Plant genomics', ago: 8, home: 'n1',
    plan: { queueMs: 10 * HOUR, runMs: 30 * MINUTE },
    spec: TOOL('Align reads to reference', 'quay.io/biocontainers/bwa:0.7.18--he4a0461_1', ['bwa', 'mem', '/inputs/reference.fa', '/inputs/samples.csv']),
    output: { key: 'results/alignments/aligned.sam', path: '/outputs/aligned.sam' },
  },
  {
    person: 'Lena Fischer', group: 'Plant genomics', ago: 90, cancelAfter: 10,
    plan: { runMs: 2 * HOUR },
    spec: TOOL('Trim adapters', 'quay.io/biocontainers/cutadapt:4.9--py312hf67a6ed_0', ['cutadapt', '-a', 'AGATCGGAAGAGC', '/inputs/samples.csv']),
  },
  {
    person: 'Lena Fischer', group: 'Plant genomics', ago: 40, awaiting: 'n2',
    plan: { runMs: HOUR, stuck: 'awaiting_key' },
    spec: TOOL('Call variants', 'quay.io/biocontainers/bcftools:1.21--h3a4d415_1', ['bcftools', 'call', '-mv', '/inputs/samples.csv']),
  },
  {
    person: 'Lena Fischer', group: 'Climate models', ago: 120,
    plan: { runMs: HOUR, stuck: 'not_run', error: { message: 'No executor of the realm accepts images for linux/arm64.', kind: 'permanent' } },
    spec: TOOL('Index reference', 'ghcr.io/example/indexer:2.1-arm64', ['indexer', '/inputs/samples.csv']),
  },
  {
    person: 'Lena Fischer', group: 'Plant genomics', ago: 360,
    plan: { runMs: HOUR, stuck: 'indeterminate', error: { message: 'The executing node stopped answering, so the outcome of the run is not known.', kind: 'retryable' } },
    spec: TOOL('Merge counts', 'docker.io/library/python:3.13-slim', ['python', '/inputs/merge.py']),
  },
  {
    person: 'Lena Fischer', group: 'Plant genomics', ago: 15, runtime: 'python-notebook',
    plan: { queueMs: 2_000, prepareMs: 3_000, runMs: HOUR },
    spec: { name: 'drought-trial.ipynb', image: 'ghcr.io/arunaengine/aruna-session-python:0.2.0', command: ['/opt/aruna/session-start'], env: { PYTHONUNBUFFERED: '1' }, tags: {}, inputs: [], outputs: [] },
  },
  {
    person: 'Lena Fischer', group: 'Plant genomics', ago: 600, kind: 'staging', target: 'n1',
    plan: { runMs: 4 * MINUTE }, progress: { unit: 'items', total: 24 }, result: { completed_items: 24, failed_items: 0 },
  },
  {
    person: 'Lena Fischer', group: 'Plant genomics', ago: 10, kind: 'copy_object', target: 'n2',
    plan: { runMs: 40 * MINUTE }, progress: { unit: 'bytes', total: 2_576_980_378 },
  },
  {
    person: 'Lena Fischer', group: 'Climate models', ago: 1_300, kind: 'staging', target: 'n1',
    plan: { runMs: 6 * MINUTE, fate: 'failed', exitCode: null, error: { message: '3 of 40 items could not be read from the source.', kind: 'permanent' } },
    progress: { unit: 'items', total: 40 }, result: { completed_items: 37, failed_items: 3 },
  },
  {
    person: 'Maria Keller', group: 'Soil microbiome', ago: 60,
    plan: { runMs: 3 * HOUR },
    spec: TOOL('Classify soil reads', 'quay.io/biocontainers/kraken2:2.1.3--pl5321h077b44d_4', ['kraken2', '--db', '/refs/standard', '/inputs/samples.csv']),
  },
  {
    person: 'Maria Keller', group: 'Imaging core', ago: 1_560,
    plan: { runMs: 48 * MINUTE, stdout: 'Loaded 2 images\nSegmented 2 images, 418 roots found' },
    spec: TOOL('Segment root images', 'docker.io/biocontainers/cellpose:3.0.10', ['cellpose', '--dir', '/inputs', '--save_png']),
    output: { key: 'results/segmentation/', path: '/outputs/*.png' },
  },
  {
    person: 'Maria Keller', group: 'Soil microbiome', ago: 30, kind: 'harvest', target: 'n1',
    plan: { runMs: 2 * HOUR }, progress: { unit: 'records', total: 5_000 },
  },
  {
    person: 'Maria Keller', group: 'Imaging core', ago: 700, kind: 'storage_purge', target: 'n2',
    plan: { runMs: 3 * MINUTE }, progress: { unit: 'entries', total: 112 },
  },
  {
    person: 'Jonas Weber', group: 'Plant genomics', ago: 200,
    plan: { runMs: 1_000, fate: 'failed', exitCode: null, error: { message: 'The image could not be pulled: manifest unknown.', kind: 'permanent' } },
    spec: TOOL('Annotate genes', 'quay.io/biocontainers/prokka:9.9', ['prokka', '/inputs/samples.csv']),
  },
  {
    person: 'Jonas Weber', group: 'Plant genomics', ago: 50,
    plan: { runMs: 5 * HOUR },
    spec: TOOL('Quantify expression', 'quay.io/biocontainers/salmon:1.10.3--haf24da9_3', ['salmon', 'quant', '-i', '/refs/index', '-r', '/inputs/samples.csv']),
  },
  {
    person: 'Tom Becker', group: 'Soil microbiome', ago: 400,
    plan: { runMs: 9 * MINUTE, stdout: 'Rarefying 18 samples to 10000 reads\nWrote /outputs/rarefied.tsv' },
    spec: TOOL('Rarefy samples', 'docker.io/library/r-base:4.4.2', ['Rscript', '/inputs/rarefy.R']),
    output: { key: 'results/rarefied.tsv', path: '/outputs/rarefied.tsv' },
  },
  // Sessions of a second person, after the others so no seeded id moves; the older one ended idle.
  {
    person: 'Jonas Weber', group: 'Plant genomics', ago: 12, runtime: 'python-notebook',
    plan: { queueMs: 2_000, prepareMs: 3_000, runMs: HOUR },
    spec: { name: 'expression-check.ipynb', image: 'ghcr.io/arunaengine/aruna-session-python:0.2.0', command: ['/opt/aruna/session-start'], env: { PYTHONUNBUFFERED: '1' }, tags: {}, inputs: [], outputs: [] },
  },
  {
    person: 'Jonas Weber', group: 'Plant genomics', ago: 240, runtime: 'python-notebook',
    plan: { queueMs: 2_000, prepareMs: 3_000, runMs: HOUR },
    spec: { name: 'leaf-area.ipynb', image: 'ghcr.io/arunaengine/aruna-session-python:0.2.0', command: ['/opt/aruna/session-start'], env: { PYTHONUNBUFFERED: '1' }, tags: {}, inputs: [], outputs: [] },
  },
  // A failed run the connected node keeps itself, also after the others: its log names the reason.
  {
    person: 'Lena Fischer', group: 'Plant genomics', ago: 100, home: 'n1',
    plan: {
      runMs: 9 * MINUTE, fate: 'failed', exitCode: 1,
      stdout: 'Sorting /inputs/samples.csv by position',
      stderr: '[bam_sort_core] writing 12 temporary files\n[bam_sort_core] merging from 12 files and 4 in-memory blocks\n[E::bam_sort_core] could not allocate the merge buffer\nsamtools sort: the merge needs 18 GiB, 4 GiB were requested',
      error: { message: 'The container exited with code 1.', kind: 'permanent' },
    },
    spec: TOOL('Sort alignments', 'quay.io/biocontainers/samtools:1.21--h50ea8bc_0', ['samtools', 'sort', '/inputs/samples.csv']),
    output: { key: 'results/sorted/sorted.bam', path: '/outputs/sorted.bam' },
  },
]
