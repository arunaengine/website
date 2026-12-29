// The outer level of a workflow in the Studio: triggers, conditions, the steps around its own tools
// and its limits, read from and written into the node's automation spec. The run step of the
// workflow's own tools is not a step of its own here; other steps name it as OWN.
import type {
  AutomationCondition,
  AutomationLimits,
  AutomationSpec,
  AutomationStage,
  AutomationTrigger,
  Audience,
  SecretBinding,
  SpecInput,
  StageWhen,
} from '@/lib/api/automations'
import { BLANK_LIMITS } from './limits'
import { CONDITION_NAMES, DAY_NAMES, DAYS, limitConditions, withLimitConditions, type LimitCondition } from './words'

/** Other steps name the workflow's own tools by this, until the spec gives them their step name. */
export const OWN = '@own'
/** A run step of a workflow not saved yet; the node pins it to the saved one (commit_bundle.rs). */
export const NEW_WORKFLOW = '00000000000000000000000000'
const STEP_NAME = /^[a-z0-9_-]{1,64}$/
const MAX_STEPS = 16

/** The run step of the workflow's own tools: where its results go and what runs after what. */
export interface OwnRun {
  name: string
  needs: string[]
  when: StageWhen
  output_bucket: string
  output_prefix: string
  values_json: string
  provenance_crate: boolean
  /** The version of the tools it runs; absent until a saved workflow pins one. */
  version?: number
  inputs_json?: string
  placement_site?: string
  secrets?: Record<string, SecretBinding>
}

export interface Plan {
  triggers: AutomationTrigger[]
  conditions: { mode: 'all' | 'any'; items: AutomationCondition[] }
  /** Limits on starts and on runs at once, shown as conditions. */
  starts: LimitCondition[]
  /** Steps besides the own tools; `needs` and `from_stage` may name OWN. */
  stages: AutomationStage[]
  own: OwnRun
  /** Every other limit; the three of `starts` stay empty here. */
  limits: AutomationLimits
  outside: boolean
}

export interface Problem {
  severity: 'error' | 'warning'
  message: string
}

export function blankOwn(): OwnRun {
  return { name: 'tools', needs: [], when: 'passed', output_bucket: '', output_prefix: 'results/', values_json: '{}', provenance_crate: true }
}

export function blankPlan(): Plan {
  return { triggers: [{ kind: 'manual' }], conditions: { mode: 'all', items: [] }, starts: [], stages: [], own: blankOwn(), limits: { ...BLANK_LIMITS }, outside: false }
}

/** The steps each step waits for: its `needs`, or the step before it (dag.rs effective_needs). */
export function needsOf(stages: readonly AutomationStage[]): string[][] {
  return stages.map((stage, index) => stage.needs ?? (index ? [stages[index - 1]!.name] : []))
}

const rename = (name: string, from: string, to: string) => (name === from ? to : name)

/** A stored spec as the Studio edits it; `pinned` is the version of the own tools it runs. */
export function planFrom(spec: AutomationSpec, ownWorkflow: string | null): { plan: Plan; pinned: number | null } {
  const needs = needsOf(spec.stages)
  const stages = spec.stages.map((stage, index): AutomationStage => ({ ...stage, needs: needs[index]!, when: stage.when ?? 'passed' }))
  const own = ownWorkflow ? stages.find((stage) => stage.kind === 'run' && stage.workflow_id === ownWorkflow) : undefined
  const others = stages.filter((stage) => stage !== own).map((stage): AutomationStage => {
    const next = { ...stage, needs: (stage.needs ?? []).map((name) => rename(name, own?.name ?? OWN, OWN)) }
    if ((next.kind === 'copy' || next.kind === 'dataset') && own && next.from_stage === own.name) return { ...next, from_stage: OWN }
    return next
  })
  const ownRun: OwnRun = own?.kind === 'run'
    ? {
      name: own.name, needs: own.needs ?? [], when: own.when ?? 'passed', output_bucket: own.output_bucket ?? '', output_prefix: own.output_prefix ?? '',
      values_json: own.values_json ?? '{}', provenance_crate: own.provenance_crate ?? false, version: own.version,
      ...(own.inputs_json !== undefined ? { inputs_json: own.inputs_json } : {}),
      ...(own.placement_site !== undefined ? { placement_site: own.placement_site } : {}),
      ...(own.secrets && Object.keys(own.secrets).length ? { secrets: { ...own.secrets } } : {}),
    }
    : blankOwn()
  const limits = spec.scope.limits ?? {}
  return {
    plan: {
      triggers: spec.triggers.map((trigger) => ({ ...trigger })),
      conditions: { mode: spec.conditions.mode === 'any' ? 'any' : 'all', items: spec.conditions.items.map((item) => ({ ...item })) },
      starts: limitConditions(limits),
      stages: others,
      own: ownRun,
      limits: withLimitConditions(limits, []),
      outside: spec.scope.allow_outside_input === true,
    },
    pinned: own?.kind === 'run' ? own.version : null,
  }
}

