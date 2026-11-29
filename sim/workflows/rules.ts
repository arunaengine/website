// The node's automation rules in plain functions: spec checks, start conditions in their time zone,
// widening and the approval diff, after domain/core/src/automation (rules.rs, dag.rs, scope.rs).

export interface Trigger { kind: string; [key: string]: unknown }
export interface Condition { kind: 'time_of_day' | 'weekdays' | 'file'; from?: string; to?: string; zone?: string; days?: string[]; pattern?: string; min_bytes?: number; max_bytes?: number }
export interface Stage { name: string; kind: string; needs?: string[]; when?: string; [key: string]: unknown }
export interface Limits { [key: string]: unknown; effective?: Record<string, number> }
export interface Scope { read: string[]; write: string[]; metadata: string[]; workflows: Array<{ workflow_id: string; version: number }>; audiences: string[]; secrets: string[]; allow_downgrade: boolean; allow_outside_input: boolean; limits: Limits }
export interface Spec { triggers: Trigger[]; conditions: { mode: string; items: Condition[] }; stages: Stage[]; scope: Scope }
export interface Check { kind: string; text: string; held: boolean; why: string }

export const DEFAULT_LIMITS = { max_active_firings: 4, max_concurrent_workflows: 4, per_hour: 30, per_day: 200, bytes_per_day: 10 * 1024 ** 3, max_chain_depth: 3 }
const LIMIT_KEYS = ['max_active_firings', 'max_concurrent_workflows', 'per_hour', 'per_day', 'bytes_per_day', 'cpu_cores', 'ram_bytes', 'walltime_ms', 'max_chain_depth'] as const
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const DAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const MAX_STAGES = 16
const NIL = '00000000000000000000000000'

/** A spec as the node stores and answers it: defaults filled, the read-only `effective` limits added. */
export function normalSpec(raw: Partial<Spec> | undefined): Spec {
  const scope: Partial<Scope> = raw?.scope ?? {}
  const limits = Object.fromEntries(LIMIT_KEYS.map((key) => [key, (scope.limits as Limits | undefined)?.[key] ?? null]))
  return {
    triggers: raw?.triggers ?? [],
    conditions: { mode: raw?.conditions?.mode ?? 'all', items: raw?.conditions?.items ?? [] },
    stages: (raw?.stages ?? []).map(stageDefaults),
    scope: {
      read: scope.read ?? [], write: scope.write ?? [], metadata: scope.metadata ?? [], workflows: scope.workflows ?? [], audiences: scope.audiences ?? [], secrets: scope.secrets ?? [],
      allow_downgrade: scope.allow_downgrade ?? false, allow_outside_input: scope.allow_outside_input ?? false,
      limits: { ...limits, effective: effective(limits) },
    },
  }
}

// The fields stage_wire.rs answers on every stage, with its defaults.
function stageDefaults(stage: Stage): Stage {
  const filled: Stage = { ...stage, when: stage.when ?? 'passed' }
  if (stage.kind === 'run') return { ...filled, values_json: stage.values_json ?? '{}', secrets: stage.secrets ?? {}, provenance_crate: stage.provenance_crate ?? false }
  if (stage.kind === 'copy') return { ...filled, allow_downgrade: stage.allow_downgrade ?? false }
  if (stage.kind === 'dataset') return { ...filled, description: stage.description ?? '', public: stage.public ?? false }
  return filled
}

export function effective(limits: Limits): Record<string, number> {
  return Object.fromEntries(Object.entries(DEFAULT_LIMITS).map(([key, fallback]) => [key, typeof limits[key] === 'number' ? (limits[key] as number) : fallback]))
}

function clock(text: unknown): number | null {
  const found = /^(\d{2}):(\d{2})$/.exec(String(text ?? ''))
  return found && Number(found[1]) < 24 && Number(found[2]) < 60 ? Number(found[1]) * 60 + Number(found[2]) : null
}

