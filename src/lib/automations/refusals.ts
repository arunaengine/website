// Plain words for each refusal of the node's automation routes. A screen shows these, never the
// node's text or code; the node's fixed texts are matched here, in one place.
import type { AutomationRefusal } from '@/lib/api/automations'
import { retryText } from './words'

/** What the call was about, so a refusal names the right thing. */
export type Subject = 'workflow' | 'run' | 'step' | 'event'

const FEATURE_WORDS: Record<string, string> = {
  automations: 'Automatic workflow starts are',
  workflows: 'Workflows are',
  runs: 'Runs are',
  applets: 'Applets are',
}

const SCOPE_WORDS: Record<string, string> = {
  group: 'turned off for this group',
  node: 'turned off on this node',
  realm: 'turned off in this realm',
  default: 'off until a realm admin turns them on',
  dependency: 'off because workflows are turned off',
}

/** Why a feature refused, in one sentence. */
export function featureText(feature: string | null, scope: string | null): string {
  return `${FEATURE_WORDS[feature ?? ''] ?? 'This feature is'} ${SCOPE_WORDS[scope ?? ''] ?? 'turned off'}.`
}

// The node's own texts (change.rs, admit.rs, start.rs, firing.rs, firing_tx.rs) and their words.
const NODE_TEXTS: ReadonlyArray<[string, string]> = [
  ['only active automations can be paused', 'Only a workflow that is on can be paused.'],
  ['only approved paused automations can resume', 'Only an approved workflow that is paused can resume.'],
  ['automation has been removed', 'This workflow was deleted.'],
  ['automation has no manual trigger', 'This workflow has no Manual trigger, so nobody can start it by hand.'],
  ['outside input from public or guest applets', 'This came from outside the group, and this workflow does not take such input.'],
  ['kept event no longer matches', 'A chosen event no longer matches the triggers of this workflow. Nothing started.'],
  ['kept event exceeds max_chain_depth', 'A chosen event comes from too many workflows in a row. Nothing started.'],
  ['select at least one event_id', 'Choose at least one event.'],
  ['stage is not waiting for approval', 'This step was decided in the meantime, or it no longer waits. Nothing changed.'],
  ['approval stage expired', 'The time to decide this step has passed. Nothing changed.'],
  ['firing is already', 'The run has already ended. Nothing changed.'],
  ['resolve every needs_attention stage', 'Resolve every step that needs attention before you resume.'],
  ['only failed firings can be resumed', 'Only a failed run can be resumed.'],
  ['no failed stages remain to resume', 'No failed step is left to resume.'],
  ['is not in needs_attention', 'This step was resolved in the meantime. Nothing changed.'],
  ['unknown stage', 'This run has no such step.'],
  ['copy plan missing', 'The node has no record of this copy. Say it did not happen, so the step can run again.'],
  ['destination object version does not match', 'The file at the target is not the one this step copied. Look at the target first.'],
  ['planned copy destination version not found', 'The copied file is not at the target. Say it did not happen, so the step can run again.'],
  ['workflow belongs to a different group', 'That workflow belongs to another group.'],
  ['name needs', 'The name needs 1 to 120 characters.'],
]

const NOT_FOUND: Record<Subject, string> = {
  workflow: 'This workflow is not known. It may have been deleted.',
  run: 'This run is not known. It may belong to a group you cannot read.',
  step: 'This run has no such step.',
  event: 'An event you chose was started or removed in the meantime. Nothing started.',
}

/** The words for a refusal; `now` and `zone` place a retry time. */
export function refusalText(refusal: AutomationRefusal, subject: Subject = 'workflow', now: Date = new Date(), zone = 'UTC'): string {
  const known = NODE_TEXTS.find(([start]) => refusal.detail.includes(start))?.[1]
  switch (refusal.kind) {
    case 'not_found':
      return NOT_FOUND[subject]
    case 'forbidden':
      return subject === 'step' ? 'An admin of this group decides this.' : `You may not change ${subject === 'run' ? 'runs' : 'workflows'} of this group.`
    case 'feature_off':
      return featureText(refusal.feature, refusal.scope)
    case 'limited': {
      const what = refusal.detail.startsWith('max_active_firings') ? 'Too many runs of this workflow go on at once.' : 'It reached its limit of starts or of copied data.'
      return `Nothing started. ${what} ${retryText(refusal.retryAfter, now, zone)}`
    }
    case 'stale':
      return 'Someone changed this workflow since you opened it. Nothing changed.'
    case 'not_active':
      return 'The workflow must be on to start.'
    case 'busy':
      return 'Runs of this workflow still go on. Cancel them or let them end, then delete it.'
    case 'linked':
      return 'This workflow is already part of another workflow that starts by itself.'
    case 'conflict':
      return known ?? 'This changed in the meantime. Nothing changed.'
    case 'invalid':
      return known ?? 'The node did not take this. Check the triggers, conditions and steps.'
    case 'unavailable':
      return 'The node cannot answer right now. Try again in a moment.'
    default:
      return 'Something went wrong on the node. Try again later.'
  }
}
