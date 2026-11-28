// The GA4GH TES facade over the simulated jobs: service info, list, create, read and cancel.
import type { TesState, TesTask } from '../../src/lib/tes'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { json, Refusal, refuse } from '../router'
import { isTerminal, phaseAt, tesState, tesTask, type TesView } from './model'
import { computeArea, ownJob } from './store'
import { tesSubmit, WORKFLOW_TAG } from './submit'

const API_VERSION = '3.0.0-alpha.214'
const DEFAULT_PAGE = 256
const MAX_PAGE = 512
const STATES: TesState[] = ['UNKNOWN', 'QUEUED', 'INITIALIZING', 'RUNNING', 'PAUSED', 'COMPLETE', 'EXECUTOR_ERROR', 'SYSTEM_ERROR', 'CANCELED', 'CANCELING', 'PREEMPTED']

/** TES answers refusals as `{status_code, msg}` instead of the node's usual error body. */
function tes(handler: Handler): Handler {
  return async (context) => {
    try {
      return await handler(context)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      const code = error.code === 'reserved_tag' ? { code: error.code } : {}
      return json({ status_code: error.status, msg: error.message, ...code }, error.status)
    }
  }
}

export const tesRoutes: Record<string, Handler> = {
  'GET /ga4gh/tes/v1/service-info': tes((context) => json({
    id: `org.aruna.${context.state.world.realmId}`,
    name: `Aruna Realm ${context.state.world.realmId}`,
    type: { group: 'org.ga4gh', artifact: 'tes', version: '1.1.0' },
    description: 'Aruna TES facade over the internal execution job model. Deviations: exactly one executor per task (multi-executor arrays are rejected); PAUSE is not supported and never emitted.',
    organization: { name: 'Aruna', url: context.origin },
    documentation_url: 'https://docs.aruna-engine.org',
    environment: 'dev',
    version: API_VERSION,
    storage: [],
  })),
  'GET /ga4gh/tes/v1/tasks': tes(listTasks),
  'POST /ga4gh/tes/v1/tasks': tes(async (context) => {
    const person = signedIn(context)
    const { job } = tesSubmit(context, person, await readJson<TesTask>(context))
    return json({ id: job.id })
  }),
  'GET /ga4gh/tes/v1/tasks/{id}': tes((context) => {
    const job = ownJob(context.state, signedIn(context), context.params.id!)
    if (job.kind !== 'execution') refuse(404, 'TES task not found')
    return json(tesTask(job, context.state.now(), context.state.world, view(context)))
  }),
  'POST /ga4gh/tes/v1/tasks/{id}:cancel': tes((context) => {
    const job = ownJob(context.state, signedIn(context), context.params.id!)
    if (job.kind !== 'execution') refuse(404, 'TES task not found')
    requestCancel(context, job.id)
    return json({})
  }),
}

/** Records a cancel on a live job; a finished job keeps its state. Answers whether it was live. */
export function requestCancel(context: Context, id: string): boolean {
  const job = computeArea(context.state).jobs.find((entry) => entry.id === id)!
  const now = context.state.now()
  if (isTerminal(phaseAt(job, now).state)) return false
  if (job.cancelMs === null) {
    job.cancelMs = now
    context.state.changed()
  }
  return true
}

function view(context: Context): TesView {
  const asked = context.url.searchParams.get('view') ?? 'MINIMAL'
  if (asked !== 'MINIMAL' && asked !== 'BASIC' && asked !== 'FULL') refuse(400, `unknown view \`${asked}\``)
  return asked
}

function listTasks(context: Context): Response {
  const person = signedIn(context)
  const { url, state } = context
  const shown = view(context)
  const wanted = url.searchParams.get('state')
  if (wanted && !STATES.includes(wanted as TesState)) refuse(400, `unknown state \`${wanted}\``)
  const prefix = url.searchParams.get('name_prefix') ?? ''
  const keys = url.searchParams.getAll('tag_key')
  const values = url.searchParams.getAll('tag_value')
  const pairs = keys.map((key, index) => [key, values[index] ?? ''] as const)
  const namesRun = pairs.some(([key]) => key === WORKFLOW_TAG)
  const size = Math.min(MAX_PAGE, Number(url.searchParams.get('page_size')) || DEFAULT_PAGE)
  const offset = decodeToken(url.searchParams.get('page_token'))
  const now = state.now()
  const all = computeArea(state).jobs.filter((job) => {
    if (job.deleted || job.userId !== person.id || job.home !== context.node.slug || job.kind !== 'execution') return false
    const task = tesTask(job, now, state.world, 'BASIC')
    const tags = task.tags ?? {}
    if (!namesRun && tags[WORKFLOW_TAG]) return false
    if (wanted && tesState(job, phaseAt(job, now)) !== wanted) return false
    if (prefix && !(job.spec.name ?? '').startsWith(prefix)) return false
    return pairs.every(([key, value]) => key in tags && (!value || tags[key] === value))
  })
  const page = all.slice(offset, offset + size)
  const next = offset + size < all.length ? encodeToken(offset + size) : undefined
  return json({ tasks: page.map((job) => tesTask(job, now, state.world, shown)), ...(next ? { next_page_token: next } : {}) })
}

export function encodeToken(offset: number): string {
  return btoa(`offset:${offset}`).replace(/=+$/, '')
}

/** A page token or cursor this node issued; anything else is a 400. */
export function decodeToken(token: string | null): number {
  if (!token) return 0
  try {
    const found = /^offset:(\d+)$/.exec(atob(token))
    if (found) return Number(found[1])
  } catch {
    // Falls through to the refusal below.
  }
  return refuse(400, 'Bad request')
}