function validZone(zone: unknown): boolean {
  if (typeof zone !== 'string' || !zone.trim()) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone.trim() })
    return true
  } catch {
    return false
  }
}

/** The first reason the node refuses a spec, as validate_spec and validate_conditions word it. */
export function specProblem(spec: Spec): string | null {
  if (!spec.triggers.length || spec.triggers.length > MAX_STAGES) return `automations need 1..=${MAX_STAGES} triggers`
  for (const trigger of spec.triggers) {
    if (!['manual', 'data_uploaded', 'run_finished', 'applet_submission', 'schedule'].includes(trigger.kind)) return `unknown trigger kind \`${trigger.kind}\``
    if (trigger.kind === 'data_uploaded' && !trigger.bucket) return 'data_uploaded trigger needs a bucket'
    if (trigger.kind === 'data_uploaded' && /^\/|\.\./.test(String(trigger.prefix ?? ''))) return 'data_uploaded prefix must be relative without `..`'
    if (trigger.kind === 'schedule') {
      if (!['day', 'week', 'hours'].includes(String(trigger.every))) return `unknown schedule \`every\` value \`${trigger.every}\` (expected day, week or hours)`
      if (clock(trigger.at) === null) return 'schedule trigger `at` must be HH:MM (00:00..23:59)'
      if (!String(trigger.zone ?? '').trim()) return 'schedule trigger needs an IANA time zone in `zone`'
      if (!validZone(trigger.zone)) return `unknown time zone \`${trigger.zone}\``
      if (trigger.every === 'week' && !(trigger.days as string[] | undefined)?.length) return 'a weekly schedule needs at least one day'
      if (trigger.every === 'hours' && !(Number(trigger.hours) >= 1 && Number(trigger.hours) <= 24)) return 'an hourly schedule needs hours in 1..=24'
    }
  }
  if (!['all', 'any'].includes(spec.conditions.mode)) return `unknown condition mode \`${spec.conditions.mode}\` (expected all or any)`
  for (const condition of spec.conditions.items) {
    if (condition.kind === 'time_of_day') {
      if (!String(condition.zone ?? '').trim()) return 'time_of_day condition needs an IANA time zone in `zone`'
      if (!validZone(condition.zone)) return `unknown time zone \`${condition.zone}\``
      if (clock(condition.from) === null) return 'time_of_day `from` must be HH:MM (00:00..23:59)'
      if (clock(condition.to) === null) return 'time_of_day `to` must be HH:MM (00:00..23:59)'
      if (condition.from === condition.to) return 'time_of_day `from` and `to` must differ'
    } else if (condition.kind === 'weekdays') {
      if (!String(condition.zone ?? '').trim()) return 'weekdays condition needs an IANA time zone in `zone`'
      if (!validZone(condition.zone)) return `unknown time zone \`${condition.zone}\``
      if (!condition.days?.length) return 'weekdays condition needs at least one day'
      const unknown = condition.days.find((day) => !DAYS.includes(day))
      if (unknown) return `unknown weekday \`${unknown}\` (expected mon, tue, wed, thu, fri, sat or sun)`
    } else if (condition.kind === 'file') {
      if (condition.pattern === undefined && condition.min_bytes === undefined && condition.max_bytes === undefined) return 'file condition needs pattern, min_bytes or max_bytes'
      if (condition.pattern !== undefined && (!condition.pattern || condition.pattern.includes('/'))) return 'file condition pattern must be non-empty without `/`'
      if (condition.min_bytes !== undefined && condition.max_bytes !== undefined && condition.min_bytes > condition.max_bytes) return 'file condition min_bytes must not exceed max_bytes'
    } else return `unknown condition kind \`${(condition as { kind: string }).kind}\``
  }
  return stageProblem(spec)
}

/** The stages each stage waits for: its `needs`, or the stage before it (dag.rs effective_needs). */
export function needsOf(stages: Stage[]): string[][] {
  return stages.map((stage, index) => stage.needs ?? (index ? [stages[index - 1]!.name] : []))
}

