// What the assistant may change in the Studio's draft. Each proposal is read field by field from
// untrusted input, checked with the Studio's own checks and said in plain words; nothing is
// applied here. The page applies a proposal only after the person's go.
import type { AutomationCondition, AutomationLimits, AutomationStage, AutomationTrigger, LimitKey, Weekday } from '@/lib/api/automations'
import { LIMIT_GROUPS, READY_SETS, limitProblem, limitValue } from './limits'
import { OWN, conditionProblem, hasCycle, newStage, stageProblem, triggerProblem, type Plan } from './plan'
import {
  CONDITION_NAMES,
  DAYS,
  STEP_NAMES,
  conditionSummary,
  limitConditionText,
  limitConditions,
  stepSummary,
  triggerSummary,
  withLimitConditions,
  type LimitCondition,
} from './words'
import { addInput, addOutput, addStep, checkModel, connect, inputId, removeNode, type ComposedModel, type ToolCard } from '@/lib/workflows/composedModel'
import { checkConnection, outputSupply } from '@/lib/workflows/portCompat'

/** The draft as the Studio holds it when a proposal is made. */
export interface DraftState {
  plan: Plan
  model: ComposedModel
  hasTools: boolean
}

/** What the group offers, as the Studio loaded it; null while a list is not known. */
export interface GroupOffer {
  buckets: readonly string[] | null
  workflows: ReadonlyArray<{ id: string; name: string; latest: number }> | null
  /** Triggers besides Manual, conditions, steps after the tools and limits may change. */
  outer: boolean
  /** The tools of a composed workflow may change. */
  tools: boolean
  /** Whether applets are on for the group; null while not known. */
  applets: boolean | null
  zone: string
  now: Date
}

/** A checked change with its plain words; `plan` and `model` are the draft after it. */
export interface Proposal {
  lines: string[]
  plan?: Plan
  model?: ComposedModel
  naming?: { name: string; description: string | null }
}

export type Outcome = Proposal | { refused: string }

type Input = Record<string, unknown>

const MAX_TEXT = 500
const MAX_NAME = 120
const refuse = (refused: string): Outcome => ({ refused })
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

function text(value: unknown, max = MAX_TEXT): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function record(value: unknown): Input {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Input) : {}
}

function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

function days(value: unknown): Weekday[] {
  const given = Array.isArray(value) ? value.map((entry) => String(entry).toLowerCase().slice(0, 3)) : []
  return DAYS.filter((day) => given.includes(day))
}

function zoneOf(value: unknown, offer: GroupOffer): string | null {
  const zone = text(value, 80) || offer.zone
  return validZone(zone) ? zone : null
}

/** A bucket the group has; a reason in words when it is not one or the list is not known. */
function bucketOf(value: unknown, offer: GroupOffer): { bucket: string } | { refused: string } {
  const bucket = text(value, 200)
  if (!bucket) return { refused: 'Name a bucket of the group.' }
  if (!offer.buckets) return { refused: 'The buckets of the group are not loaded yet. Try again in a moment.' }
  return offer.buckets.includes(bucket) ? { bucket } : { refused: `The group has no bucket called ${bucket}.` }
}

function workflowOf(value: unknown, offer: GroupOffer): { id: string; name: string; latest: number } | string {
  const id = text(value, 80)
  if (!offer.workflows) return 'The workflows of the group are not loaded yet. Try again in a moment.'
  return offer.workflows.find((entry) => entry.id === id) ?? 'The group has no workflow with this id.'
}

const names = (offer: GroupOffer) => ({ workflow: (id: string) => offer.workflows?.find((entry) => entry.id === id)?.name })

// The node takes at most this many steps besides the tools (plan.ts planProblems).
const MAX_STEPS = 16

/** The plan with a results bucket for its tools when it starts by itself and has none, as the Studio's forms do. */
function withResults(plan: Plan, state: DraftState, offer: GroupOffer, lines: string[]): Plan {
  const first = offer.buckets?.[0]
  if (!state.hasTools || plan.own.output_bucket || !first) return plan
  lines.push(`The results of its tools go to ${first}/${plan.own.output_prefix}.`)
  return { ...plan, own: { ...plan.own, output_bucket: first } }
}

