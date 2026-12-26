// The state of a workflow that starts by itself, of its runs and of their steps, as a person reads
// them: one word and the tone of its pill. Words the run list shares come from STATE_WORDS.
import type { Automation, AutomationLifecycle, AutomationRun, RunState, StageRun, StageState } from '@/lib/api/automations'
import type { StateTone } from '@/lib/stateBadge'
import { STATE_WORDS } from '@/lib/terms'

export interface StateWord {
  label: string
  tone: StateTone
}

const UNKNOWN: StateWord = { label: STATE_WORDS.unknown, tone: 'count' }

const LIFECYCLE: Record<AutomationLifecycle, StateWord> = {
  draft: { label: 'Draft', tone: 'idle' },
  waiting_for_approval: { label: 'Waiting for approval', tone: 'attention' },
  active: { label: 'On', tone: 'done' },
  paused: { label: 'Paused', tone: 'idle' },
  removed: { label: 'Removed', tone: 'idle' },
}

/** On, Paused, Draft or Waiting for approval; an unknown lifecycle stays unknown. */
export function workflowState(automation: Pick<Automation, 'lifecycle'>): StateWord {
  return LIFECYCLE[automation.lifecycle] ?? UNKNOWN
}

/** The first approval of a new workflow, or a change to an approved one. */
export type Waiting = 'first_approval' | 'change'

export const WAITING_WORDS: Record<Waiting, string> = {
  first_approval: 'First approval',
  change: 'Changes to approve',
}

/** What waits for a group admin; an approved workflow keeps running while a change waits. */
export function waitingFor(automation: Pick<Automation, 'lifecycle' | 'pending' | 'approved_by'>): Waiting | null {
  if (automation.lifecycle === 'removed') return null
  if (!automation.pending && automation.lifecycle !== 'waiting_for_approval') return null
  return automation.approved_by ? 'change' : 'first_approval'
}

const PAUSE_WORDS: Record<string, string> = {
  owner: 'Paused by a person',
  approver: 'Paused by a group admin',
  chain_depth: 'Paused: too many workflows in a row',
  missing_grant: 'Paused: a right it needs is missing',
  account_off: 'Paused: its account was switched off',
}

/** Why the node paused it, in a few words; null while it is not paused. */
export function pauseText(automation: Pick<Automation, 'lifecycle' | 'pause_reason'>): string | null {
  if (automation.lifecycle !== 'paused') return null
  const reason = automation.pause_reason
  if (!reason) return 'Paused'
  return PAUSE_WORDS[reason] ?? (reason.startsWith('error') ? 'Paused after an error' : 'Paused')
}

const RUN: Record<RunState, StateWord> = {
  running: { label: STATE_WORDS.running, tone: 'progress' },
  waiting_for_approval: { label: 'Waiting for approval', tone: 'attention' },
  needs_attention: { label: 'Needs attention', tone: 'attention' },
  cancelling: { label: STATE_WORDS.cancelling, tone: 'attention' },
  succeeded: { label: STATE_WORDS.completed, tone: 'done' },
  failed: { label: STATE_WORDS.failed, tone: 'failed' },
  cancelled: { label: STATE_WORDS.cancelled, tone: 'idle' },
  skipped: { label: 'Skipped', tone: 'idle' },
}

const STAGE: Record<StageState, StateWord> = {
  ...RUN,
  pending: { label: 'Not started', tone: 'idle' },
  ready: { label: 'Ready', tone: 'idle' },
}

const REJECTED: StateWord = { label: 'Rejected', tone: 'failed' }

/** A step a group admin rejected: the node records it as failed with the person who rejected. */
export function isRejected(stage: Pick<StageRun, 'state' | 'receipt'>): boolean {
  return stage.state === 'failed' && Boolean(stage.receipt?.rejected_by)
}

/** A run that failed because a group admin rejected one of its steps. */
export function runRejected(run: Pick<AutomationRun, 'state' | 'stages'>): boolean {
  return run.state === 'failed' && run.stages.some(isRejected)
}

export function runState(run: Pick<AutomationRun, 'state' | 'stages'>): StateWord {
  if (runRejected(run)) return REJECTED
  return RUN[run.state] ?? UNKNOWN
}

export function stageState(stage: Pick<StageRun, 'state' | 'receipt'>): StateWord {
  if (isRejected(stage)) return REJECTED
  return STAGE[stage.state] ?? UNKNOWN
}

const ENDED: ReadonlySet<string> = new Set(['succeeded', 'failed', 'cancelled', 'skipped'])

/** Whether the run ended; an unknown state has not. */
export function runEnded(state: string | null | undefined): boolean {
  return ENDED.has(state ?? '')
}