function stageProblem(spec: Spec): string | null {
  const { stages, scope } = spec
  if (!stages.length || stages.length > MAX_STAGES) return `automations need 1..=${MAX_STAGES} stages`
  const names = new Set<string>()
  const needs = needsOf(stages)
  for (const [index, stage] of stages.entries()) {
    if (!/^[a-z0-9_-]{1,64}$/.test(stage.name)) return `stage name \`${stage.name}\` must match [a-z0-9_-]`
    if (names.has(stage.name)) return `duplicate stage name \`${stage.name}\``
    names.add(stage.name)
    for (const need of needs[index]!) {
      if (need === stage.name) return `stage \`${stage.name}\` cannot depend on itself`
      if (!stages.some((other) => other.name === need)) return `stage \`${stage.name}\` needs unknown stage \`${need}\``
    }
    if (stage.when !== undefined && !['passed', 'failed', 'always'].includes(stage.when)) return `unknown stage condition \`${stage.when}\``
    if (stage.kind === 'run') {
      if (!(Number(stage.version) >= 1)) return `stage \`${stage.name}\` needs a workflow version >= 1`
      if (!stage.output_bucket) return `stage \`${stage.name}\` needs output_bucket with prefix`
      if (!scope.workflows.some((entry) => entry.workflow_id === stage.workflow_id && entry.version === Number(stage.version))) return `stage \`${stage.name}\` workflow is outside scope.workflows`
    } else if (stage.kind === 'copy') {
      if (!needs[index]!.includes(String(stage.from_stage))) return `copy \`${stage.name}\` must list \`${stage.from_stage}\` in \`needs\``
      if (!stage.dest_bucket) return `copy \`${stage.name}\` needs a destination bucket`
    } else if (stage.kind === 'dataset') {
      if (!needs[index]!.includes(String(stage.from_stage))) return `dataset \`${stage.name}\` must list \`${stage.from_stage}\` in \`needs\``
      if (!stage.metadata_path || String(stage.metadata_path).includes('..')) return `dataset \`${stage.name}\` has an invalid metadata_path`
    } else if (stage.kind === 'notify') {
      if (!String(stage.message ?? '').trim()) return 'notify message must not be empty'
      if (!['group_admins', 'group_members'].includes(String(stage.audience))) return `unknown audience \`${stage.audience}\``
      if (!scope.audiences.includes(String(stage.audience))) return `notify \`${stage.name}\` audience is outside scope.audiences`
    } else if (stage.kind === 'approval') {
      if (!String(stage.message ?? '').trim()) return 'approval message must not be empty'
    } else return `unknown stage kind \`${stage.kind}\``
  }
  return stageOrder(stages) ? null : 'automation stages contain a cycle'
}

export function stageOrder(stages: Stage[]): number[] | null {
  const needs = needsOf(stages)
  const done = new Set<string>()
  const order: number[] = []
  while (order.length < stages.length) {
    const ready = stages.map((stage, index) => index).filter((index) => !done.has(stages[index]!.name) && needs[index]!.every((need) => done.has(need)))
    if (!ready.length) return null
    for (const index of ready) {
      done.add(stages[index]!.name)
      order.push(index)
    }
  }
  return order
}

/** Run stages that name the new workflow (nil) or the saved one take the saved version (commit_bundle.rs). */
export function pinSpec(spec: Spec, workflowId: string, version: number, pinExisting: boolean) {
  for (const stage of spec.stages) {
    if (stage.kind !== 'run') continue
    if (stage.workflow_id === NIL || (pinExisting && stage.workflow_id === workflowId) || (stage.workflow_id === workflowId && Number(stage.version) === 0)) {
      stage.workflow_id = workflowId
      stage.version = version
    }
  }
  const runs = spec.stages.filter((stage) => stage.kind === 'run').map((stage) => ({ workflow_id: String(stage.workflow_id), version: Number(stage.version) }))
  const others = spec.scope.workflows.filter((entry) => entry.workflow_id !== NIL && (!pinExisting || entry.workflow_id !== workflowId))
  spec.scope.workflows = [...others, ...runs].filter((entry, index, all) => all.findIndex((other) => other.workflow_id === entry.workflow_id && other.version === entry.version) === index)
}

