// What waits for approval in a group, of every kind, and who may decide each kind as the node
// checks it today. A further kind (applet versions) adds one entry to KINDS, one row shape and
// its rule in DECIDES; the list, its chips and the tab count follow from these.
import type { Automation, AutomationRun, StageRun } from '@/lib/api/automations'
import type { InstallView } from '@/lib/api/plugins'
import { mayApprove, mayReject, stageDecision, type Access, type Features } from '@/lib/automations/rights'
import { waitingFor } from '@/lib/automations/states'
import { startedText, triggerSummary } from '@/lib/automations/words'
import { missingRights } from '@/lib/plugins/rules'

export type ApprovalKind = 'workflow' | 'plugin'

export interface KindInfo {
  key: ApprovalKind
  /** The kind of one row, under its name. */
  single: string
  /** The chip of the kind. */
  label: string
  /** What the kind holds, in the lines under the heading. */
  holds: string
  /** The feature that must be on for the group, else the kind is not asked for, and its words. */
  feature: 'automations' | 'plugins'
  featureName: string
}

/** The kinds in the order the chips and the lines list them. */
export const KINDS: readonly KindInfo[] = [
  { key: 'workflow', single: 'Workflow', label: 'Workflows', holds: 'workflows, runs that wait at a step', feature: 'automations', featureName: 'automatic workflow starts' },
  { key: 'plugin', single: 'Plugin', label: 'Plugin updates', holds: 'plugin updates', feature: 'plugins', featureName: 'plugins' },
]

/**
 * Who may decide, one rule per kind, as the node checks it: a human group admin or realm groups
 * admin with WRITE for a workflow and a waiting step (lifecycle.rs, runs.rs), an admin of the
 * install's group for a plugin update (install_changes.rs). A permission check can replace these.
 */
export const DECIDES = {
  workflow: (automation: Automation, access: Access, features: Features) => mayApprove(automation, access, features) || mayReject(automation, access),
  step: (run: AutomationRun, stage: StageRun, access: Access, features: Features, nowMs: number) => {
    const open = stageDecision(run, stage, access, features, nowMs)
    return open.approve || open.reject
  },
  plugin: (groupAdmin: boolean) => groupAdmin,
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

export function workflowRow(automation: Automation, decides: boolean, now: Date): ApprovalRow | null {
  const waits = waitingFor(automation)
  if (!waits) return null
  const first = (automation.pending?.spec ?? automation.spec).triggers[0]
  const what = waits === 'first_approval'
    ? `First approval.${first ? ` ${triggerSummary(first, now)}.` : ''}`
    : 'A change to the approved workflow. The approved one keeps running meanwhile.'
  const asker = automation.pending?.requested_by
  return { key: `workflow:${automation.automation_id}`, kind: 'workflow', subject: 'workflow', automation, name: automation.name, what, by: asker ? { person: asker } : null, at: automation.pending?.requested_at ?? null, decides }
}

/** One row per step that waits; `workflowName` is null when the workflow is not listed. */
export function stepRows(run: HeldRun, workflowName: string | null, decides: (stage: StageRun) => boolean, now: Date): ApprovalRow[] {
  if (run.state !== 'waiting_for_approval') return []
  const event = run.trigger_event
  const by: Asker = event?.kind === 'manual' && event.actor ? { person: event.actor } : { text: startedText(run, now) }
  return run.stages.filter((stage) => stage.state === 'waiting_for_approval').map((stage) => ({
    key: `step:${run.firing_id}:${stage.name}`, kind: 'workflow', subject: 'step', run, stage,
    name: `${workflowName ?? 'A workflow'}, one run`,
    what: `A run waits at the step ${stage.name}. Approving lets the steps after it run.`,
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

/** Oldest request first; a request without a time goes last. */
export function byAge(rows: ApprovalRow[]): ApprovalRow[] {
  const ms = (row: ApprovalRow) => (row.at ? Date.parse(row.at) : Number.POSITIVE_INFINITY)
  return [...rows].sort((left, right) => ms(left) - ms(right) || left.name.localeCompare(right.name))
}

/** How a kind stands for this person: read, still reading, not read, off, or not for them. */
export type PartState = 'ready' | 'loading' | 'unknown' | 'off' | 'refused'

/** The count of the tab: every row, once each part asked has answered; null while one is not known. */
export function approvalCount(parts: PartState[], rows: number): number | null {
  return parts.every((part) => part === 'ready' || part === 'off' || part === 'refused') ? rows : null
}

/** Who decides, said once per decider, and what this person may do. */
export function whoLine(groupName: string, kinds: KindInfo[], decidesAny: boolean): string {
  if (!kinds.length) return ''
  const holds = kinds.map((kind) => kind.holds)
  const list = holds.length > 1 ? `${holds.slice(0, -1).join(', ')} and ${holds[holds.length - 1]}` : holds[0]
  return `A group admin of ${groupName} decides ${list}.${decidesAny ? '' : ' You can read what waits.'}`
}

export type ReviewEnd = 'approve' | 'reject' | 'stale' | 'meantime' | 'decided'

/** The one line after a review: approved, rejected, or it no longer waits. Null when the review says it. */
export function endLine(outcome: ReviewEnd, name: string): { tone: 'success' | 'warning'; text: string } | null {
  if (outcome === 'approve') return { tone: 'success', text: `Approved ${name}.` }
  if (outcome === 'reject') return { tone: 'success', text: `Rejected ${name}.` }
  if (outcome === 'meantime' || outcome === 'decided') return { tone: 'warning', text: `${name} no longer waits. It was decided or withdrawn in the meantime. The list shows what waits now.` }
  return null
}