const sameJson = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)

/** Whether the plan needs the node's second object: anything besides one plain Manual trigger. */
export function needsAutomation(plan: Plan): boolean {
  const plainManual = plan.triggers.length === 1 && plan.triggers[0]!.kind === 'manual' && !plan.triggers[0]!.form_json
  return !plainManual || plan.conditions.items.length > 0 || plan.starts.length > 0 || plan.stages.length > 0
    || plan.outside || !sameJson(withLimitConditions(plan.limits, []), { ...BLANK_LIMITS })
}

/** Where scope paths point: `/{realm}/g/{group}/data/{node}/{bucket}/{prefix}**`; null when the bucket is unknown. */
export type PathOf = (bucket: string, prefix: string) => string | null

// `/{realm}/g/{group}/data/{node}` split at its slashes.
const NODE_PARTS = 6
/** Whether a scope path is the group's own path on a node, which lets tasks start there. */
export const isNodePath = (path: string) => path.split('/').length === NODE_PARTS && !path.includes('*')

/** The folder a copy writes into: the target path up to its first placeholder. */
export function templateFolder(template: string): string {
  const fixed = template.split('{')[0] ?? ''
  return fixed.slice(0, fixed.lastIndexOf('/') + 1)
}

/**
 * What a run needs to write: the group's own path on the node, which the node checks before each
 * task and which opens no bucket, then the results folder and all below it. A pattern that ends in
 * `/**` does not match the folder itself, so each stands by its exact path.
 */
export function runPaths(pathOf: PathOf, bucket: string, prefix: string): (string | null)[] {
  const folder = prefix.replace(/^\/+|\/+$/g, '')
  const below = pathOf(bucket, folder ? `${folder}/` : '')
  return below === null ? [null] : [below.split('/').slice(0, NODE_PARTS).join('/'), below.replace(/\/\*\*$/, ''), below]
}

export interface SpecContext {
  /** The workflow of the own tools; null for one not saved yet. */
  ownWorkflow: string | null
  /** The version its run step pins; 0 lets the node pin the version it saves. */
  ownVersion: number
  hasOwn: boolean
  pathOf: PathOf
  /** Whether the person chose the node of a bucket here; `pathOf` can also take the only one it knows. */
  picked?: (bucket: string) => boolean
  /** Scope entries stored before; they stay beside what the steps need. */
  kept?: Pick<AutomationSpec['scope'], 'metadata' | 'secrets'> & Partial<Pick<AutomationSpec['scope'], 'read' | 'write'> & Pick<AutomationSpec, 'triggers'>>
}

/** A scope path below its node: the bucket and the pattern inside it; empty for the group's own path. */
const placeOf = (path: string) => path.split('/').slice(NODE_PARTS).join('/')
/** `pathOf` for a bucket whose node was chosen here, else the stored path of the folder, else what is known of the bucket. */
const placedBy = ({ pathOf, picked }: SpecContext, stored: string[] = []): PathOf => (bucket, prefix) => {
  const same = stored.find((path) => placeOf(path) === `${bucket}/${prefix}**`)
  if (same && !picked?.(bucket)) return same
  const place = stored.find((path) => bucket && placeOf(path).split('/')[0] === bucket)
  return pathOf(bucket, prefix) ?? (place ? `${place.split('/').slice(0, NODE_PARTS + 1).join('/')}/${prefix}**` : null)
}

const unique = <T>(items: T[]) => items.filter((item, index) => items.findIndex((other) => sameJson(other, item)) === index)

const folderOf = (path: string) => path.replace(/^\/+|\/+$/g, '')
/** Whether a stored metadata folder holds a dataset step's folder, as the node checks it (dag.rs validate_scope). */
function covers(stored: string, folder: string): boolean {
  const root = folderOf(stored)
  return !root || folder === root || folder.startsWith(`${root}/`)
}

