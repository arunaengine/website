// What waits for approval in a group, of every kind, and who may decide each kind as the node
// checks it today. A further kind adds one entry to KINDS, one row shape and its rule in
// DECIDES; the list, its chips and the tab count follow from these.
import { spaced } from '@/lib/utils'
import type { Applet } from '@/lib/api/applets'
import type { Automation, AutomationRun, StageRun } from '@/lib/api/automations'
import type { FeatureState } from '@/lib/api/effectiveFeatures'
import type { InstallView } from '@/lib/api/plugins'
import { requestText } from '@/lib/applets/grants'
import { featureVerb, nodeFeature } from '@/lib/features'
import { mayApprove as mayApproveVersion, mayReject as mayRejectVersion, type Access as AppletAccess, type Features as AppletFeatures } from '@/lib/applets/rights'
import { mayApprove, mayReject, stageDecision, type Access, type Features } from '@/lib/automations/rights'
import { pauseText, waitingFor } from '@/lib/automations/states'
import { startedText, triggerSummary } from '@/lib/automations/words'
import { missingRights } from '@/lib/plugins/rules'

export type ApprovalKind = 'workflow' | 'plugin' | 'applet'

export interface KindInfo {
  key: ApprovalKind
  /** The kind of one row, under its name. */
  single: string
  /** The chip of the kind. */
  label: string
  /** What the kind holds, in the lines under the heading. */
  holds: string
  /** The feature that must be on for the group, else the kind is not asked for, and its words. */
  feature: 'automations' | 'plugins' | 'applets'
  featureName: string
  /** A member who writes the group's data decides the kind, not only a group admin. */
  writer?: boolean
}

/** The kinds in the order the chips and the lines list them. */
export const KINDS: readonly KindInfo[] = [
  { key: 'workflow', single: 'Workflow', label: 'Workflows', holds: 'workflows, runs that wait at a step', feature: 'automations', featureName: 'automatic workflow starts' },
  { key: 'plugin', single: 'Plugin', label: 'Plugin updates', holds: 'plugin updates', feature: 'plugins', featureName: 'plugins' },
  { key: 'applet', single: 'Applet version', label: 'Applet versions', holds: 'applet versions', feature: 'applets', featureName: 'applets', writer: true },
]

/**
 * Who may decide, one rule per kind, as the node checks it: a human group admin or realm groups
 * admin with WRITE for a workflow and a waiting step (lifecycle.rs, runs.rs), an admin of the
 * install's group for a plugin update (install_changes.rs), WRITE for an applet version (applets/
 * lifecycle.rs). A permission check of its own can replace any of these.
 */
export const DECIDES = {
  workflow: (automation: Automation, access: Access, features: Features) => mayApprove(automation, access, features) || mayReject(automation, access),
  step: (run: AutomationRun, stage: StageRun, access: Access, features: Features, nowMs: number) => {
    const open = stageDecision(run, stage, access, features, nowMs)
    return open.approve || open.reject
  },
  plugin: (groupAdmin: boolean) => groupAdmin,
  /** WRITE on the group's data rejects, also while applets are off; approving grants needs a group admin. */
  applet: (applet: Applet, access: AppletAccess, features: AppletFeatures) => ({ approve: mayApproveVersion(applet, access, features), reject: mayRejectVersion(applet, access) }),
}

/** Who asked: a person by id, or what started a run when no person did. */
export type Asker = { person: string } | { text: string } | null

interface RowBase {
  key: string
  kind: ApprovalKind
  name: string
  what: string
  by: Asker
  at: string | null
  decides: boolean
}

/** A run of a workflow with the node that holds it, where its page reads it. */
export type HeldRun = AutomationRun & { holder: string | null }

export type ApprovalRow =
  | (RowBase & { subject: 'workflow'; automation: Automation })
  | (RowBase & { subject: 'step'; run: HeldRun; stage: StageRun })
  | (RowBase & { subject: 'plugin'; install: InstallView })
  | (RowBase & { subject: 'applet'; applet: Applet })

export function workflowRow(automation: Automation, decides: boolean, now: Date): ApprovalRow | null {
  const waits = waitingFor(automation)
  if (!waits) return null
  const first = (automation.pending?.spec ?? automation.spec).triggers[0]
  const what = waits === 'first_approval'
    ? spaced(['New workflow', first && triggerSummary(first, now)])
    : spaced(['Changed workflow', pauseText(automation) ?? 'Approved version still runs'])
  const asker = automation.pending?.requested_by
  return { key: `workflow:${automation.automation_id}`, kind: 'workflow', subject: 'workflow', automation, name: automation.name, what, by: asker ? { person: asker } : null, at: automation.pending?.requested_at ?? null, decides }
}

/** One row per step that waits; `workflowName` is null when the workflow is not listed. */
export function stepRows(run: HeldRun, workflowName: string | null, decides: (stage: StageRun) => boolean, now: Date): ApprovalRow[] {
  if (run.state !== 'waiting_for_approval') return []
  const event = run.trigger_event
  const by: Asker = event?.kind === 'manual' && event.actor ? { person: event.actor } : { text: startedText(run, now) }
  const waiting = run.stages.filter((stage) => stage.state === 'waiting_for_approval')
  return waiting.map((stage) => ({
    key: `step:${run.firing_id}:${stage.name}`, kind: 'workflow', subject: 'step', run, stage,
    name: workflowName ?? 'A workflow',
    // The step tells two rows of one run apart; alone it stands on the page of the run.
    what: spaced(['Run', waiting.length > 1 && `Step ${stage.name}`]),
    by, at: stage.started_at ?? run.created_at, decides: decides(stage),
  }))
}

