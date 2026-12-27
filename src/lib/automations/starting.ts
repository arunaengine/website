// Where Run and Run again of a workflow that starts by itself lead: the launch page of its one tool
// workflow, the launch page of the whole workflow, or one line why not. Every place that offers them
// asks here; none of them starts anything itself.
import type { RouteLocationRaw } from 'vue-router'
import type { Automation, AutomationRun, AutomationSpec, AutomationStage, KeptEvent, TriggerKind } from '@/lib/api/automations'
import type { Access, Features } from './rights'
import { runEnded } from './states'

/** `tools`: the launch page of the one tool workflow; `whole`: the launch page of the whole workflow. */
export type Lead =
  | { kind: 'tools'; to: RouteLocationRaw }
  | { kind: 'whole'; to: RouteLocationRaw }
  | { kind: 'why'; text: string }

type Workflow = Pick<Automation, 'automation_id' | 'name' | 'lifecycle' | 'spec' | 'host_node'>

const IS: Partial<Record<Automation['lifecycle'], string>> = {
  draft: 'is a draft',
  waiting_for_approval: 'waits for approval',
  paused: 'is paused',
  removed: 'is deleted',
}

const EVENT_WORDS: Partial<Record<TriggerKind, string>> = {
  data_uploaded: 'the upload',
  applet_submission: 'the applet submission',
  run_finished: 'the finished run',
}

const manualOf = (spec: Pick<AutomationSpec, 'triggers'>) => spec.triggers.some((trigger) => trigger.kind === 'manual')

/** A workflow whose one step runs a tool workflow starts that tool workflow on its own. */
function oneTool(stages: readonly AutomationStage[]): Extract<AutomationStage, { kind: 'run' }> | null {
  const only = stages.length === 1 ? stages[0]! : null
  return only?.kind === 'run' ? only : null
}

/** Why this person may not start anything in the group; null while unknown, '' when they may. */
function personWhy(access: Access, group: string): string | null {
  if (access.write === null) return null
  return access.write ? '' : `You have read-only access in ${group}, so you cannot start runs.`
}

function stateWhy(automation: Workflow, kept: boolean): string {
  if (automation.lifecycle === 'active') return ''
  return `${automation.name} ${IS[automation.lifecycle] ?? 'is not on'}, so ${kept ? 'its kept events cannot start' : 'it cannot start'} until it is on.`
}

function featureWhy(automation: Workflow, features: Features, group: string, kept: boolean): string | null {
  if (features.automations === null) return null
  if (!features.automations) return `Automatic workflow starts are turned off for ${group}, so ${automation.name} cannot start.`
  if (!kept || !automation.spec.triggers.some((trigger) => trigger.kind === 'applet_submission')) return ''
  if (features.applets === null) return null
  return features.applets ? '' : `Applets are turned off for ${group}, so ${automation.name} cannot start.`
}

/** Why a start by hand (`hand`) or from a kept event (`event`) cannot go now; null while unknown, '' when it can. */
export function startWhy(automation: Workflow, access: Access, features: Features, group: string, from: 'hand' | 'event'): string | null {
  const person = personWhy(access, group)
  if (person !== '') return person
  if (from === 'hand' && !manualOf(automation.spec)) return `${automation.name} has no Manual trigger, so nobody can start it by hand.`
  return stateWhy(automation, from === 'event') || featureWhy(automation, features, group, from === 'event')
}

function toolsTo(automation: Workflow, stage: Extract<AutomationStage, { kind: 'run' }>, again: string | null): RouteLocationRaw {
  const query: Record<string, string> = { version: String(stage.version), automation: automation.automation_id }
  if (again) Object.assign(query, { again, node: automation.host_node })
  return { name: 'workflow-launch', params: { workflowId: stage.workflow_id }, query }
}

/** The Studio of a workflow with triggers, on the node that holds it. */
export function studioTo(automationId: string, node: string | null): RouteLocationRaw {
  return { name: 'automation-edit', params: { automationId }, query: node ? { node } : {} }
}

function wholeTo(automation: Workflow, extra: Record<string, string> = {}): RouteLocationRaw {
  return { name: 'automation-launch', params: { automationId: automation.automation_id }, query: { node: automation.host_node, ...extra } }
}

/** Run of a workflow; null while the person's rights or the group's features are not known yet. */
export function runLead(automation: Workflow, access: Access, features: Features, group: string): Lead | null {
  const person = personWhy(access, group)
  if (person !== '') return person === null ? null : { kind: 'why', text: person }
  const early = (manualOf(automation.spec) ? '' : `${automation.name} has no Manual trigger, so nobody can start it by hand.`) || stateWhy(automation, false)
  if (early) return { kind: 'why', text: early }
  const tool = oneTool(automation.spec.stages)
  if (tool) return { kind: 'tools', to: toolsTo(automation, tool, null) }
  const why = featureWhy(automation, features, group, false)
  if (why === null) return null
  return why ? { kind: 'why', text: why } : { kind: 'whole', to: wholeTo(automation) }
}