/** The spec the node stores for this plan, with the scope its triggers and steps need. */
export function specFrom(plan: Plan, context: SpecContext): SpecInput {
  const ownName = plan.own.name
  const map = (name: string) => rename(name, OWN, ownName)
  const stages: AutomationStage[] = []
  if (context.hasOwn) {
    const { name, needs, when, version: _version, secrets, ...run } = plan.own
    stages.push({ name, needs: [...needs], when, kind: 'run', workflow_id: context.ownWorkflow ?? NEW_WORKFLOW, version: context.ownWorkflow ? context.ownVersion : 0, secrets: secrets ? { ...secrets } : {}, ...run })
  }
  for (const stage of plan.stages) {
    const needs = (stage.needs ?? []).filter((name) => context.hasOwn || name !== OWN).map(map)
    const next = { ...stage, needs } as AutomationStage
    if ((next.kind === 'copy' || next.kind === 'dataset') && next.from_stage === OWN) next.from_stage = context.hasOwn ? ownName : ''
    stages.push(next)
  }
  const readOf = placedBy(context, context.kept?.read)
  const writeOf = placedBy(context, context.kept?.write)
  const stored = context.kept?.read ?? []
  const folder = (trigger: AutomationTrigger) => (trigger.kind === 'data_uploaded' ? [`${trigger.bucket}/${trigger.prefix ?? ''}**`] : [])
  // A stored path that no stored trigger explains is what the runs read, so it stays while there is a run.
  const watched = (context.kept?.triggers ?? []).flatMap(folder)
  const others = stages.some((stage) => stage.kind === 'run') ? stored.filter((path) => !watched.includes(placeOf(path))) : []
  const read = [...plan.triggers.flatMap((trigger) => {
    if (trigger.kind !== 'data_uploaded') return []
    // A folder watched before can lie on several nodes, which stay until a node is chosen anew.
    const same = watched.includes(folder(trigger)[0]!) && !context.picked?.(trigger.bucket) ? stored.filter((path) => folder(trigger).includes(placeOf(path))) : []
    return same.length ? same : [context.pathOf(trigger.bucket, trigger.prefix ?? '') ?? readOf(trigger.bucket, trigger.prefix ?? '')]
  }), ...others]
  const write = stages.flatMap((stage) => {
    if (stage.kind === 'run') return runPaths(writeOf, stage.output_bucket ?? '', stage.output_prefix ?? '')
    if (stage.kind === 'copy') return [writeOf(stage.dest_bucket, templateFolder(stage.dest_template))]
    return []
  })
  const workflows = stages.flatMap((stage) => (stage.kind === 'run' && stage.workflow_id !== NEW_WORKFLOW && stage.version > 0 ? [{ workflow_id: stage.workflow_id, version: stage.version }] : []))
  const audiences = stages.flatMap((stage): Audience[] => (stage.kind === 'notify' ? [stage.audience] : []))
  const metadata = context.kept?.metadata ?? []
  const folders = stages.flatMap((stage) => (stage.kind === 'dataset' ? [folderOf(stage.metadata_path)] : []))
  const secrets = stages.flatMap((stage) => (stage.kind === 'run' ? Object.keys(stage.secrets ?? {}) : []))
  return {
    triggers: plan.triggers,
    conditions: plan.conditions,
    stages,
    scope: {
      read: unique(read.filter((path): path is string => path !== null)),
      write: unique(write.filter((path): path is string => path !== null)),
      metadata: unique([...metadata, ...folders.filter((folder) => !metadata.some((stored) => covers(stored, folder)))]),
      workflows: unique(workflows),
      audiences: unique(audiences),
      secrets: unique([...(context.kept?.secrets ?? []), ...secrets]),
      allow_downgrade: stages.some((stage) => stage.kind === 'copy' && stage.allow_downgrade === true),
      allow_outside_input: plan.outside,
      limits: withLimitConditions(plan.limits, plan.starts),
    },
  }
}

const clock = (text: string | undefined) => /^([01]\d|2[0-3]):[0-5]\d$/.test(text ?? '')

/** Why a trigger cannot be added yet, in one sentence; null when it can. */
export function triggerProblem(trigger: AutomationTrigger): string | null {
  if (trigger.kind === 'data_uploaded' && !trigger.bucket) return 'Choose a bucket.'
  if (trigger.kind === 'data_uploaded' && /^\/|\.\./.test(trigger.prefix ?? '')) return 'The folder must not start with / or contain "..".'
  if (trigger.kind === 'run_finished' && !trigger.workflow_id) return 'Choose a workflow.'
  if (trigger.kind === 'schedule') {
    if (!clock(trigger.at)) return 'Give the time as HH:MM.'
    if (trigger.every === 'week' && !trigger.days?.length) return 'Choose at least one day.'
    if (trigger.every === 'hours' && !(Number.isInteger(trigger.hours) && trigger.hours! >= 1 && trigger.hours! <= 24)) return 'Give the hours as a whole number from 1 to 24.'
  }
  return null
}