// A draft still being built misses parts; only what a proposal gets wrong refuses it.
function finish(state: DraftState, offer: GroupOffer, next: Plan, lines: string[]): Outcome {
  return { lines, plan: withResults(next, state, offer, lines) }
}

// ── Triggers ─────────────────────────────────────────────────────────────────

function readTrigger(raw: Input, offer: GroupOffer): AutomationTrigger | string {
  switch (raw.kind) {
    case 'manual':
      return { kind: 'manual' }
    case 'data_uploaded': {
      const found = bucketOf(raw.bucket, offer)
      if ('refused' in found) return found.refused
      const pattern = text(raw.pattern, 200)
      return { kind: 'data_uploaded', bucket: found.bucket, prefix: text(raw.prefix, 500), ...(pattern ? { pattern } : {}) }
    }
    case 'schedule': {
      const zone = zoneOf(raw.zone, offer)
      if (!zone) return 'The time zone is not one the Studio knows.'
      const every = raw.every === 'week' || raw.every === 'hours' ? raw.every : 'day'
      const trigger: AutomationTrigger = { kind: 'schedule', every, at: text(raw.at, 5), zone }
      if (every === 'week') trigger.days = days(raw.days)
      if (every === 'hours') trigger.hours = Number(raw.hours)
      return trigger
    }
    case 'run_finished': {
      const workflow = workflowOf(raw.workflow_id, offer)
      if (typeof workflow === 'string') return workflow
      const status = raw.status === 'succeeded' || raw.status === 'failed' ? raw.status : undefined
      return { kind: 'run_finished', workflow_id: workflow.id, ...(status ? { status } : {}) }
    }
    case 'applet_submission':
      return offer.applets ? { kind: 'applet_submission' } : 'Applets are not on for this group.'
    default:
      return 'The trigger kinds are manual, data_uploaded, schedule, run_finished and applet_submission.'
  }
}

/** A trigger: in place of the one at `index`, added beside the others, or in place of all of them. */
export function proposeTrigger(state: DraftState, offer: GroupOffer, input: Input): Outcome {
  const trigger = readTrigger(record(input.trigger), offer)
  if (typeof trigger === 'string') return refuse(trigger)
  if (trigger.kind !== 'manual' && !offer.outer) return refuse('Only Run can start this workflow here: automatic starts are off or this person may not change them.')
  const problem = triggerProblem(trigger)
  if (problem) return refuse(problem)
  const next = copy(state.plan)
  const index = typeof input.index === 'number' ? input.index : null
  const words = (entry: AutomationTrigger) => triggerSummary(entry, offer.now, names(offer))
  let replaced: AutomationTrigger[]
  if (index !== null) {
    if (!Number.isInteger(index) || !next.triggers[index]) return refuse('There is no trigger at this place.')
    replaced = [next.triggers[index]!]
    next.triggers[index] = trigger
  } else if (input.add === true) {
    replaced = []
    next.triggers.push(trigger)
  } else {
    replaced = next.triggers
    next.triggers = [trigger]
  }
  if (next.triggers.filter((entry) => entry.kind === 'manual').length > 1) return refuse('There is more than one Manual trigger.')
  const lines = [`${words(trigger)}.`, ...(replaced.length ? [`In place of: ${replaced.map(words).join('; ')}.`] : [])]
  return finish(state, offer, next, lines)
}

// ── Conditions ───────────────────────────────────────────────────────────────

type AnyCondition = AutomationCondition | LimitCondition

