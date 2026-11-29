// Whether a start would be skipped or refused if it went now, as the node checks it first
// (rules.rs evaluate_conditions, admit.rs): a line for the launch page, never a promise.
import type { AutomationConditions, AutomationLimits, AutomationRun } from '@/lib/api/automations'
import { holdsNow } from './plan'
import { runEnded } from './states'
import { conditionSummary } from './words'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/**
 * The line when a condition would skip the start now; '' when they hold, null when unknown. A start by
 * hand has no file, so a file condition does not apply to it; an event's file is not checked here.
 */
export function skipLine(conditions: AutomationConditions, at: Date, from: 'hand' | 'event'): string | null {
  const items = conditions.items
  if (from === 'event' && items.some((item) => item.kind === 'file')) return null
  const checks = items.filter((item) => item.kind !== 'file').map((item) => ({ item, found: holdsNow(item, at) }))
  if (checks.some((check) => check.found === null)) return null
  const failed = checks.filter((check) => !check.found!.held)
  const skipped = conditions.mode === 'all' ? failed.length > 0 : !checks.length || failed.length === checks.length
  if (!skipped) return ''
  if (!checks.length) return 'Right now it would be skipped. None of its conditions applies to a start by hand.'
  const first = failed[0]!
  const rule = conditionSummary(first.item, at)
  const only = first.item.kind === 'time_of_day' ? rule.charAt(0).toLowerCase() + rule.slice(1) : rule
  return `Right now it would be skipped. ${first.found!.why} It runs only ${only}.`
}

/**
 * The line when a limit would refuse the start now; '' when none does as far as `runs` show. `runs` are
 * the newest starts of the workflow; when more exist they give a lower bound, so only a refusal is said.
 */
export function refuseLine(limits: AutomationLimits, runs: readonly Pick<AutomationRun, 'state' | 'created_at'>[], at: Date): string {
  const effective = limits.effective
  const atOnce = limits.max_active_firings ?? effective?.max_active_firings ?? null
  const going = runs.filter((run) => !runEnded(run.state)).length
  if (atOnce !== null && going >= atOnce) {
    return `Right now a limit refuses it. ${atOnce === 1 ? 'Only one run at a time, and a run is still going.' : `At most ${atOnce} runs at a time, and ${going} are still going.`}`
  }
  const counted = runs.filter((run) => run.state !== 'skipped').map((run) => Date.parse(run.created_at))
  const inWindow = (span: number) => counted.filter((ms) => Math.floor(ms / span) === Math.floor(at.getTime() / span)).length
  const perHour = limits.per_hour ?? effective?.per_hour ?? null
  if (perHour !== null && inWindow(HOUR_MS) >= perHour) return `Right now a limit refuses it. At most ${perHour} ${perHour === 1 ? 'start' : 'starts'} per hour, and this hour has had them.`
  const perDay = limits.per_day ?? effective?.per_day ?? null
  if (perDay !== null && inWindow(DAY_MS) >= perDay) return `Right now a limit refuses it. At most ${perDay} ${perDay === 1 ? 'start' : 'starts'} per day, and today has had them.`
  return ''
}
