// The steps of one start as its run page shows them. A run does not carry the steps of the revision
// that made it, so a step's kind and plan come from the workflow only while its revision is the same.
import type { Automation, AutomationRun, AutomationStage, CopiedFile, StageRun } from '@/lib/api/automations'
import { STEP_NAMES } from './words'

/** The workflow's steps when they are the ones that made the run; null when they may differ. */
export function runSteps(run: Pick<AutomationRun, 'revision'>, automation: Pick<Automation, 'revision' | 'spec'> | null): AutomationStage[] | null {
  return automation && automation.revision === run.revision ? automation.spec.stages : null
}

/** The step of the workflow behind a run's step, by name. */
export function stepOf(stage: Pick<StageRun, 'name'>, steps: AutomationStage[] | null): AutomationStage | null {
  return steps?.find((step) => step.name === stage.name) ?? null
}

/** What kind of step it is, from the workflow or else from what the run recorded; null when neither says. */
export function stepKind(stage: Pick<StageRun, 'state' | 'receipt'>, step: AutomationStage | null): string | null {
  if (step) return STEP_NAMES[step.kind] ?? null
  const receipt = stage.receipt
  if (receipt.workflow_run_id) return STEP_NAMES.run
  if (stage.state === 'waiting_for_approval' || receipt.approved_by || receipt.rejected_by) return STEP_NAMES.approval
  if (receipt.copied.length) return STEP_NAMES.copy
  if (receipt.dataset_id) return STEP_NAMES.dataset
  if (receipt.notified !== null) return STEP_NAMES.notify
  return null
}

/** The folder a copy wrote to, from its first copied file: "bucket" and "path/". */
export function copyFolder(copied: CopiedFile[]): { bucket: string; prefix: string } | null {
  const first = copied[0]
  if (!first) return null
  const cut = first.dest_key.lastIndexOf('/') + 1
  return { bucket: first.dest_bucket, prefix: first.dest_key.slice(0, cut) }
}

/** A step that ran no part yet; an ended run keeps its unstarted steps as not started. */
export function notStarted(stage: Pick<StageRun, 'state' | 'started_at'>): boolean {
  return (stage.state === 'pending' || stage.state === 'ready') && !stage.started_at
}

// The node's texts for a step's error that a person reads in plain words; others stay folded as reported.
const STEP_ERRORS: ReadonlyArray<[RegExp, string]> = [
  [/^approval stage expired$/, 'The time to decide this step passed.'],
  [/^workflow run \S+ failed$/, 'The workflow run of this step failed.'],
  [/^workflow run \S+ cancelled$/, 'The workflow run of this step was canceled.'],
]

/** A step's error in plain words; `reported` is the node's own text when no plain words fit. */
export function stepError(stage: Pick<StageRun, 'state' | 'error' | 'receipt'>): { text: string; reported: string | null } | null {
  if (!stage.error) return null
  // A rejection keeps the admin's note as the step's error (firing_tx.rs Decide).
  if (stage.receipt.rejected_by) {
    const note = stage.error === 'rejected by approver' ? '' : ` Their note: ${stage.error}`
    return { text: `A group admin rejected this step.${note}`, reported: null }
  }
  const known = STEP_ERRORS.find(([pattern]) => pattern.test(stage.error!))?.[1]
  if (known) return { text: known, reported: null }
  if (stage.state === 'needs_attention') return { text: 'The node could not confirm what this step did. Look at its target, then say whether it happened.', reported: stage.error }
  return { text: 'This step failed.', reported: stage.error }
}