function readCondition(raw: Input, offer: GroupOffer): AnyCondition | string {
  const zone = () => zoneOf(raw.zone, offer)
  switch (raw.kind) {
    case 'time_of_day': {
      const at = zone()
      return at ? { kind: 'time_of_day', from: text(raw.from, 5), to: text(raw.to, 5), zone: at } : 'The time zone is not one the Studio knows.'
    }
    case 'weekdays': {
      const at = zone()
      return at ? { kind: 'weekdays', days: days(raw.days), zone: at } : 'The time zone is not one the Studio knows.'
    }
    case 'file': {
      const pattern = text(raw.pattern, 200)
      const size = (value: unknown) => (typeof value === 'number' ? value : undefined)
      const min = size(raw.min_bytes)
      const max = size(raw.max_bytes)
      return { kind: 'file', ...(pattern ? { pattern } : {}), ...(min !== undefined ? { min_bytes: min } : {}), ...(max !== undefined ? { max_bytes: max } : {}) }
    }
    case 'starts':
      return { kind: 'starts', per: raw.per === 'hour' ? 'hour' : 'day', max: Number(raw.max) }
    case 'one_at_a_time':
      return { kind: 'one_at_a_time', max: raw.max === undefined ? 1 : Number(raw.max) }
    default:
      return 'The condition kinds are time_of_day, weekdays, file, starts and one_at_a_time.'
  }
}

const sameSlot = (left: AnyCondition, right: AnyCondition) =>
  left.kind === right.kind && (left.kind !== 'starts' || (right.kind === 'starts' && left.per === right.per))

const conditionWords = (condition: AnyCondition, now: Date) =>
  condition.kind === 'starts' || condition.kind === 'one_at_a_time' ? limitConditionText(condition) : conditionSummary(condition, now)

/** A condition, in place of the one of the same kind when there is one. */
export function proposeCondition(state: DraftState, offer: GroupOffer, input: Input): Outcome {
  if (!offer.outer) return refuse('Conditions cannot change here: automatic starts are off or this person may not change them.')
  const condition = readCondition(record(input.condition), offer)
  if (typeof condition === 'string') return refuse(condition)
  const next = copy(state.plan)
  const limit = condition.kind === 'starts' || condition.kind === 'one_at_a_time'
  const list: AnyCondition[] = limit ? next.starts : next.conditions.items
  const at = list.findIndex((entry) => sameSlot(entry, condition))
  const others = [...next.conditions.items, ...next.starts].filter((entry) => !(at >= 0 && entry === list[at]))
  const problem = conditionProblem(condition, others)
  if (problem) return refuse(problem)
  const replaced = at >= 0 ? list[at]! : null
  if (at >= 0) list[at] = condition
  else list.push(condition)
  if (next.conditions.items.length < 2) next.conditions.mode = 'all'
  const lines = [`${CONDITION_NAMES[condition.kind]}: ${conditionWords(condition, offer.now)}.`, ...(replaced ? [`In place of: ${conditionWords(replaced, offer.now)}.`] : [])]
  return finish(state, offer, next, lines)
}

// ── Steps after the tools ────────────────────────────────────────────────────

const STAGE_KINDS: ReadonlyArray<AutomationStage['kind']> = ['run', 'approval', 'copy', 'dataset', 'notify']

/** The step whose files a copy or dataset takes: its tools by their name, or a run step. */
function sourceOf(value: unknown, plan: Plan, hasTools: boolean): string | null {
  const name = text(value, 64)
  if (!name) return null
  if (hasTools && (name === plan.own.name || name === OWN)) return OWN
  return plan.stages.some((stage) => stage.kind === 'run' && stage.name === name) ? name : ''
}

