// Plain words for the triggers, conditions and steps of a workflow that starts by itself, and one
// line for each, as the Studio, the Workflows list and the run page show them.
import type {
  AutomationCondition,
  AutomationLimits,
  AutomationRun,
  AutomationStage,
  AutomationTrigger,
  CheckKind,
  ConditionCheck,
  StageWhen,
  TriggerKind,
  Weekday,
} from '@/lib/api/automations'
import { formatBytes, formatNumber, truncateMiddle } from '@/lib/utils'

/** Names of things a summary mentions; a missing name falls back to a short ID. */
export interface Names {
  workflow?: (id: string) => string | null | undefined
  applet?: (id: string) => string | null | undefined
  person?: (id: string) => string | null | undefined
}

export const TRIGGER_NAMES: Record<TriggerKind, string> = {
  manual: 'Manual',
  data_uploaded: 'File upload',
  applet_submission: 'Applet',
  run_finished: 'Run finished',
  schedule: 'Schedule',
}

/** The line under each trigger in the list a person chooses from. */
export const TRIGGER_LINES: Record<TriggerKind, string> = {
  manual: 'You start it with the Run button',
  data_uploaded: 'A new file lands in a folder',
  applet_submission: 'Someone submits an applet form',
  run_finished: 'Another workflow finishes a run',
  schedule: 'At set times, like every day at 06:00',
}

/** `starts` and `one_at_a_time` are limits (per_hour, per_day, max_active_firings) shown as conditions. */
export const CONDITION_NAMES: Record<CheckKind, string> = {
  time_of_day: 'Time of day',
  weekdays: 'Days of the week',
  starts: 'Number of starts',
  one_at_a_time: 'One run at a time',
  file: 'File',
}

export const CONDITION_LINES: Record<CheckKind, string> = {
  time_of_day: 'Only between two times, like 15:00 to 17:00',
  weekdays: 'Only on some days, like Monday to Friday',
  starts: 'At most so many starts per hour or day',
  one_at_a_time: 'No new start while a run is still going',
  file: 'Only files with a certain name or size',
}

export const STEP_NAMES: Record<AutomationStage['kind'], string> = {
  run: 'Run a workflow',
  approval: 'Wait for approval',
  copy: 'Copy files',
  dataset: 'Record a dataset',
  notify: 'Send a notice',
}

export const WHEN_WORDS: Record<StageWhen, string> = {
  passed: 'When the steps before it completed',
  failed: 'When a step before it failed',
  always: 'Always, once the steps before it ended',
}

export const AUDIENCE_WORDS = { group_admins: 'Group admins', group_members: 'Group members' } as const

export const DAYS: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
export const DAY_NAMES: Record<Weekday, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' }

const NBSP = ' '
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)
const plural = (count: number, one: string, many: string) => `${formatNumber(count)} ${count === 1 ? one : many}`
const shortId = (id: string) => truncateMiddle(id, 10, 6)
const workflowName = (id: string, names: Names) => names.workflow?.(id) || `Workflow ${shortId(id)}`
// Every sentence says "the applet" before it, so the fallback is the short ID alone.
const appletName = (id: string, names: Names) => names.applet?.(id) || shortId(id)

/** The short name of a time zone at a moment, such as CET or CEST; the zone itself when unknown. */
export function zoneName(zone: string, at: Date): string {
  try {
    const part = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'short' }).formatToParts(at).find((entry) => entry.type === 'timeZoneName')
    return part?.value ?? zone
  } catch {
    return zone
  }
}

/** A wall time with its zone, kept on one line: "06:00 CET". */
export function timeText(clock: string, zone: string, at: Date): string {
  return `${clock}${NBSP}${zoneName(zone, at)}`
}

