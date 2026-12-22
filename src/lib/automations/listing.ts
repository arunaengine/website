// What the Workflows list and the list of runs show of a workflow that starts by itself: the state
// chip each row counts in, what waits, the events it reacts to, and a start's progress in words.
import type { Automation, AutomationRun, AutomationSpec, TriggerKind } from '@/lib/api/automations'
import type { WorkflowSummary } from '@/lib/api/workflows'
import { formatNumber } from '@/lib/utils'
import { waitingFor } from './states'

/** The state chips of the Workflows list; every row counts in exactly one, so they add up to All. */
export type ListState = 'on' | 'paused' | 'draft' | 'waiting_for_approval'

export const LIST_STATES: ReadonlyArray<{ value: ListState; label: string }> = [
  { value: 'on', label: 'On' },
  { value: 'paused', label: 'Paused' },
  { value: 'draft', label: 'Draft' },
  { value: 'waiting_for_approval', label: 'Waiting for approval' },
]

/** The chip of `?state=`; an unknown value shows every row. */
export function listState(value: unknown): ListState | '' {
  return LIST_STATES.some((entry) => entry.value === value) ? (value as ListState) : ''
}

/** A workflow of tools has no lifecycle: it starts with Run whenever someone asks, so it is on. */
export function rowState(automation: Pick<Automation, 'lifecycle'> | null): ListState | null {
  if (!automation) return 'on'
  switch (automation.lifecycle) {
    case 'active':
      return 'on'
    case 'paused':
    case 'draft':
    case 'waiting_for_approval':
      return automation.lifecycle
    default:
      return null
  }
}

/**
 * The chip a row counts in: whatever waits for a group admin comes first, a change to a workflow that
 * is on too, so the chip, the overview and the approvals name the same number.
 */
export function listPart(row: Pick<ListRow, 'automation' | 'state'>): ListState | null {
  return row.automation && waitingFor(row.automation) ? 'waiting_for_approval' : row.state
}

/** What waits for a group admin, as the line under the name; null while nothing waits. */
export function waitingLine(automation: Pick<Automation, 'lifecycle' | 'pending' | 'approved_by'>): string | null {
  const waits = waitingFor(automation)
  if (waits === 'first_approval') return 'Waits for its first approval'
  if (waits === 'change') return 'A change waits for approval'
  return null
}

/** One row of the Workflows list: a workflow that starts by itself with the workflow it holds, or a workflow of tools. */
export interface ListRow {
  key: string
  name: string
  automation: Automation | null
  workflow: (WorkflowSummary & { automation_id?: string | null }) | null
  /** Null while the node that hosts its workflow did not answer. */
  state: ListState | null
}

/**
 * One row per saved workflow: a workflow held by one that starts by itself is part of that row. When
 * a host node did not answer (`complete` false), a held workflow keeps an unknown state.
 */
export function listRows(workflows: ListRow['workflow'][], automations: Automation[], complete: boolean): ListRow[] {
  const byId = new Map(automations.map((automation) => [automation.automation_id, automation]))
  const held = new Set(automations.map((automation) => automation.workflow_id).filter(Boolean))
  const rows: ListRow[] = automations.map((automation) => ({
    key: `automation:${automation.automation_id}`,
    name: automation.name,
    automation,
    workflow: workflows.find((workflow) => workflow?.workflow_id === automation.workflow_id || workflow?.automation_id === automation.automation_id) ?? null,
    state: rowState(automation),
  }))
  for (const workflow of workflows) {
    if (!workflow || held.has(workflow.workflow_id) || (workflow.automation_id && byId.has(workflow.automation_id))) continue
    const unknown = Boolean(workflow.automation_id) && !complete
    rows.push({ key: `workflow:${workflow.workflow_id}`, name: workflow.name, automation: null, workflow, state: unknown ? null : 'on' })
  }
  return rows.sort((left, right) => left.name.localeCompare(right.name))
}

/**
 * The public workflows of other groups that "With public" adds below the group's own rows. To this
 * person each is a workflow of tools to read and run by hand, also one whose triggers he cannot read.
 */
