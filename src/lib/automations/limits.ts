// The limits of a workflow that starts by itself (scope.limits): their groups and labels, the ready
// sets, one sentence per group and the checks of a value. Empty keeps the node's default, which
// the node states in the read-only `effective` set; CPU, memory and time have none.
import type { AutomationLimits, EffectiveLimits, LimitKey } from '@/lib/api/automations'
import { formatBytes, formatNumber } from '@/lib/utils'

const GIB = 1024 ** 3
const HOUR_MS = 3_600_000
const MINUTE_MS = 60_000
const DAY_MS = 24 * HOUR_MS

/** The node refuses a longer chain (scope.rs MAX_CHAIN_DEPTH). */
export const MAX_CHAIN_DEPTH = 5

/** Limits without a node default: empty means no limit. */
export const NO_DEFAULT: readonly LimitKey[] = ['cpu_cores', 'ram_bytes', 'walltime_ms']

export type LimitUnit = 'count' | 'bytes' | 'time'

export interface LimitField {
  key: LimitKey
  label: string
  unit: LimitUnit
  /** The word after a count, such as "starts". */
  noun?: string
  note?: string
}

export interface LimitGroup {
  key: 'often' | 'once' | 'use' | 'time'
  title: string
  help: string
  fields: LimitField[]
}

export const LIMIT_GROUPS: readonly LimitGroup[] = [
  {
    key: 'often', title: 'How often it may start', help: 'A start beyond these is kept as an event until someone starts it.',
    fields: [{ key: 'per_hour', label: 'Each hour', unit: 'count', noun: 'starts' }, { key: 'per_day', label: 'Each day', unit: 'count', noun: 'starts' }],
  },
  {
    key: 'once', title: 'How much runs at once', help: 'How many runs go on at the same time, and how many workflows inside one run.',
    fields: [
      { key: 'max_active_firings', label: 'Runs at once', unit: 'count', noun: 'runs' },
      { key: 'max_concurrent_workflows', label: 'Inside one run', unit: 'count', noun: 'workflows' },
      { key: 'max_chain_depth', label: 'In a row', unit: 'count', noun: 'workflows', note: 'A workflow whose end starts another counts one more. At most 5.' },
    ],
  },
  {
    key: 'use', title: 'How much it may use', help: 'Data counts what copy steps copy. A tool step that asks for more CPU or memory does not start.',
    fields: [
      { key: 'bytes_per_day', label: 'Data per day', unit: 'bytes' },
      { key: 'cpu_cores', label: 'CPU per tool step', unit: 'count', noun: 'cores' },
      { key: 'ram_bytes', label: 'Memory per tool step', unit: 'bytes' },
    ],
  },
  {
    key: 'time', title: 'How long it may run', help: 'A tool step that asks for longer does not start. A step that asks nothing gets this time.',
    fields: [{ key: 'walltime_ms', label: 'Time per tool step', unit: 'time' }],
  },
]

const KEYS: readonly LimitKey[] = LIMIT_GROUPS.flatMap((group) => group.fields.map((field) => field.key))

export const BLANK_LIMITS: Readonly<Record<LimitKey, null>> = Object.fromEntries(KEYS.map((key) => [key, null])) as Record<LimitKey, null>

export interface ReadySet {
  key: 'small' | 'standard' | 'large'
  name: string
  line: string
  limits: Readonly<Record<LimitKey, number | null>>
}

/** Standard is the node's defaults; Large widens what it may do, so it waits for approval. */
export const READY_SETS: readonly ReadySet[] = [
  {
    key: 'small', name: 'Small', line: 'A few runs a day, one at a time, with small data.',
    limits: { ...BLANK_LIMITS, per_hour: 5, per_day: 20, max_active_firings: 1, max_concurrent_workflows: 2, max_chain_depth: 2, bytes_per_day: GIB, cpu_cores: 4, ram_bytes: 16 * GIB, walltime_ms: 4 * HOUR_MS },
  },
  { key: 'standard', name: 'Standard', line: 'The node\'s defaults.', limits: { ...BLANK_LIMITS } },
  {
    key: 'large', name: 'Large', line: 'Many runs and big data. It widens what the workflow may do, so it waits for approval.',
    limits: { ...BLANK_LIMITS, per_hour: 60, per_day: 500, max_active_firings: 8, max_concurrent_workflows: 8, max_chain_depth: 5, bytes_per_day: 100 * GIB, cpu_cores: 32, ram_bytes: 128 * GIB, walltime_ms: 2 * DAY_MS },
  },
]

const valueOf = (limits: AutomationLimits, key: LimitKey) => limits[key] ?? null

/** The ready set these limits match, or null when each limit was set on its own. */
export function readySet(limits: AutomationLimits): ReadySet | null {
  return READY_SETS.find((set) => KEYS.every((key) => set.limits[key] === valueOf(limits, key))) ?? null
}

export function readySetName(limits: AutomationLimits): string {
  const set = readySet(limits)
  if (!set) return 'None, each limit set on its own'
  return set.key === 'standard' ? `${set.name}, the node's defaults` : set.name
}

const plural = (count: number, one: string, many: string) => `${formatNumber(count)} ${count === 1 ? one : many}`

/** A time in the largest unit that gives a whole number: "4 hours", "90 minutes". */
export function durationText(ms: number): string {
  const units: Array<[number, string, string]> = [[DAY_MS, 'day', 'days'], [HOUR_MS, 'hour', 'hours'], [MINUTE_MS, 'minute', 'minutes']]
  const [size, one, many] = units.find(([unit]) => ms % unit === 0) ?? units[units.length - 1]!
  const count = ms % size === 0 ? ms / size : Math.round((ms / size) * 100) / 100
  return plural(count, one, many)
}