export function bytesText(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GiB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${bytes} B`
}

export function daysText(days: string[]): string {
  const ordered = DAYS.map((day, index) => (days.includes(day) ? index : -1)).filter((index) => index >= 0)
  if (!ordered.length) return 'no day'
  if (ordered.length === 7) return 'Every day'
  if (ordered.length >= 3 && ordered[ordered.length - 1]! - ordered[0]! === ordered.length - 1) return `${DAY_LABELS[ordered[0]!]} to ${DAY_LABELS[ordered[ordered.length - 1]!]}`
  const labels = ordered.map((index) => DAY_LABELS[index]!)
  return labels.length === 1 ? labels[0]! : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
}

export function conditionText(condition: Condition): string {
  if (condition.kind === 'time_of_day') return `Between ${condition.from} and ${condition.to} ${condition.zone}${String(condition.from) > String(condition.to) ? ', over midnight' : ''}`
  if (condition.kind === 'weekdays') return `${daysText(condition.days ?? [])} (${condition.zone})`
  const sizes = [condition.min_bytes !== undefined ? `at least ${bytesText(condition.min_bytes)}` : '', condition.max_bytes !== undefined ? `at most ${bytesText(condition.max_bytes)}` : ''].filter(Boolean)
  if (condition.pattern) return sizes.length ? `File name matches ${condition.pattern} and file is ${sizes.join(' and ')}` : `File name matches ${condition.pattern}`
  return sizes.length ? `File is ${sizes.join(' and ')}` : 'Any file'
}

function wallClock(atMs: number, zone: string): { minutes: number; weekday: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(new Date(atMs)).map((part) => [part.type, part.value]))
  return { minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute), weekday: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday!) }
}

const pad = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

function glob(pattern: string, name: string): boolean {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
  return new RegExp(`^${source}$`).test(name)
}

/** Whether a start at `atMs` may go ahead, with every condition checked (rules.rs evaluate_conditions). */
export function evaluate(conditions: Spec['conditions'], atMs: number, file: { key: string; size: number | null } | null): { ok: boolean; reason: string | null; checked: Check[] } {
  if (!conditions.items.length) return conditions.mode === 'any' ? { ok: false, reason: 'None of the conditions applied to this start.', checked: [] } : { ok: true, reason: null, checked: [] }
  const applies: boolean[] = []
  const checked = conditions.items.map((condition): Check => {
    const text = conditionText(condition)
    applies.push(condition.kind !== 'file' || file !== null)
    if (condition.kind === 'time_of_day') {
      const zone = condition.zone!.trim()
      const now = wallClock(atMs, zone).minutes
      const from = clock(condition.from)!
      const to = clock(condition.to)!
      const inside = from <= to ? now >= from && now < to : now >= from || now < to
      return { kind: condition.kind, text, held: inside, why: inside ? `It was ${pad(now)} ${zone}.` : `It was ${pad(now)} ${zone}, outside ${condition.from} to ${condition.to} ${zone}.` }
    }
    if (condition.kind === 'weekdays') {
      const zone = condition.zone!.trim()
      const day = wallClock(atMs, zone).weekday
      const allowed = (condition.days ?? []).includes(DAYS[day]!)
      return { kind: condition.kind, text, held: allowed, why: allowed ? `It was ${DAY_LABELS[day]} in ${zone}.` : `It was ${DAY_LABELS[day]} in ${zone}, and it runs only ${daysText(condition.days ?? [])}.` }
    }
    if (!file) return { kind: 'file', text, held: true, why: 'This start has no file, so the condition does not apply.' }
    const name = file.key.split('/').pop() ?? file.key
    if (condition.pattern && !glob(condition.pattern, name)) return { kind: 'file', text, held: false, why: `The file ${name} does not match ${condition.pattern}.` }
    if ((condition.min_bytes !== undefined || condition.max_bytes !== undefined) && file.size === null) return { kind: 'file', text, held: false, why: `The size of file ${name} is unavailable.` }
    if (condition.min_bytes !== undefined && file.size! < condition.min_bytes) return { kind: 'file', text, held: false, why: `The file ${name} is ${bytesText(file.size!)}, less than ${bytesText(condition.min_bytes)}.` }
    if (condition.max_bytes !== undefined && file.size! > condition.max_bytes) return { kind: 'file', text, held: false, why: `The file ${name} is ${bytesText(file.size!)}, more than ${bytesText(condition.max_bytes)}.` }
    return { kind: 'file', text, held: true, why: file.size === null ? `The file ${name} matches.` : `The file ${name} is ${bytesText(file.size)}.` }
  })
  const evaluated = checked.filter((_, index) => applies[index])
  const ok = conditions.mode === 'any' ? evaluated.length > 0 && evaluated.some((item) => item.held) : checked.every((item) => item.held)
  const failed = checked.filter((item) => !item.held).map((item) => item.why)
  const reason = ok ? null : conditions.mode === 'all' ? failed[0]! : evaluated.length ? `None of the conditions held. ${failed.join(' ')}` : 'None of the conditions applied to this start.'
  return { ok, reason, checked }
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
const within = <T>(after: T[], before: T[]) => after.every((item) => before.some((other) => same(item, other)))

function canonical(condition: Condition): string {
  const days = condition.days ? DAYS.filter((day) => condition.days!.includes(day)) : undefined
  return JSON.stringify({ ...condition, ...(condition.zone ? { zone: condition.zone.trim() } : {}), ...(days ? { days } : {}) }, Object.keys(condition).sort())
}

export function conditionsWiden(before: Spec['conditions'], after: Spec['conditions']): boolean {
  const left = new Set(before.items.map(canonical))
  const right = new Set(after.items.map(canonical))
  if ((!left.size && before.mode === 'all') || (!right.size && after.mode === 'any')) return false
  if ((!left.size && before.mode === 'any') || (!right.size && after.mode === 'all')) return true
  if (before.mode === 'all' && after.mode === 'all') return ![...left].every((item) => right.has(item))
  if (before.mode === 'any' && after.mode === 'any') return ![...right].every((item) => left.has(item))
  if (before.mode === 'any') return ![...left].some((item) => right.has(item) && JSON.parse(item).kind !== 'file')
  return !(left.size === 1 && [...left].every((item) => right.has(item)) && right.size === 1)
}

/** Whether the edit needs a new approval: other stages, a new trigger, a wider scope or looser limits. */
export function isWidening(before: Spec, after: Spec): boolean {
  if (!same(before.stages, after.stages) || conditionsWiden(before.conditions, after.conditions) || !within(after.triggers, before.triggers)) return true
  const keys = ['read', 'write', 'metadata', 'workflows', 'audiences', 'secrets'] as const
  if (keys.some((key) => !within(after.scope[key] as unknown[], before.scope[key] as unknown[]))) return true
  if ((after.scope.allow_downgrade && !before.scope.allow_downgrade) || (after.scope.allow_outside_input && !before.scope.allow_outside_input)) return true
  const was = effective(before.scope.limits)
  const now = effective(after.scope.limits)
  if (Object.keys(DEFAULT_LIMITS).some((key) => now[key]! > was[key]!)) return true
  return (['cpu_cores', 'ram_bytes', 'walltime_ms'] as const).some((key) => before.scope.limits[key] != null && (after.scope.limits[key] == null || Number(after.scope.limits[key]) > Number(before.scope.limits[key])))
}