function fillStage(stage: AutomationStage, raw: Input, state: DraftState, offer: GroupOffer): string | null {
  if (raw.when === 'passed' || raw.when === 'failed' || raw.when === 'always') stage.when = raw.when
  switch (stage.kind) {
    case 'run': {
      if (raw.workflow_id !== undefined) {
        const workflow = workflowOf(raw.workflow_id, offer)
        if (typeof workflow === 'string') return workflow
        stage.workflow_id = workflow.id
        stage.version = workflow.latest
      }
      if (raw.output_bucket !== undefined) {
        const found = bucketOf(raw.output_bucket, offer)
        if ('refused' in found) return found.refused
        stage.output_bucket = found.bucket
      }
      if (raw.output_prefix !== undefined) stage.output_prefix = text(raw.output_prefix)
      return null
    }
    case 'approval':
      if (raw.message !== undefined) stage.message = text(raw.message)
      if (typeof raw.timeout_hours === 'number' && raw.timeout_hours > 0) stage.timeout_ms = Math.round(raw.timeout_hours * 3_600_000)
      return null
    case 'copy':
    case 'dataset': {
      if (raw.from_stage !== undefined) {
        const from = sourceOf(raw.from_stage, state.plan, state.hasTools)
        if (!from) return 'A copy or a dataset takes the files of its tools or of a run step.'
        stage.from_stage = from
        if (!(stage.needs ?? []).includes(from)) stage.needs = [...(stage.needs ?? []), from]
      }
      if (stage.kind === 'copy') {
        if (raw.dest_bucket !== undefined) {
          const found = bucketOf(raw.dest_bucket, offer)
          if ('refused' in found) return found.refused
          stage.dest_bucket = found.bucket
        }
        if (raw.dest_template !== undefined) stage.dest_template = text(raw.dest_template)
        const file = text(raw.file, 200)
        if (file) stage.file = file
        return null
      }
      if (raw.metadata_path !== undefined) stage.metadata_path = text(raw.metadata_path)
      if (raw.name_template !== undefined) stage.name_template = text(raw.name_template, MAX_NAME)
      if (raw.description !== undefined) stage.description = text(raw.description)
      if (typeof raw.public === 'boolean') stage.public = raw.public
      return null
    }
    case 'notify':
      if (raw.audience === 'group_admins' || raw.audience === 'group_members') stage.audience = raw.audience
      if (raw.message !== undefined) stage.message = text(raw.message)
      return null
    default:
      return 'This step kind cannot change here.'
  }
}

/** Shows the own tools by their place, never by the Studio's inner name for them. */
function stageWords(stage: AutomationStage, offer: GroupOffer): string {
  const shown = 'from_stage' in stage && stage.from_stage === OWN ? { ...stage, from_stage: 'its tools' } : stage
  return `${STEP_NAMES[stage.kind]}: ${stepSummary(shown as AutomationStage, names(offer))}.`
}

/** A step after the tools: a new one of a kind, or a change of the step with this name. */
export function proposeStep(state: DraftState, offer: GroupOffer, input: Input): Outcome {
  if (!offer.outer) return refuse('Steps after the tools cannot change here: automatic starts are off or this person may not change them.')
  const named = text(input.name, 64)
  const existing = named ? state.plan.stages.find((stage) => stage.name === named) : undefined
  const kind = existing?.kind ?? (STAGE_KINDS.includes(input.kind as AutomationStage['kind']) ? (input.kind as AutomationStage['kind']) : null)
  if (!kind) return refuse('The step kinds are run, approval, copy, dataset and notify.')
  if (existing && input.kind !== undefined && input.kind !== existing.kind) return refuse(`The step ${named} is of another kind. Name a new step for this one.`)
  // A new step must name its bucket and workflow; no first bucket is chosen for it silently.
  if (!existing && kind === 'copy' && input.dest_bucket === undefined) return refuse('Name the bucket the copy goes to.')
  if (!existing && kind === 'run' && (input.workflow_id === undefined || input.output_bucket === undefined)) return refuse('Name the workflow to run and the bucket for its results.')
  const stage = existing ? copy(existing) : newStage(kind, state.plan, state.hasTools, { bucket: '' })
  if (!existing && named) stage.name = named
  const problem = fillStage(stage, input, state, offer)
  if (problem) return refuse(problem)
  const taken = [...(state.hasTools ? [state.plan.own.name] : []), ...state.plan.stages.filter((entry) => entry !== existing).map((entry) => entry.name)]
  const wrong = stageProblem(stage, taken)
  if (wrong) return refuse(wrong)
  const next = copy(state.plan)
  next.stages = existing ? next.stages.map((entry) => (entry.name === existing.name ? stage : entry)) : [...next.stages, stage]
  if (next.stages.length + (state.hasTools ? 1 : 0) > MAX_STEPS) return refuse(`A workflow has at most ${MAX_STEPS} steps besides its tools.`)
  if (hasCycle(next, state.hasTools)) return refuse('The steps would wait for each other in a circle.')
  const lines = [stageWords(stage, offer), ...(existing ? [`In place of: ${stageWords(existing, offer)}`] : [])]
  return finish(state, offer, next, lines)
}

// ── Limits, results, the tools ───────────────────────────────────────────────

