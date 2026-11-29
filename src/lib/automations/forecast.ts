// Whether a start would be skipped or refused if it went now, as the node checks it first
// (rules.rs evaluate_conditions, admit.rs): a line for the launch page, never a promise.
import type { AutomationCondition, AutomationConditions, AutomationLimits, AutomationRun, TriggerEvent } from '@/lib/api/automations'
import { formatBytes } from '@/lib/utils'
import { holdsNow } from './plan'
import { runEnded } from './states'
import { conditionSummary } from './words'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

// A file name pattern as the node matches it: `*` is any run of characters, `?` one character.
const globOf = (pattern: string) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`)

/** A file condition against the file of an upload; null when the start has no file, so it does not apply. */
function fileHolds(condition: Extract<AutomationCondition, { kind: 'file' }>, event: TriggerEvent | null): { held: boolean; why: string } | null {
  if (event?.kind !== 'data_uploaded') return null
  const name = event.key.split('/').pop() ?? event.key
  if (condition.pattern && !globOf(condition.pattern).test(name)) return { held: false, why: `The file ${name} does not match ${condition.pattern}.` }
  const size = event.size_bytes
  if ((condition.min_bytes != null || condition.max_bytes != null) && size === null) return { held: false, why: `The size of file ${name} is not known.` }
  if (condition.min_bytes != null && size! < condition.min_bytes) return { held: false, why: `The file ${name} is ${formatBytes(size!)}, less than ${formatBytes(condition.min_bytes)}.` }
  if (condition.max_bytes != null && size! > condition.max_bytes) return { held: false, why: `The file ${name} is ${formatBytes(size!)}, more than ${formatBytes(condition.max_bytes)}.` }
  return { held: true, why: '' }
}

/**
 * The line when a condition would skip the start now; '' when they hold, null when unknown. `event` is the
 * kept event it starts from, or null by hand: a file condition applies only to the file of an upload.
 */
export function skipLine(conditions: AutomationConditions, at: Date, event: TriggerEvent | null): string | null {
  const checks = conditions.items
    .map((item) => ({ item, found: item.kind === 'file' ? fileHolds(item, event) : holdsNow(item, at), applies: item.kind !== 'file' || event?.kind === 'data_uploaded' }))
    .filter((check) => check.applies)
  if (checks.some((check) => check.found === null)) return null
  const failed = checks.filter((check) => !check.found!.held)
  const skipped = conditions.mode === 'all' ? failed.length > 0 : !checks.length || failed.length === checks.length
  if (!skipped) return ''
  if (!checks.length) return 'Right now it would be skipped. None of its conditions applies to this start.'
  const first = failed[0]!
  if (first.item.kind === 'file') return `Right now it would be skipped. ${first.found!.why}`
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