export function publicRows(workflows: ListRow['workflow'][], groupId: string): ListRow[] {
  return workflows
    .filter((workflow): workflow is NonNullable<ListRow['workflow']> => Boolean(workflow) && workflow!.group_id !== groupId && workflow!.visibility === 'public')
    .map((workflow) => ({ key: `public:${workflow.workflow_id}`, name: workflow.name, automation: null, workflow, state: 'on' }))
}

const EVENT_TRIGGERS: ReadonlySet<TriggerKind> = new Set(['data_uploaded', 'applet_submission', 'run_finished'])

/** Whether something outside a person's hand starts it: a file, an applet or another run. */
export function hasEvents(spec: Pick<AutomationSpec, 'triggers'>): boolean {
  return spec.triggers.some((trigger) => EVENT_TRIGGERS.has(trigger.kind))
}

/** Whether a start came from such an event, so the events page lists it. */
export function fromEvent(run: Pick<AutomationRun, 'trigger_kind'>): boolean {
  return EVENT_TRIGGERS.has(run.trigger_kind)
}

/** "2 of 3 steps completed"; a start without steps has no count to give. */
export function progressText(run: Pick<AutomationRun, 'state' | 'stages' | 'reason'>): string {
  if (run.state === 'skipped') return `Not started. ${run.reason || 'No reason was recorded.'}`
  const total = run.stages.length
  if (!total) return 'Not stated'
  const done = run.stages.filter((stage) => stage.state === 'succeeded').length
  return `${formatNumber(done)} of ${formatNumber(total)} ${total === 1 ? 'step' : 'steps'} completed`
}

/** "2 of 4", the count beside a state; null for a start without steps. */
export function stepCount(run: Pick<AutomationRun, 'state' | 'stages'>): string | null {
  if (run.state === 'skipped' || !run.stages.length) return null
  return `${formatNumber(run.stages.filter((stage) => stage.state === 'succeeded').length)} of ${formatNumber(run.stages.length)}`
}

/** The steps of a start by how they stand, as the parts of a bar; nothing for one without steps. */
export function stepParts(run: Pick<AutomationRun, 'state' | 'stages'>) {
  if (run.state === 'skipped' || !run.stages.length) return []
  const count = (...states: string[]) => run.stages.filter((stage) => states.includes(stage.state)).length
  const parts = [
    { label: 'Completed', value: count('succeeded'), tone: 'ok' as const },
    { label: 'Running', value: count('running', 'cancelling'), tone: 'running' as const },
    { label: 'Waiting', value: count('waiting_for_approval', 'needs_attention'), tone: 'warn' as const },
    { label: 'Failed', value: count('failed'), tone: 'failed' as const },
  ]
  return [...parts, { label: 'Not done', value: run.stages.length - parts.reduce((sum, part) => sum + part.value, 0), tone: 'muted' as const }]
}

/** The groups of the runs list a start counts in; starts add waiting, attention and skipped. */
export type StartGroup = 'active' | 'done' | 'failed' | 'canceled' | 'waiting' | 'attention' | 'skipped' | 'unknown'

export function startGroup(state: string): StartGroup {
  switch (state) {
    case 'running':
    case 'cancelling':
      return 'active'
    case 'succeeded':
      return 'done'
    case 'failed':
      return 'failed'
    case 'cancelled':
      return 'canceled'
    case 'waiting_for_approval':
      return 'waiting'
    case 'needs_attention':
      return 'attention'
    case 'skipped':
      return 'skipped'
    default:
      return 'unknown'
  }
}

// Why the node kept an event instead of starting a run (matcher.rs write_kept).
const KEPT_REASONS: Record<string, string> = {
  paused: 'It was paused.',
  draft: 'It was a draft.',
  waiting_for_approval: 'It waited for its first approval.',
  chain_depth: 'Too many workflows started one another in a row.',
  feature_disabled: 'Automatic starts were off.',
  applets_disabled: 'Applets were off.',
  max_active_firings: 'Too many of its runs went on at once.',
  rate_limited: 'The limit on starts per hour or day was reached.',
}

export function keptReason(reason: string): string {
  return KEPT_REASONS[reason] ?? 'The node kept it.'
}