/** Why a condition cannot be added yet; `others` are the conditions it would join. */
export function conditionProblem(condition: AutomationCondition | LimitCondition, others: ReadonlyArray<AutomationCondition | LimitCondition> = []): string | null {
  if (condition.kind === 'time_of_day') {
    if (!clock(condition.from) || !clock(condition.to)) return 'Give both times as HH:MM.'
    if (condition.from === condition.to) return 'From and To must differ.'
  }
  if (condition.kind === 'weekdays' && !condition.days.length) return 'Choose at least one day.'
  if (condition.kind === 'starts' && !(Number.isInteger(condition.max) && condition.max >= 1)) return 'Give the starts as a whole number of at least 1.'
  if (condition.kind === 'file') {
    const { min_bytes: min, max_bytes: max } = condition
    if ((min != null && min < 0) || (max != null && max < 0)) return 'Give a size of at least 0.'
    if (!condition.pattern && !min && !max) return 'Give a file name, a size, or both.'
    if (condition.pattern?.includes('/')) return 'The file name must not contain /.'
    if (min && max && min > max) return 'At least is more than at most.'
    return null
  }
  const twin = others.find((other) => other.kind === condition.kind && (condition.kind !== 'starts' || (other.kind === 'starts' && other.per === condition.per)))
  if (!twin) return null
  return condition.kind === 'starts' ? `There is a Number of starts per ${condition.per} already.` : `There is a ${CONDITION_NAMES[condition.kind]} condition already.`
}

function wallClock(at: Date, zone: string): { minutes: number; day: number } | null {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(at).map((part) => [part.type, part.value]))
    return { minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute), day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday ?? '') }
  } catch {
    return null
  }
}

const minutesOf = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5))
const pad = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** Whether a condition of time or day holds at `at`, as the node checks it; null for other kinds. */
export function holdsNow(condition: AutomationCondition, at: Date): { held: boolean; why: string } | null {
  if (condition.kind === 'file') return null
  const now = wallClock(at, condition.zone)
  if (!now) return null
  if (condition.kind === 'time_of_day') {
    if (!clock(condition.from) || !clock(condition.to)) return null
    const from = minutesOf(condition.from)
    const to = minutesOf(condition.to)
    const held = from <= to ? now.minutes >= from && now.minutes < to : now.minutes >= from || now.minutes < to
    return { held, why: `It is ${pad(now.minutes)} in ${condition.zone}.` }
  }
  const day = DAYS[now.day]
  const held = day !== undefined && condition.days.includes(day)
  return { held, why: `It is ${day ? DAY_NAMES[day] : 'an unknown day'} in ${condition.zone}.` }
}

const BASE_NAMES: Record<AutomationStage['kind'], string> = { run: 'run', approval: 'approve', copy: 'copy', dataset: 'dataset', notify: 'notify' }

/** A free step name from a base, such as `copy-2`. */
export function freeName(base: string, taken: readonly string[]): string {
  const clean = base.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'step'
  let name = clean
  for (let count = 2; taken.includes(name); count++) name = `${clean}-${count}`
  return name
}

export interface StepDefaults {
  bucket: string
  workflow?: { id: string; name: string; version: number }
}

/** A new step of a kind, after the step that runs last; the person fills in the rest. */
export function newStage(kind: AutomationStage['kind'], plan: Plan, hasOwn: boolean, defaults: StepDefaults): AutomationStage {
  const taken = [plan.own.name, ...plan.stages.map((stage) => stage.name)]
  const name = freeName(kind === 'run' && defaults.workflow ? defaults.workflow.name : BASE_NAMES[kind], taken)
  const last = plan.stages[plan.stages.length - 1]?.name ?? (hasOwn ? OWN : null)
  const needs = last ? [last] : []
  const runs = [...(hasOwn ? [OWN] : []), ...plan.stages.filter((stage) => stage.kind === 'run').map((stage) => stage.name)]
  const from = runs[runs.length - 1] ?? ''
  const base = { name, needs, when: 'passed' as StageWhen }
  switch (kind) {
    case 'run':
      return { ...base, kind, workflow_id: defaults.workflow?.id ?? '', version: defaults.workflow?.version ?? 0, values_json: '{}', output_bucket: defaults.bucket, output_prefix: `${name}/`, secrets: {}, provenance_crate: true }
    case 'approval':
      return { ...base, kind, message: 'Look at the results before the next step.', timeout_ms: 72 * 3_600_000 }
    case 'copy':
      return { ...base, needs: from && !needs.includes(from) ? [...needs, from] : needs, kind, from_stage: from, dest_bucket: defaults.bucket, dest_template: '{date}/{filename}', allow_downgrade: false }
    case 'dataset':
      return { ...base, needs: from && !needs.includes(from) ? [...needs, from] : needs, kind, from_stage: from, metadata_path: 'results', name_template: 'Results {date}', description: '', public: false }
    case 'notify':
      return { ...base, kind, audience: 'group_members', message: 'The workflow has finished.' }
  }
}

