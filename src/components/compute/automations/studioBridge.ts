// The Studio's side of "Build with the assistant": what the assistant reads of the open draft, and
// how a checked proposal reaches the canvas after the person's go. A proposal is bound to the draft
// and the session it was made for; when either moved on, it is not applied.
import { nodeClientReady } from '@/composables/aruna/state'
import { cardOf, type WorkflowStudio } from '@/composables/useWorkflowStudio'
import type { ChoiceState } from '@/composables/useStudioChoices'
import { getTool, listTools } from '@/lib/api/workflows'
import type { StudioBridge, StudioChoices, StudioOffer, StudioPart, StudioSummary, ToolChoice } from '@/lib/assistant/studioTools'
import { LIMIT_GROUPS, READY_SETS, readySetName } from '@/lib/automations/limits'
import { OWN } from '@/lib/automations/plan'
import {
  proposeCondition,
  proposeLimits,
  proposeName,
  proposeRemoval,
  proposeResults,
  proposeStep,
  proposeTool,
  proposeTrigger,
  type GroupOffer,
  type Outcome,
} from '@/lib/automations/proposal'
import {
  CONDITION_NAMES,
  STEP_NAMES,
  TRIGGER_NAMES,
  conditionSummary,
  limitConditionText,
  stepSummary,
  triggerSummary,
  withLimitConditions,
} from '@/lib/automations/words'
import { ownZone } from './fields'
import type { WorkflowChoice } from './parts'

export interface BridgeSource {
  studio: WorkflowStudio
  groupId: () => string
  groupName: () => string
  sessionEpoch: () => number
  buckets: () => { state: ChoiceState; names: readonly string[] }
  workflows: () => { state: ChoiceState; list: readonly WorkflowChoice[] }
  /** The person may change this workflow at all. */
  writable: () => boolean
  /** Triggers besides Manual, conditions, steps after the tools and limits may change. */
  outer: () => boolean
  /** The tools of a composed workflow may change. */
  tools: () => boolean
  applets: () => boolean | null
  /** The errors the Studio's checks show now. */
  problems: () => string[]
}

const TRIGGER_FIELDS: Record<string, string> = {
  manual: 'none',
  data_uploaded: 'bucket, prefix (a folder), pattern (such as *.fastq.gz)',
  schedule: 'every (day, week or hours), at (HH:MM), days (for week), hours (1 to 24, for hours), zone',
  run_finished: 'workflow_id, status (succeeded or failed; leave out for either)',
  applet_submission: 'none',
}
const CONDITION_FIELDS: Record<string, string> = {
  time_of_day: 'from and to (HH:MM), zone',
  weekdays: 'days, zone',
  file: 'pattern, min_bytes, max_bytes',
  starts: 'per (hour or day), max',
  one_at_a_time: 'max runs at once',
}
const STEP_FIELDS: Record<string, string> = {
  run: 'workflow_id, output_bucket, output_prefix',
  approval: 'message, timeout_hours',
  copy: 'from_stage, file (a pattern), dest_bucket, dest_template ({date}, {filename})',
  dataset: 'from_stage, metadata_path, name_template, description',
  notify: 'audience (group_admins or group_members), message',
}

const STALE = 'The workflow changed while the person decided. Read it again and propose the change anew.'

