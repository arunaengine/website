// The compute area's state: jobs, sessions, settings, and the outputs finished runs wrote.
import { contentType, textContent } from '../content'
import { hashParts } from '../random'
import { refuse } from '../router'
import type { SimState } from '../state'
import type { Person } from '../world'
import type { SessionRecord } from './kernel'
import { isTerminal, phaseAt, type SimJob, type WrittenOutput } from './model'
import { seedJobs } from './seed'

export interface ComputeQuota {
  max_jobs?: number
  max_cpu_cores?: number
  max_ram_bytes?: number
  max_disk_bytes?: number
  max_job_cpu_cores?: number
  max_job_ram_bytes?: number
  max_job_disk_bytes?: number
  max_job_walltime_ms?: number
}

export interface ComputeConfig {
  links: Array<{ from: string; to: string; bandwidth_bytes_per_sec: number }>
  pessimistic_bandwidth_bytes_per_sec: number
  availability_stale_after_ms: number
  witness_base_delay_ms: number
  default_group_quota: ComputeQuota
  group_quotas: Array<{ group_id: string; quota: ComputeQuota }>
  catch_up_after_ms: number
  session_idle_after_ms: number
}

export interface ComputeArea {
  jobs: SimJob[]
  sessions: Map<string, SessionRecord>
  /** Which run wrote an object version, by version id. */
  origins: Map<string, { runId: string; startedBy: string }>
  config: ComputeConfig
  /** Node slugs an operator drained. */
  draining: Set<string>
}

const KIB = 1024

/** Other areas add the jobs their example data started, such as the builds of seeded applet drafts. */
export const seededJobs: Array<(state: SimState) => SimJob[]> = []

export function computeArea(state: SimState): ComputeArea {
  return state.area('compute', () => {
    const seeded = seedJobs(state)
    return {
      jobs: [...seeded.jobs, ...seededJobs.flatMap((more) => more(state))],
      sessions: seeded.sessions,
      origins: new Map(),
      config: {
        links: [
          { from: 'Giessen', to: 'Frankfurt', bandwidth_bytes_per_sec: 125_000_000 },
          { from: 'Marburg', to: 'Frankfurt', bandwidth_bytes_per_sec: 62_500_000 },
        ],
        pessimistic_bandwidth_bytes_per_sec: 12_500_000,
        availability_stale_after_ms: 300_000,
        witness_base_delay_ms: 30_000,
        default_group_quota: { max_jobs: 32, max_cpu_cores: 128 },
        group_quotas: [],
        catch_up_after_ms: 300_000,
        session_idle_after_ms: 1_800_000,
      },
      draining: new Set(),
    }
  })
}

/** The caller's own job; anybody else's and a deleted one answer 404, as the node does. */
export function ownJob(state: SimState, person: Person, id: string): SimJob {
  const job = computeArea(state).jobs.find((entry) => entry.id === id)
  if (!job || job.deleted || job.userId !== person.id) refuse(404, 'Not found')
  return job
}

/** Writes the outputs of every run that has succeeded by now; called before each request. */
export function settleRuns(state: SimState) {
  const area = computeArea(state)
  const now = state.now()
  for (const job of area.jobs) {
    if (job.written || job.kind !== 'execution') continue
    const phase = phaseAt(job, now)
    if (phase.state !== 'succeeded') continue
    job.written = job.spec.outputs.flatMap((output) => writeOutput(state, area, job, output.url, output.path, phase.finishedMs ?? now))
  }
}

function writeOutput(state: SimState, area: ComputeArea, job: SimJob, url: string, path: string, finishedMs: number): WrittenOutput[] {
  const found = /^s3:\/\/([^/]+)\/(.*)$/.exec(url)
  const bucket = found && state.world.buckets.find((entry) => entry.name === found[1])
  if (!found || !bucket) return []
  const key = found[2]!
  // A wildcard path or a folder url captures more than one file; two stand for them.
  const many = /[*?[]/.test(path) || key.endsWith('/') || key === ''
  const extension = /\*\.(\w+)$/.exec(path)?.[1] ?? 'tsv'
  const folder = key && !key.endsWith('/') ? `${key}/` : key
  const keys = many ? [`${folder}part-1.${extension}`, `${folder}part-2.${extension}`] : [key]
  return keys.map((target, index) => {
    const size = 2 * KIB + (hashParts(job.id, target) % (40 * KIB))
    const body = textContent(`run/${job.id}/${target}`, size)
    const version = state.store.put(bucket, target, body, contentType(target), job.userId)
    // The store stamps the write time; the file appears when the run finished.
    version.lastModifiedMs = finishedMs
    area.origins.set(version.versionId, { runId: job.id, startedBy: job.userId })
    const containerPath = many ? `${path.replace(/\/?[^/]*[*?[].*$/, '')}/part-${index + 1}.${extension}` : path
    return { bucket: bucket.name, key: target, versionId: version.versionId, containerPath, size: body.length }
  })
}

/** The run that wrote a version, for the origin the Data pages show. */
export function runOrigin(state: SimState, versionId: string): { runId: string; startedBy: string } | null {
  return computeArea(state).origins.get(versionId) ?? null
}

/** Jobs that run on the node right now: executions where they execute, others at home. */
export function runningOn(state: SimState, slug: string): SimJob[] {
  const now = state.now()
  return computeArea(state).jobs.filter((job) => {
    const where = job.kind === 'execution' ? job.executor : job.home
    if (where !== slug) return false
    const phase = phaseAt(job, now)
    return phase.state === 'running' || phase.state === 'cancelling'
  })
}

/** Jobs not yet finished, for demand figures. */
export function openJobs(state: SimState): SimJob[] {
  const now = state.now()
  return computeArea(state).jobs.filter((job) => !job.deleted && job.kind === 'execution' && !isTerminal(phaseAt(job, now).state))
}
