// The kinds a person can add in the Studio, in the order the parts and menus list them.
import type { AutomationCondition, AutomationStage, CheckKind, TriggerKind } from '@/lib/api/automations'
import type { LimitCondition } from '@/lib/automations/words'

/** A condition of the spec, or a limit on starts shown as one. */
export type AnyCondition = AutomationCondition | LimitCondition

export const TRIGGER_KINDS: readonly TriggerKind[] = ['manual', 'data_uploaded', 'applet_submission', 'run_finished', 'schedule']
export const CONDITION_KINDS: readonly CheckKind[] = ['time_of_day', 'weekdays', 'starts', 'one_at_a_time', 'file']
/** Follow-up steps; a run of another workflow is added from the list of workflows. */
export const FOLLOW_KINDS: ReadonlyArray<AutomationStage['kind']> = ['approval', 'copy', 'dataset', 'notify']

/** What a canvas card or a part asks the page to open. */
export type StudioAction =
  | { open: 'trigger'; index: number | null; kind: TriggerKind }
  | { open: 'condition'; index: number | null; kind: CheckKind; start: boolean }
  | { open: 'stage'; name: string | null; kind: AutomationStage['kind']; workflow?: string }
  | { open: 'mode'; mode: 'all' | 'any' }

/** The id a card's Configure sends, as the page reads it; null for a card of the tools. */
export function actionOf(id: string, kinds: { trigger: (index: number) => TriggerKind | undefined; condition: (index: number, start: boolean) => CheckKind | undefined; stage: (name: string) => AutomationStage['kind'] | undefined }): StudioAction | null {
  const [head, rest = ''] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)]
  if (head === 'trigger') {
    const kind = kinds.trigger(Number(rest))
    return kind ? { open: 'trigger', index: Number(rest), kind } : null
  }
  if (head === 'condition' || head === 'start') {
    const kind = kinds.condition(Number(rest), head === 'start')
    return kind ? { open: 'condition', index: Number(rest), kind, start: head === 'start' } : null
  }
  if (head === 'condition-new' && (CONDITION_KINDS as readonly string[]).includes(rest)) {
    const kind = rest as CheckKind
    return { open: 'condition', index: null, kind, start: kind === 'starts' || kind === 'one_at_a_time' }
  }
  if (head === 'stage') {
    const kind = kinds.stage(rest)
    return kind ? { open: 'stage', name: rest, kind } : null
  }
  if (head === 'mode' && (rest === 'all' || rest === 'any')) return { open: 'mode', mode: rest }
  return null
}

/** A workflow a step can run, with its newest version (versions count from 1). */
export interface WorkflowChoice {
  id: string
  name: string
  latest: number
}

/** How a review ended: decided here, refused as changed meanwhile, or decided elsewhere before it opened. */
export type ReviewOutcome = 'approve' | 'reject' | 'stale' | 'meantime'