export function studioBridge(source: BridgeSource): StudioBridge {
  const { studio } = source
  const now = () => new Date()
  const workflowName = (id: string) => source.workflows().list.find((entry) => entry.id === id)?.name
  const ownName = () => studio.plan.value.own.name

  function summary(): StudioSummary {
    const plan = studio.plan.value
    const at = now()
    const names = { workflow: workflowName }
    const shownStage = (name: string) => (name === OWN ? ownName() : name)
    return {
      group: source.groupName(),
      saved_name: studio.workflow.value?.name ?? studio.automation.value?.name ?? '',
      name: studio.name.value,
      starts_editable: source.writable() && source.outer(),
      tools_editable: source.writable() && source.tools(),
      triggers: plan.triggers.map((trigger, index) => ({ index, ...trigger, words: triggerSummary(trigger, at, names) })),
      conditions: {
        mode: plan.conditions.mode,
        items: [
          ...plan.conditions.items.map((item) => ({ ...item, words: conditionSummary(item, at) })),
          ...plan.starts.map((item) => ({ ...item, words: limitConditionText(item) })),
        ],
      },
      tools: studio.model.value.steps.map((step) => ({ step: step.id, tool_id: step.tool, version: step.version, words: `${step.card?.title ?? step.tool} ${step.version}` })),
      tools_step: studio.hasTools.value ? plan.own.name : null,
      results: studio.hasTools.value ? { bucket: plan.own.output_bucket, prefix: plan.own.output_prefix } : null,
      steps: plan.stages.map((stage) => {
        const from = 'from_stage' in stage ? { from_stage: shownStage(stage.from_stage) } : {}
        const shown = 'from_stage' in stage && stage.from_stage === OWN ? { ...stage, from_stage: 'its tools' } : stage
        return { ...stage, ...from, needs: (stage.needs ?? []).map(shownStage), words: stepSummary(shown as typeof stage, names) }
      }),
      limits: readySetName(withLimitConditions(plan.limits, plan.starts)),
      problems: source.problems(),
    }
  }

  function choices(): StudioChoices {
    const outer = source.writable() && source.outer()
    const workflows = source.workflows()
    const buckets = source.buckets()
    const triggerKinds = ['manual', ...(outer ? ['data_uploaded', 'schedule', 'run_finished', ...(source.applets() ? ['applet_submission'] : [])] : [])]
    const listed = <T>(state: ChoiceState, list: T[]) => (state === 'ready' ? list : state === 'loading' ? 'loading' as const : 'not available' as const)
    return {
      triggers: triggerKinds.map((kind) => ({ kind, name: TRIGGER_NAMES[kind as keyof typeof TRIGGER_NAMES], fields: TRIGGER_FIELDS[kind]! })),
      conditions: outer ? Object.entries(CONDITION_FIELDS).map(([kind, fields]) => ({ kind, name: CONDITION_NAMES[kind as keyof typeof CONDITION_NAMES], fields })) : [],
      steps: outer ? Object.entries(STEP_FIELDS).map(([kind, fields]) => ({ kind, name: STEP_NAMES[kind as keyof typeof STEP_NAMES], fields })) : [],
      ready_sets: outer ? READY_SETS.map((set) => ({ key: set.key, name: set.name, line: set.line })) : [],
      limits: outer ? LIMIT_GROUPS.flatMap((group) => group.fields.map((field) => ({ key: field.key, label: field.label, unit: field.unit === 'bytes' ? 'bytes' : field.unit === 'time' ? 'milliseconds' : field.noun ?? 'count' }))) : [],
      buckets: listed(buckets.state, [...buckets.names]),
      workflows: listed(workflows.state, workflows.list.map((entry) => ({ workflow_id: entry.id, name: entry.name, latest_version: entry.latest }))),
      time_zone: ownZone(),
    }
  }

  async function findTools(text: string, cursor?: string): Promise<{ tools: ToolChoice[]; next_cursor?: string }> {
    const page = await listTools({ group_id: source.groupId() || undefined, q: text.trim() || undefined, cursor, limit: 20 }, await nodeClientReady(null, source.sessionEpoch()))
    const tools = page.items.map((tool) => ({
      tool_id: tool.tool_id,
      version: tool.version,
      title: tool.title,
      description: tool.description ?? '',
      inputs: tool.inputs.map((port) => port.name),
      outputs: tool.outputs.map((port) => port.name),
    }))
    return page.next_cursor ? { tools, next_cursor: page.next_cursor } : { tools }
  }

  function offerNow(): GroupOffer {
    const buckets = source.buckets()
    const workflows = source.workflows()
    return {
      buckets: buckets.state === 'ready' ? buckets.names : null,
      workflows: workflows.state === 'ready' ? workflows.list : null,
      outer: source.outer(),
      tools: source.tools(),
      applets: source.applets(),
      zone: ownZone(),
      now: now(),
    }
  }

  async function propose(part: StudioPart, input: Record<string, unknown>): Promise<StudioOffer | string> {
    if (!source.writable()) return 'This person may only read this workflow.'
    const base = { plan: studio.plan.value, model: studio.model.value, epoch: source.sessionEpoch() }
    const current = () => studio.plan.value === base.plan && studio.model.value === base.model && source.sessionEpoch() === base.epoch
    if (part === 'undo') {
      if (!studio.canUndo.value) return 'There is no change to take back.'
      return { lines: ['Takes back the last change of the workflow.'], apply: () => (current() ? (studio.undo(), null) : STALE) }
    }
    const state = { plan: base.plan, model: base.model, hasTools: studio.hasTools.value }
    let outcome: Outcome
    if (part === 'tool') {
      const id = typeof input.tool_id === 'string' ? input.tool_id : ''
      const version = typeof input.version === 'string' ? input.version : ''
      if (!id || !version) return 'Give the tool_id and version that find_workflow_tools answered.'
      let card
      try {
        card = cardOf(await getTool(id, version, await nodeClientReady(null, base.epoch)))
      } catch {
        return 'The catalog has no tool with this id and version for this group.'
      }
      if (!current()) return STALE
      outcome = proposeTool(state, offerNow(), card, typeof input.after === 'string' && input.after ? input.after : null)
    } else {
      const offer = offerNow()
      outcome = part === 'trigger' ? proposeTrigger(state, offer, input)
        : part === 'condition' ? proposeCondition(state, offer, input)
          : part === 'step' ? proposeStep(state, offer, input)
            : part === 'limits' ? proposeLimits(state, offer, input)
              : part === 'results' ? proposeResults(state, offer, input)
                : part === 'remove' ? proposeRemoval(state, offer, input)
                  : proposeName(input)
    }
    if ('refused' in outcome) return outcome.refused
    const { lines, plan, model, naming } = outcome
    return {
      lines,
      apply: () => {
        if (!current()) return STALE
        if (model && plan) studio.applyDraft(model, plan)
        else if (model) studio.apply(model)
        else if (plan) studio.applyPlan(plan)
        if (naming) {
          studio.name.value = naming.name
          if (naming.description !== null) studio.description.value = naming.description
        }
        return null
      },
    }
  }

  return { summary, choices, findTools, propose }
}