const canonical = (value: unknown): string => JSON.stringify(value, (_key, inner: unknown) => (
  inner && typeof inner === 'object' && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([left], [right]) => left.localeCompare(right))) : inner))

/** The kept event a start came from, while the node keeps it. A run names no event ID, so it matches by content. */
export function keptOf(run: Pick<AutomationRun, 'trigger_event'>, kept: readonly KeptEvent[]): KeptEvent | null {
  const wanted = canonical(run.trigger_event)
  return kept.find((entry) => canonical(entry.event) === wanted) ?? null
}

/**
 * Run again of an ended start. `automation` is null when it was deleted, `kept` the events the node keeps
 * (null while not read). Null while the start goes on or something it needs is not known yet.
 */
export function againLead(
  run: Pick<AutomationRun, 'firing_id' | 'state' | 'trigger_kind' | 'trigger_event' | 'stages'>,
  automation: Workflow | null,
  kept: readonly KeptEvent[] | null,
  access: Access,
  features: Features,
  group: string,
): Lead | null {
  if (!runEnded(run.state)) return null
  if (!automation) return { kind: 'why', text: 'The workflow of this run was deleted, so it cannot start again.' }
  const person = personWhy(access, group)
  if (person !== '') return person === null ? null : { kind: 'why', text: person }
  const tool = oneTool(automation.spec.stages)
  if (tool) {
    const earlier = run.stages.find((stage) => stage.name === tool.name)?.receipt.workflow_run_id ?? null
    return { kind: 'tools', to: toolsTo(automation, tool, earlier) }
  }
  const kind = run.trigger_event?.kind ?? run.trigger_kind
  if (kind === 'manual' || kind === 'schedule') {
    if (kind === 'schedule' && !manualOf(automation.spec)) return { kind: 'why', text: `The schedule started this run, and ${automation.name} has no Manual trigger, so it cannot start again by hand.` }
    const why = startWhy(automation, access, features, group, 'hand')
    if (why === null) return null
    return why ? { kind: 'why', text: why } : { kind: 'whole', to: wholeTo(automation, kind === 'manual' ? { again: run.firing_id } : {}) }
  }
  if (kept === null) return null
  const event = keptOf(run, kept)
  if (!event) return { kind: 'why', text: `The node keeps no copy of ${EVENT_WORDS[kind] ?? 'the event'} that started this run, so it cannot start again.` }
  const why = startWhy(automation, access, features, group, 'event')
  if (why === null) return null
  return why ? { kind: 'why', text: why } : { kind: 'whole', to: wholeTo(automation, { event: event.event_id }) }
}

/** A value a start by hand takes: each `{{trigger.<key>}}` in the inputs or values of a run step. */
export interface StartField {
  key: string
  /** The input of the step's workflow it fills, for its title. */
  input: string
  stage: string
  workflowId: string
  version: number
  /** An event key inside a longer value, such as an address; it is asked under its own name. */
  part?: boolean
}

// The node binds every key of a start by hand as `trigger.<key>` (run_stage.rs trigger_vars), and
// `trigger.values` as all of them. Only an event binds the keys below, so a start by hand asks for them.
export const EVENT_KEYS: Partial<Record<TriggerKind, readonly string[]>> = {
  data_uploaded: ['bucket', 'key', 'version_id', 'path', 'filename', 'size_bytes'],
  run_finished: ['workflow_id', 'run_id', 'status'],
  applet_submission: ['applet_id', 'version_id', 'pseudonym', 'bucket', 'key'],
  schedule: ['at', 'at_ms'],
}

export function startFields(spec: Pick<AutomationSpec, 'triggers' | 'stages'>): StartField[] {
  const events = new Set(spec.triggers.flatMap((trigger) => EVENT_KEYS[trigger.kind] ?? []))
  const fields: StartField[] = []
  // Keys that an input takes alone; the first such input gives the value its type.
  const alone = new Set<string>()
  for (const stage of spec.stages) {
    if (stage.kind !== 'run') continue
    for (const raw of [stage.inputs_json, stage.values_json]) {
      let parsed: unknown
      try {
        parsed = JSON.parse(raw || '{}')
      } catch {
        continue
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
      for (const [input, value] of Object.entries(parsed)) {
        for (const found of JSON.stringify(value).matchAll(/\{\{trigger\.(\w+)\}\}/g)) {
          const key = found[1]!
          if (key === 'values') continue
          const whole = value === found[0]
          const part = events.has(key) && !whole
          const known = fields.find((field) => field.key === key)
          if (!known) fields.push({ key, input, stage: stage.name, workflowId: stage.workflow_id, version: stage.version, ...(part ? { part } : {}) })
          else if (whole && !alone.has(key)) {
            Object.assign(known, { input, stage: stage.name, workflowId: stage.workflow_id, version: stage.version })
            delete known.part
          }
          if (whole) alone.add(key)
        }
      }
    }
  }
  return fields
}