const FIELDS = LIMIT_GROUPS.flatMap((group) => group.fields)

/** A ready set, single limits, or both; a limit given as null goes back to the node's default. */
export function proposeLimits(state: DraftState, offer: GroupOffer, input: Input): Outcome {
  if (!offer.outer) return refuse('Limits cannot change here: automatic starts are off or this person may not change them.')
  let limits: AutomationLimits = withLimitConditions(state.plan.limits, state.plan.starts)
  const lines: string[] = []
  if (input.ready_set !== undefined) {
    const set = READY_SETS.find((entry) => entry.key === input.ready_set)
    if (!set) return refuse('The ready sets are small, standard and large.')
    limits = { ...set.limits }
    lines.push(`Limits: ${set.name}. ${set.line}`)
  }
  for (const field of FIELDS) {
    if (!(field.key in input)) continue
    const value = input[field.key]
    if (value !== null && typeof value !== 'number') return refuse(`${field.label} must be a number.`)
    const problem = value === null ? null : limitProblem(field, value)
    if (problem) return refuse(problem)
    limits = { ...limits, [field.key as LimitKey]: value }
    lines.push(`${field.label}: ${limitValue(field, value) ?? 'the node\'s default'}.`)
  }
  if (!lines.length) return refuse('Give a ready set or at least one limit.')
  const next = { ...copy(state.plan), starts: limitConditions(limits), limits: withLimitConditions(limits, []) }
  return finish(state, offer, next, lines)
}

/** Where the results of the workflow's own tools go. */
export function proposeResults(state: DraftState, offer: GroupOffer, input: Input): Outcome {
  if (!state.hasTools) return refuse('This workflow has no tools of its own yet.')
  const found = bucketOf(input.bucket, offer)
  if ('refused' in found) return refuse(found.refused)
  const prefix = input.prefix === undefined ? 'results/' : text(input.prefix)
  if (/^\/|\.\./.test(prefix)) return refuse('The folder must not start with / or contain "..".')
  const next = { ...copy(state.plan), own: { ...state.plan.own, output_bucket: found.bucket, output_prefix: prefix } }
  return finish(state, offer, next, [`The results of its tools go to ${found.bucket}/${prefix}.`])
}

/** A unique name for a workflow input or output, from the port's name. */
function freePort(base: string, taken: readonly string[]): string {
  let name = base
  for (let count = 2; taken.includes(name); count++) name = `${base}_${count}`
  return name
}

/**
 * A tool of the catalog as a new step. Each input it needs takes a fitting output of the step
 * `after` names, else a new workflow input; each output becomes a workflow output.
 */
export function proposeTool(state: DraftState, offer: GroupOffer, card: ToolCard, after: string | null): Outcome {
  if (!offer.tools) return refuse('The tools of this workflow cannot change here.')
  const before = after ? state.model.steps.find((step) => step.id === after) : null
  if (after && !before?.card) return refuse(`There is no step ${after} with a known tool.`)
  const added = addStep(state.model, card)
  const id = added.id
  let model = added.model
  const lines = [`Adds the tool ${card.title} ${card.version} as the step ${id}.`]
  for (const port of card.inputs.filter((entry) => entry.required !== false)) {
    const source = before?.card?.outputs.find((output) => {
      const supply = outputSupply(before.card!.outputs, before.card!.inputs, output.name)
      return supply !== null && checkConnection(supply, port).fit === 'fits'
    })
    if (source && before) {
      const wired = connect(model, { node: before.id, port: source.name }, { node: id, port: port.name })
      if ('refused' in wired) return refuse(`The output ${source.name} of ${before.id} cannot feed ${port.name}.`)
      model = wired.model
      lines.push(`Its input ${port.name} takes the output ${source.name} of ${before.id}.`)
      continue
    }
    const name = freePort(port.name, model.inputs.map((entry) => entry.name))
    const type = typeof port.kind === 'object' ? port.kind.value : port.kind
    model = addInput(model, name, { type, list: port.cardinality === 'list', pair: port.cardinality === 'pair', formats: port.formats ?? [], required: true })
    const wired = connect(model, { node: inputId(name), port: name }, { node: id, port: port.name })
    if ('refused' in wired) return refuse(`The workflow input ${name} cannot feed ${port.name}.`)
    model = wired.model
    lines.push(`Its input ${port.name} takes the new workflow input ${name}.`)
  }
  const outputs: string[] = []
  for (const port of card.outputs) {
    const name = freePort(port.name, model.outputs.map((entry) => entry.name))
    model = addOutput(model, name, { node: id, port: port.name })
    outputs.push(name)
  }
  if (outputs.length) lines.push(`It gives the workflow outputs ${outputs.join(', ')}.`)
  const check = checkModel(model)
  const misfit = [...check.edges.values()].flatMap((result) => result.findings).find((finding) => finding.fit === 'does_not_fit')
  if (misfit) return refuse(misfit.reason)
  const plan = withResults(state.plan, { ...state, hasTools: true }, offer, lines)
  return plan === state.plan ? { lines, model } : { lines, model, plan }
}