export function pluginRow(install: InstallView, decides: boolean): ApprovalRow {
  const count = missingRights(install.summary).length || 1
  const at = install.requested_at == null ? null : typeof install.requested_at === 'number' ? new Date(install.requested_at).toISOString() : install.requested_at
  return {
    key: `plugin:${install.id}`, kind: 'plugin', subject: 'plugin', install, name: install.summary.title || install.plugin,
    what: `Version ${install.version} asks for ${count} new ${count === 1 ? 'right' : 'rights'}. It runs nothing until a group admin approves it.`,
    by: install.requested_by ? { person: install.requested_by } : null, at, decides,
  }
}

/** The applet's waiting version, or null when nothing waits. */
export function appletRow(applet: Applet, decides: boolean): ApprovalRow | null {
  const pending = applet.pending
  if (!pending || applet.lifecycle === 'taken_down') return null
  return { key: `applet:${applet.applet_id}`, kind: 'applet', subject: 'applet', applet, name: applet.name, what: `${requestText(applet)}.`, by: { person: pending.requested_by }, at: pending.requested_at, decides }
}

/** Oldest request first; a request without a time goes last. */
export function byAge(rows: ApprovalRow[]): ApprovalRow[] {
  const ms = (row: ApprovalRow) => (row.at ? Date.parse(row.at) : Number.POSITIVE_INFINITY)
  return [...rows].sort((left, right) => ms(left) - ms(right) || left.name.localeCompare(right.name))
}

/** How a kind stands for this person: read, still reading, not read, off, or not for them. */
export type PartState = 'ready' | 'loading' | 'unknown' | 'off' | 'refused'

/** The row `?open=<kind>:<id>` names: 'gone' once its kind is read without it, 'hidden' when the
 *  kind is off or not for this person, null while its kind is still read or unknown. */
export function openedRow(key: string, rows: ApprovalRow[], parts: Record<ApprovalKind, { state: PartState }>): ApprovalRow | 'gone' | 'hidden' | null {
  const row = rows.find((entry) => entry.key === key)
  if (row) return row
  const kind: ApprovalKind = key.startsWith('plugin:') ? 'plugin' : key.startsWith('applet:') ? 'applet' : 'workflow'
  const state = parts[kind].state
  return state === 'ready' ? 'gone' : state === 'off' || state === 'refused' ? 'hidden' : null
}

/** The count of the tab: every row, once each part asked has answered; null while one is not known. */
export function approvalCount(parts: PartState[], rows: number): number | null {
  return parts.every((part) => part === 'ready' || part === 'off' || part === 'refused') ? rows : null
}

/** Who decides, said once per decider, and what this person may do; `writes` is WRITE on the group's data. */
export function whoLine(groupName: string, kinds: KindInfo[], decidesAny: boolean, writes = false): string {
  if (!kinds.length) return ''
  const holds = kinds.filter((kind) => !kind.writer).map((kind) => kind.holds)
  const list = holds.length > 1 ? `${holds.slice(0, -1).join(', ')} and ${holds[holds.length - 1]}` : holds[0]
  const writer = kinds.some((kind) => kind.writer)
  const lines = [
    list ? `A group admin of ${groupName} decides ${list}.` : '',
    writer ? `A member who writes the group's data decides applet versions, a group admin those that ask for grants.` : '',
    decidesAny ? '' : writer && writes ? 'You can reject applet versions and approve those without grants.' : 'You can read what waits.',
  ]
  return lines.filter(Boolean).join(' ')
}

export type ReviewEnd = 'approve' | 'reject' | 'withdraw' | 'stale' | 'meantime' | 'decided'

/** The one line after a review: approved, rejected, or it no longer waits. Null when the review says it. */
export function endLine(outcome: ReviewEnd, name: string): { tone: 'success' | 'warning'; text: string } | null {
  if (outcome === 'approve') return { tone: 'success', text: `Approved ${name}.` }
  if (outcome === 'reject') return { tone: 'success', text: `Rejected ${name}.` }
  if (outcome === 'withdraw') return { tone: 'success', text: `Withdrew the request for ${name}.` }
  if (outcome === 'meantime' || outcome === 'decided') return { tone: 'warning', text: `${name} was decided or withdrawn.` }
  return null
}

/**
 * Why a kind's feature is off, in words: a feature that is off only because a feature it needs is
 * off names that one, with the layer that turned it off. Null while the feature is not off.
 */
export function offText(kind: KindInfo, features: Record<string, FeatureState> | undefined, groupName: string): string | null {
  let key: string = kind.feature
  const first = features?.[key]
  if (!first || first.state !== 'off') return null
  let found: FeatureState = first
  for (let depth = 0; found.reason === 'dependency' && found.dependency && depth < 4; depth++) {
    const needed: FeatureState | undefined = features?.[found.dependency]
    if (!needed || needed.state !== 'off') break
    key = found.dependency
    found = needed
  }
  const info = key === kind.feature ? null : nodeFeature(key)
  const name = info ? `${info.label.toLowerCase()} ${featureVerb(info)}` : `${kind.featureName} are`
  const where = found.reason === 'group' ? `for ${groupName}` : found.reason === 'node' ? 'on this node' : 'in this realm'
  return `${name} turned off ${where}`
}