function listText(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** "Every day", "Monday to Friday", "Saturday and Sunday" or a list of days. */
export function daysText(days: readonly string[]): string {
  const at = DAYS.map((day, index) => (days.includes(day) ? index : -1)).filter((index) => index >= 0)
  if (at.length === 7) return 'Every day'
  if (at.length >= 3 && at[at.length - 1]! - at[0]! === at.length - 1) return `${DAY_NAMES[DAYS[at[0]!]!]} to ${DAY_NAMES[DAYS[at[at.length - 1]!]!]}`
  return listText(at.map((index) => DAY_NAMES[DAYS[index]!]!))
}

const minutes = (clock: string) => {
  const found = /^(\d{1,2}):(\d{2})$/.exec(clock)
  return found ? Number(found[1]) * 60 + Number(found[2]) : null
}

/** One sentence for a trigger with its values. */
export function triggerSummary(trigger: AutomationTrigger, at: Date, names: Names = {}): string {
  switch (trigger.kind) {
    case 'manual':
      return `Someone starts it with the Run button${trigger.form_json ? ' and fills in a form' : ''}`
    case 'data_uploaded':
      return `A file is uploaded to ${trigger.bucket || 'a bucket not chosen yet'}/${trigger.prefix ?? ''}${trigger.pattern ? ` that matches ${trigger.pattern}` : ''}`
    case 'run_finished': {
      const result = trigger.status === 'succeeded' ? ' completes a run' : trigger.status === 'failed' ? ' fails a run' : ' finishes a run'
      return `The workflow ${workflowName(trigger.workflow_id, names)}${result}${trigger.applet_id ? ` started from the applet ${appletName(trigger.applet_id, names)}` : ''}`
    }
    case 'applet_submission':
      return trigger.applet_id ? `Someone submits the applet ${appletName(trigger.applet_id, names)}` : 'Someone submits an applet that starts this workflow'
    case 'schedule': {
      const clock = minutes(trigger.at) === null ? '00:00' : trigger.at
      const when = timeText(clock, trigger.zone, at)
      if (trigger.every === 'hours') return `Every ${trigger.hours === 1 ? 'hour' : `${formatNumber(trigger.hours ?? 1)} hours`}, from ${when}`
      if (trigger.every === 'week' && trigger.days?.length && trigger.days.length < 7) return `Every ${daysText(trigger.days)} at ${when}`
      return `Every day at ${when}`
    }
    default:
      return 'A trigger this page does not know'
  }
}

/** One sentence for a condition with its values. */
export function conditionSummary(condition: AutomationCondition, at: Date): string {
  switch (condition.kind) {
    case 'time_of_day': {
      const overnight = (minutes(condition.from) ?? 0) > (minutes(condition.to) ?? 0)
      return `Between ${condition.from} and ${timeText(condition.to, condition.zone, at)}${overnight ? ', over midnight' : ''}`
    }
    case 'weekdays':
      return condition.days.length ? daysText(condition.days) : 'On no day'
    case 'file': {
      const size: string[] = []
      if (condition.min_bytes) size.push(`at least ${formatBytes(condition.min_bytes)}`)
      if (condition.max_bytes) size.push(`at most ${formatBytes(condition.max_bytes)}`)
      if (condition.pattern) return `The file name matches ${condition.pattern}${size.length ? ` and the file is ${size.join(' and ')}` : ''}`
      return size.length ? `The file is ${size.join(' and ')}` : 'Any file'
    }
    default:
      return 'A condition this page does not know'
  }
}

/** A limit set on starts or on runs at once, shown as a condition in the Studio. */
export type LimitCondition = { kind: 'starts'; per: 'hour' | 'day'; max: number } | { kind: 'one_at_a_time'; max: number }

/** The limits a person set that show as conditions; an empty limit keeps the node's default. */
export function limitConditions(limits: AutomationLimits): LimitCondition[] {
  const items: LimitCondition[] = []
  if (limits.max_active_firings != null) items.push({ kind: 'one_at_a_time', max: limits.max_active_firings })
  if (limits.per_hour != null) items.push({ kind: 'starts', per: 'hour', max: limits.per_hour })
  if (limits.per_day != null) items.push({ kind: 'starts', per: 'day', max: limits.per_day })
  return items
}

/** The limits with the ones the conditions set; a condition left out clears its limit. */
export function withLimitConditions(limits: AutomationLimits, items: readonly LimitCondition[]): AutomationLimits {
  const { effective: _effective, ...rest } = limits
  const next: AutomationLimits = { ...rest, max_active_firings: null, per_hour: null, per_day: null }
  for (const item of items) {
    if (item.kind === 'one_at_a_time') next.max_active_firings = item.max
    else if (item.per === 'hour') next.per_hour = item.max
    else next.per_day = item.max
  }
  return next
}

export function limitConditionText(item: LimitCondition): string {
  if (item.kind === 'one_at_a_time') return item.max === 1 ? 'Only one run at a time' : `At most ${formatNumber(item.max)} runs at a time`
  return `At most ${plural(item.max, 'start', 'starts')} per ${item.per}`
}

/** Every condition of a spec as sentences: the items (joined with "or" for any), then the limits. */
export function conditionLines(spec: { conditions?: { mode: 'all' | 'any'; items: AutomationCondition[] }; scope?: { limits?: AutomationLimits } }, at: Date): string[] {
  const items = (spec.conditions?.items ?? []).map((item) => conditionSummary(item, at))
  const head = spec.conditions?.mode === 'any' && items.length > 1 ? [`${items[0]}, or ${items.slice(1).map(lower).join(', or ')}`] : items
  return [...head, ...limitConditions(spec.scope?.limits ?? {}).map(limitConditionText)]
}

/** One sentence for a step with its values. */
export function stepSummary(stage: AutomationStage, names: Names = {}): string {
  switch (stage.kind) {
    case 'run':
      return `${stage.workflow_id ? `Runs ${workflowName(stage.workflow_id, names)}, version ${stage.version}` : 'Runs no workflow yet'}${stage.output_bucket ? `, into ${stage.output_bucket}/${stage.output_prefix ?? ''}` : ', no bucket chosen'}`
    case 'approval': {
      const hours = stage.timeout_ms ? stage.timeout_ms / 3_600_000 : null
      return `A group admin decides${hours ? ` within ${plural(hours, 'hour', 'hours')}` : ''}`
    }
    case 'copy':
      return `Copies ${stage.file || 'the files'} of ${stage.from_stage || 'no step yet'} to ${stage.dest_bucket}/${stage.dest_template}`
    case 'dataset':
      return `Records a dataset from ${stage.from_stage || 'no step yet'}, named ${stage.name_template}`
    case 'notify':
      return `Tells ${AUDIENCE_WORDS[stage.audience]?.toLowerCase() ?? 'nobody'}: ${stage.message}`
    default:
      return 'A step this page does not know'
  }
}

/** What started a run, in one sentence; `trigger` is the schedule trigger of its workflow. */
export function startedText(run: Pick<AutomationRun, 'trigger_kind' | 'trigger_event'>, at: Date, names: Names = {}, trigger?: AutomationTrigger): string {
  const event = run.trigger_event
  switch (event?.kind ?? run.trigger_kind) {
    case 'manual': {
      const who = event?.kind === 'manual' && event.actor ? names.person?.(event.actor) || shortId(event.actor) : null
      return `${who ?? 'Someone'} started it with the Run button`
    }
    case 'data_uploaded':
      if (event?.kind !== 'data_uploaded') break
      return `The file ${event.bucket}/${event.key}${event.size_bytes != null ? ` (${formatBytes(event.size_bytes)})` : ', size not known,'} was uploaded`
    case 'applet_submission':
      if (event?.kind !== 'applet_submission') break
      return `${event.guest ? 'A guest submitted' : 'Someone submitted'} the applet ${appletName(event.applet_id, names)}`
    case 'run_finished':
      if (event?.kind !== 'run_finished') break
      return `A run of ${workflowName(event.workflow_id, names)} ${event.status === 'failed' ? 'failed' : 'completed'}`
    case 'schedule':
      return `The schedule: ${trigger?.kind === 'schedule' ? lower(triggerSummary(trigger, at, names)) : 'a time trigger'}`
  }
  return TRIGGER_NAMES[run.trigger_kind] ?? 'Not stated'
}

/** A skipped start ran no step; its reason stands once, under Conditions. */
export const SKIPPED_NOTE = 'This start was skipped. No step ran.'

/** The result of one checked condition: "Met." or "Not met." with what the node found. */
export function checkResult(check: Pick<ConditionCheck, 'held' | 'why'>): string {
  return `${check.held ? 'Met.' : 'Not met.'}${check.why ? ` ${check.why}` : ''}`
}

/** When a person may try again after a limit, from the node's Retry-After in seconds. */
export function retryText(seconds: number | null, now: Date, zone: string): string {
  if (seconds === null) return 'You can try again later.'
  if (seconds < 60) return `You can try again in ${plural(Math.max(1, seconds), 'second', 'seconds')}.`
  const at = new Date(now.getTime() + seconds * 1000)
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false }).format(at)
  return `You can try again at ${timeText(clock, zone, at)}.`
}