/** The name the workflow is saved under; Save asks for it again, filled with this one. */
export function proposeName(input: Input): Outcome {
  const name = text(input.name, MAX_NAME + 1)
  if (!name) return refuse('Give a name.')
  if (name.length > MAX_NAME) return refuse(`A name has at most ${MAX_NAME} characters.`)
  const description = input.description === undefined ? null : text(input.description)
  return { lines: [`Named ${name}. Save asks for the name again.`], naming: { name, description } }
}

/** Removes one part: a trigger by its place, a condition by its kind, a step or a tool step by its name. */
export function proposeRemoval(state: DraftState, offer: GroupOffer, input: Input): Outcome {
  const next = copy(state.plan)
  if (input.part === 'tool') {
    if (!offer.tools) return refuse('The tools of this workflow cannot change here.')
    const step = state.model.steps.find((entry) => entry.id === text(input.name, 64))
    if (!step) return refuse('There is no tool step with this name.')
    return { lines: [`Removes: the tool step ${step.id} (${step.card?.title ?? step.tool} ${step.version}) and its wires.`], model: removeNode(state.model, step.id) }
  }
  if (!offer.outer) return refuse('This part cannot change here: automatic starts are off or this person may not change them.')
  if (input.part === 'trigger') {
    const index = typeof input.index === 'number' ? input.index : -1
    const trigger = next.triggers[index]
    if (!trigger) return refuse('There is no trigger at this place.')
    if (next.triggers.length === 1) return refuse('A workflow keeps one trigger at least. Propose another trigger in its place instead.')
    next.triggers.splice(index, 1)
    return finish(state, offer, next, [`Removes: ${triggerSummary(trigger, offer.now, names(offer))}.`])
  }
  if (input.part === 'condition') {
    const wanted = { kind: input.kind, per: input.per === 'hour' ? 'hour' : 'day' } as AnyCondition
    const limit = wanted.kind === 'starts' || wanted.kind === 'one_at_a_time'
    const list: AnyCondition[] = limit ? next.starts : next.conditions.items
    const at = list.findIndex((entry) => sameSlot(entry, wanted))
    if (at < 0) return refuse('There is no such condition.')
    const [gone] = list.splice(at, 1)
    if (next.conditions.items.length < 2) next.conditions.mode = 'all'
    return finish(state, offer, next, [`Removes: ${CONDITION_NAMES[gone!.kind]}: ${conditionWords(gone!, offer.now)}.`])
  }
  if (input.part === 'step') {
    const name = text(input.name, 64)
    const stage = next.stages.find((entry) => entry.name === name)
    if (!stage) return refuse('There is no step with this name.')
    const taker = next.stages.find((entry) => 'from_stage' in entry && entry.from_stage === name)
    if (taker) return refuse(`The step ${taker.name} takes its files from ${name}. Remove or change ${taker.name} first.`)
    next.stages = next.stages.filter((entry) => entry !== stage).map((entry) => ({ ...entry, needs: (entry.needs ?? []).filter((need) => need !== name) }) as AutomationStage)
    next.own.needs = next.own.needs.filter((need) => need !== name)
    return finish(state, offer, next, [`Removes: ${stageWords(stage, offer)}`])
  }
  return refuse('The parts are trigger, condition, step and tool.')
}