/** Why a step cannot be kept as it is; null when it can. */
export function stageProblem(stage: AutomationStage, taken: readonly string[]): string | null {
  if (!STEP_NAME.test(stage.name)) return 'The step name may use only lower case letters, digits, "-" and "_".'
  if (taken.includes(stage.name)) return `Another step is called ${stage.name} already.`
  if (stage.kind === 'run' && !stage.workflow_id) return 'Choose a workflow.'
  if (stage.kind === 'run' && !(stage.version >= 1)) return 'Choose a version.'
  if (stage.kind === 'run' && !stage.output_bucket) return 'Choose a bucket for the results.'
  if ((stage.kind === 'copy' || stage.kind === 'dataset') && !stage.from_stage) return 'Choose the step whose files it takes.'
  if ((stage.kind === 'copy' || stage.kind === 'dataset') && !(stage.needs ?? []).includes(stage.from_stage)) return 'It must run after the step whose files it takes.'
  if (stage.kind === 'copy' && !stage.dest_bucket) return 'Choose a target bucket.'
  if (stage.kind === 'dataset' && (!stage.metadata_path || stage.metadata_path.includes('..'))) return 'Give the metadata folder without "..".'
  if ((stage.kind === 'notify' || stage.kind === 'approval') && !stage.message.trim()) return 'Write a message.'
  if (stage.kind === 'run' && !isJson(stage.values_json ?? '{}')) return 'The values are not valid JSON.'
  return null
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** Whether the steps wait for each other in a circle. */
export function hasCycle(plan: Plan, hasOwn: boolean): boolean {
  const nodes = [...(hasOwn ? [{ name: OWN, needs: plan.own.needs }] : []), ...plan.stages.map((stage) => ({ name: stage.name, needs: stage.needs ?? [] }))]
  const done = new Set<string>()
  while (done.size < nodes.length) {
    const ready = nodes.filter((node) => !done.has(node.name) && node.needs.every((need) => done.has(need) || !nodes.some((other) => other.name === need)))
    if (!ready.length) return true
    for (const node of ready) done.add(node.name)
  }
  return false
}

/** What the portal can tell about the outer level before the node checks it. */
export function planProblems(plan: Plan, hasOwn: boolean): Problem[] {
  if (!needsAutomation(plan)) return []
  const found: Problem[] = []
  const error = (message: string) => found.push({ severity: 'error', message })
  if (!plan.triggers.length) error('Add a trigger.')
  if (!hasOwn && !plan.stages.length) error('Add a step: a tool, a workflow or a follow-up step.')
  if (plan.stages.length + (hasOwn ? 1 : 0) > MAX_STEPS) error(`A workflow has at most ${MAX_STEPS} steps besides its tools.`)
  plan.triggers.forEach((trigger) => {
    const problem = triggerProblem(trigger)
    if (problem) error(`A trigger: ${problem}`)
  })
  if (plan.triggers.filter((trigger) => trigger.kind === 'manual').length > 1) error('There is more than one Manual trigger.')
  const names = [plan.own.name]
  for (const stage of plan.stages) {
    const problem = stageProblem(stage, hasOwn ? names : names.slice(1))
    if (problem) error(`${stage.name}: ${problem}`)
    names.push(stage.name)
  }
  if (hasOwn && !plan.own.output_bucket) error('Its tools: choose a bucket for the results.')
  if (hasCycle(plan, hasOwn)) error('The steps wait for each other in a circle.')
  return found
}

/** A copy of a plan for "Start from a copy": the steps and limits, Manual as its only trigger. */
export function copyPlan(plan: Plan): Plan {
  const copy = JSON.parse(JSON.stringify(plan)) as Plan
  // A copy holds no saved tools yet, so it pins no version of them.
  delete copy.own.version
  // Its own scope names no secret yet, so the node would refuse the ones of the original.
  delete copy.own.secrets
  return copy
}

/** The days of a weekly schedule or a weekday condition, in the node's order. */
export function orderDays(days: readonly string[]): typeof DAYS[number][] {
  return DAYS.filter((day) => days.includes(day))
}