/** A limit's value in its unit; null when it is empty. */
export function limitValue(field: LimitField, value: number | null | undefined): string | null {
  if (value == null) return null
  if (field.unit === 'bytes') return formatBytes(value)
  if (field.unit === 'time') return durationText(value)
  // The nouns are plain plurals: one value takes the singular, "1 run".
  return field.noun ? `${formatNumber(value)} ${value === 1 ? field.noun.slice(0, -1) : field.noun}` : formatNumber(value)
}

/** The help under a field: the node's default when the effective set states it. */
export function limitHelp(field: LimitField, effective: EffectiveLimits | null | undefined): string {
  if (NO_DEFAULT.includes(field.key)) return 'Empty means no limit.'
  const value = effective?.[field.key as keyof EffectiveLimits]
  // While the node names no value, the dialog's one line about empty fields says it.
  return value != null ? `Node default: ${limitValue(field, value)}.` : ''
}

/** Whether a value a person typed is one the node takes; the one sentence why not, else null. */
export function limitProblem(field: LimitField, value: number): string | null {
  if (!(value > 0)) return `${field.label} must be more than 0.`
  if (field.unit === 'count' && !Number.isInteger(value)) return `${field.label} must be a whole number of at least 1.`
  if (field.key === 'max_chain_depth' && value > MAX_CHAIN_DEPTH) return `${field.label} may be at most ${MAX_CHAIN_DEPTH} workflows.`
  return null
}

/** The limits shown as conditions in the Studio, so their group leaves them out. */
export type OwnLimits = Partial<Record<'per_hour' | 'per_day' | 'max_active_firings', boolean>>

/**
 * One sentence per group. A limit left empty reads from `effective`; while that is not known
 * (a workflow not saved yet), the sentence says that the node's defaults apply.
 */
export function limitSentences(limits: AutomationLimits, own: OwnLimits = {}, effective: EffectiveLimits | null = null): Record<LimitGroup['key'], string> {
  const read = (key: LimitKey): number | null => valueOf(limits, key) ?? (NO_DEFAULT.includes(key) ? null : effective?.[key as keyof EffectiveLimits] ?? null)
  const known = (key: LimitKey) => read(key) !== null

  const often: string[] = []
  const hourOwn = Boolean(own.per_hour)
  const dayOwn = Boolean(own.per_day)
  const gaps = (['per_hour', 'per_day'] as const).filter((key) => !own[key] && !known(key))
  if (gaps.length === 2) often.push('The node\'s defaults apply to the starts per hour and per day.')
  else if (gaps.length === 1) often.push(`The node's default applies to the starts per ${gaps[0] === 'per_hour' ? 'hour' : 'day'}.`)
  if (!gaps.length && !hourOwn && !dayOwn) often.push(`At most ${plural(read('per_hour')!, 'start', 'starts')} per hour and ${formatNumber(read('per_day')!)} per day.`)
  else if (!hourOwn && known('per_hour') && dayOwn) often.push(`At most ${plural(read('per_hour')!, 'start', 'starts')} per hour.`)
  else if (!dayOwn && known('per_day') && hourOwn) often.push(`At most ${plural(read('per_day')!, 'start', 'starts')} per day.`)
  if (hourOwn || dayOwn) often.push(hourOwn && dayOwn ? 'The starts per hour and per day are conditions.' : hourOwn ? 'The starts per hour are a condition.' : 'The starts per day are a condition.')

  const once: string[] = []
  const defaults: string[] = []
  if (own.max_active_firings) once.push('The runs at once are a condition.')
  else if (known('max_active_firings')) once.push(`Up to ${plural(read('max_active_firings')!, 'run', 'runs')} at once.`)
  else defaults.push('runs at once')
  if (known('max_concurrent_workflows')) once.push(`Each run has up to ${plural(read('max_concurrent_workflows')!, 'workflow', 'workflows')} at the same time.`)
  else defaults.push('workflows at the same time')
  if (known('max_chain_depth')) once.push(`At most ${plural(read('max_chain_depth')!, 'workflow', 'workflows')} in a row.`)
  else defaults.push('workflows in a row')
  if (defaults.length) once.push(`${defaults.length === 1 ? 'The node\'s default applies to the' : 'The node\'s defaults apply to the'} ${defaults.join(' and ')}.`)

  const cpu = read('cpu_cores')
  const ram = read('ram_bytes')
  const parts = [cpu !== null ? plural(cpu, 'CPU core', 'CPU cores') : null, ram !== null ? `${formatBytes(ram)} of memory` : null].filter((part): part is string => part !== null)
  const perStep = parts.length
    ? `Each tool step at most ${parts.join(' and ')}.${parts.length === 1 ? ` No limit on ${cpu === null ? 'CPU' : 'memory'}.` : ''}`
    : 'No limit on CPU and memory per tool step.'
  const data = known('bytes_per_day') ? `Copies up to ${formatBytes(read('bytes_per_day')!)} per day.` : 'The node\'s default applies to the data per day.'
  const time = read('walltime_ms')

  return {
    often: often.join(' '),
    once: once.join(' '),
    use: `${data} ${perStep}`,
    time: time === null ? 'No limit on the time of a tool step.' : `Each tool step at most ${durationText(time)}.`,
  }
}
