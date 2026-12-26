// Who may edit, start, pause and decide a workflow that starts by itself, as the node checks it
// (lifecycle.rs, change.rs, admit.rs, control.rs). Unknown access or features never allow.
import type { Automation, AutomationRun, AutomationSpec, StageRun } from '@/lib/api/automations'
import { waitingFor } from './states'

/** WRITE on the group; `admin` is a human group admin or a realm groups admin, `home` is this realm. Null is unknown. */
export interface Access {
  write: boolean | null
  admin: boolean | null
  home?: boolean | null
}

/** The features in effect for the group; null while they are unknown. */
export interface Features {
  automations: boolean | null
  applets: boolean | null
}

type Workflow = Pick<Automation, 'lifecycle' | 'pending' | 'approved_by' | 'spec'>

/** The features a change of this spec needs: automations, and applets when an applet starts it. */
export function featuresAllow(spec: Pick<AutomationSpec, 'triggers'>, features: Features): boolean {
  if (features.automations !== true) return false
  return !spec.triggers.some((trigger) => trigger.kind === 'applet_submission') || features.applets === true
}

/** Create, edit, delete, save and ask for approval need WRITE on the group. */
export function mayEdit(access: Access): boolean {
  return access.write === true
}

/** Approve and reject need WRITE and a human group admin. */
export function mayDecide(access: Access): boolean {
  return access.write === true && access.admin === true
}

/** A start by hand: on, with a Manual trigger, and automatic starts on for the group. */
export function mayStart(automation: Workflow, access: Access, features: Features): boolean {
  return mayEdit(access) && automation.lifecycle === 'active' && features.automations === true
    && automation.spec.triggers.some((trigger) => trigger.kind === 'manual')
}

/** Kept events start while it is on; applets must be on too when an applet starts it. */
export function mayStartKept(automation: Workflow, access: Access, features: Features): boolean {
  return mayEdit(access) && automation.lifecycle === 'active' && featuresAllow(automation.spec, features)
}

export function mayPause(automation: Pick<Automation, 'lifecycle'>, access: Access): boolean {
  return mayEdit(access) && automation.lifecycle === 'active'
}

/** Only an approved workflow that is paused resumes; with its account switched off only by a local group admin. */
export function mayResume(automation: Workflow & Pick<Automation, 'pause_reason'>, access: Access, features: Features): boolean {
  if (automation.pause_reason === 'account_off' && (access.admin !== true || access.home === false || access.home === null)) return false
  return mayEdit(access) && automation.lifecycle === 'paused' && Boolean(automation.approved_by) && featuresAllow(automation.spec, features)
}

/** A draft asks for its first approval; a paused one asks when a change waits. */
export function mayRequest(automation: Workflow, access: Access, features: Features): boolean {
  const asks = automation.lifecycle === 'draft' || (automation.lifecycle === 'paused' && automation.pending !== null)
  return asks && mayEdit(access) && featuresAllow(automation.pending?.spec ?? automation.spec, features)
}

/** Approve is offered while something waits; the node needs the features on to approve. */
export function mayApprove(automation: Workflow, access: Access, features: Features): boolean {
  return mayDecide(access) && waitingFor(automation) !== null && featuresAllow(automation.pending?.spec ?? automation.spec, features)
}

/** Reject works with the features off; it keeps the approved spec. */
export function mayReject(automation: Workflow, access: Access): boolean {
  return mayDecide(access) && waitingFor(automation) !== null
}

export function mayDelete(automation: Pick<Automation, 'lifecycle'>, access: Access): boolean {
  return mayEdit(access) && automation.lifecycle !== 'removed'
}

const ENDED = ['succeeded', 'failed', 'cancelled', 'skipped']
const closed = (run: Pick<AutomationRun, 'state'>) => run.state === 'cancelling' || ENDED.includes(run.state)

export function mayCancelRun(run: Pick<AutomationRun, 'state'>, access: Access): boolean {
  return mayEdit(access) && !closed(run)
}

/** A failed run resumes once no step needs attention; a rejected approval asks again. */
export function mayResumeRun(run: Pick<AutomationRun, 'state' | 'stages'>, access: Access, features: Features): boolean {
  return mayEdit(access) && features.automations === true && run.state === 'failed'
    && !run.stages.some((stage) => stage.state === 'needs_attention') && run.stages.some((stage) => stage.state === 'failed')
}

/** A person says whether a step that needs attention happened. */
export function mayResolveStage(run: Pick<AutomationRun, 'state'>, stage: Pick<StageRun, 'state'>, access: Access): boolean {
  return mayEdit(access) && !closed(run) && stage.state === 'needs_attention'
}

/** Approve and reject of a step that waits; an expired one can no longer be decided. */
export function stageDecision(
  run: Pick<AutomationRun, 'state'>,
  stage: Pick<StageRun, 'state' | 'receipt'>,
  access: Access,
  features: Features,
  nowMs: number,
): { approve: boolean; reject: boolean } {
  const expires = stage.receipt.expires_at ? Date.parse(stage.receipt.expires_at) : null
  const open = mayDecide(access) && !closed(run) && stage.state === 'waiting_for_approval' && !(expires !== null && nowMs >= expires)
  return { approve: open && features.automations === true, reject: open }
}
