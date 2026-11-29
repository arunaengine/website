// Plain words for plugins: what starts them, their states, rights, secrets and services, and one
// sentence for each refusal the node gives, so no node wording or key reaches a person.
import { ApiError, apiErrorMessage } from '@/lib/api/client'
import type { InstallView } from '@/lib/api/plugins'
import type { StateTone } from '@/lib/stateBadge'
import { STATE_WORDS } from '@/lib/terms'
import { formatBytes } from '@/lib/utils'
import { belowGroup, type Change, type ChangeGroup } from './rules'

export interface StateWord {
  label: string
  tone: StateTone
}

const TRIGGERS: Record<string, string> = {
  manual: 'By hand',
  timer: 'On a timer',
  webhook: 'From a webhook',
  dataset_created: 'When a dataset is created',
  dataset_updated: 'When a dataset changes',
  data_uploaded: 'When data is uploaded',
  sync_completed: 'When a sync completes',
  sync_failed: 'When a sync fails',
  job_finished: 'When its job finishes',
}

export function triggerWord(kind: string): string {
  return TRIGGERS[kind] ?? 'Another event'
}

/** "When a dataset is created, by hand": the first word large, the rest small. */
export function triggerList(kinds: readonly string[]): string {
  if (!kinds.length) return 'Not stated'
  return kinds.map((kind, index) => (index ? triggerWord(kind).charAt(0).toLowerCase() + triggerWord(kind).slice(1) : triggerWord(kind))).join(', ')
}

/** The state chip of an install; a lost receiver is its own state. */
export type InstallKey = 'active' | 'paused' | 'waiting' | 'unavailable' | 'attention' | 'preparing' | 'removing' | 'unknown'

export function installKey(install: Pick<InstallView, 'status' | 'blocked_reason' | 'failed'>): InstallKey {
  if (install.status === 'active' || install.status === 'paused' || install.status === 'removing') return install.status
  if (install.status === 'blocked') return install.blocked_reason ? 'unavailable' : 'waiting'
  if (install.status === 'preparing') return install.failed ? 'attention' : 'preparing'
  return 'unknown'
}

export const INSTALL_STATES: Record<InstallKey, StateWord> = {
  active: { label: STATE_WORDS.active, tone: 'done' },
  paused: { label: 'Paused', tone: 'idle' },
  waiting: { label: 'Waiting for approval', tone: 'attention' },
  unavailable: { label: 'Its node is unavailable', tone: 'attention' },
  attention: { label: 'Needs attention', tone: 'attention' },
  preparing: { label: 'Preparing', tone: 'progress' },
  removing: { label: 'Removing', tone: 'progress' },
  unknown: { label: STATE_WORDS.unknown, tone: 'count' },
}

const RUNS: Record<string, StateWord> = {
  queued: { label: STATE_WORDS.queued, tone: 'idle' },
  running: { label: STATE_WORDS.running, tone: 'progress' },
  succeeded: { label: STATE_WORDS.completed, tone: 'done' },
  failed: { label: STATE_WORDS.failed, tone: 'failed' },
  'needs-attention': { label: 'Needs attention', tone: 'attention' },
  cancelled: { label: STATE_WORDS.cancelled, tone: 'idle' },
  error: { label: 'Retrying', tone: 'attention' },
  unknown: { label: STATE_WORDS.unknown, tone: 'count' },
}

/** A run's or a work's state; work in `unknown` may have had its effect. */
export function runState(state: string): StateWord {
  return RUNS[state] ?? RUNS.unknown!
}

export const RUN_CHIPS = ['needs-attention', 'failed', 'error', 'running', 'queued', 'succeeded', 'cancelled', 'unknown']

/** "Read" or "Write" and where: the whole group, its metadata, its data or a folder below. */
export function rightWord(permission: string): string {
  return permission === 'write' ? 'Write' : permission === 'read' ? 'Read' : 'Another right'
}

export function rightPlace(patterns: readonly string[], group: string, groupName: string): string {
  if (!patterns.length) return 'Not granted'
  return patterns.map((pattern) => {
    const part = belowGroup(pattern, group)
    if (part === '/**') return `All of ${groupName}`
    if (part === '/meta/**') return 'All metadata'
    if (part === '/data/**') return 'All data'
    return part
  }).join(', ')
}

const KINDS: Record<string, string> = {
  bearer: 'A bearer token',
  basic: 'A user name and password',
  header: 'A request header',
  hmac: 'A signing key',
}

export function secretKind(kind: string): string {
  return KINDS[kind] ?? 'A secret'
}

/** `zenodo_token` reads "Zenodo token"; the rest stays as the plugin writes it. */
export function slotName(slot: string): string {
  const words = slot.replace(/_/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** `group:catalog-key` reads "catalog-key"; a realm or node secret names where it lives. */
export function secretName(binding: string): string {
  const [scope, name] = binding.includes(':') ? binding.split(/:(.*)/) : ['group', binding]
  return scope === 'realm' ? `${name} (realm)` : scope === 'node' ? `${name} (node)` : name ?? binding
}

const METHODS: Record<string, string> = { GET: 'reads', POST: 'sends', PUT: 'replaces', PATCH: 'changes', DELETE: 'deletes', HEAD: 'checks' }

/** ['POST', 'PUT'] reads "Sends and replaces data (POST, PUT)"; `low` keeps the first word small. */
export function methodsWord(methods: readonly string[], low = false): string {
  if (!methods.length) return low ? 'calls it' : 'Calls it'
  const words = methods.map((method) => METHODS[method] ?? method.toLowerCase())
  const joined = words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0]!
  return `${low ? joined.charAt(0) : joined.charAt(0).toUpperCase()}${joined.slice(1)} data (${methods.join(', ')})`
}

export function taskLimits(task: { cpu: number; memory_bytes: number; time_secs: number; open_network: boolean }): string {
  return `${task.cpu} CPU, ${formatBytes(task.memory_bytes)}, at most ${Math.max(1, Math.round(task.time_secs / 60))} min, ${task.open_network ? 'open network' : 'no network'}`
}

const GAPS: Record<string, string> = {
  full: 'The queue was full',
  pruned: 'Removed from the journal',
  expired: 'Expired before delivery',
  waited: 'Waited too long',
  late: 'Arrived too late',
}

export function gapReason(reason: string): string {
  return GAPS[reason] ?? 'Not delivered'
}

const WORK: Record<string, string> = { copy: 'Copy', download: 'Download', upload: 'Upload', recipe: 'Container task' }

export function workKind(kind: string): string {
  return WORK[kind] ?? 'Work'
}

const GROUP_WORDS: Record<ChangeGroup['key'], string> = {
  starts: 'Starts',
  rights: 'Rights',
  services: 'Services it calls',
  secrets: 'Secrets',
  tasks: 'Container tasks on the node',
}

export function changeHeading(key: ChangeGroup['key']): string {
  return GROUP_WORDS[key]
}

/** One change as a person reads it. */
export function changeText(key: ChangeGroup['key'], change: Change, groupName: string): string {
  const { kind, subject, detail } = change
  if (key === 'starts') return kind === 'new' ? `New: ${triggerWord(subject)}` : `No longer: ${triggerWord(subject)}`
  if (key === 'rights') {
    const what = subject === 'write' ? `write in ${groupName}` : subject === 'read' ? `read in ${groupName}` : 'another right'
    return kind === 'new' ? `New: ${what}. It runs nothing until a group admin approves it.` : `No longer asks to ${what}`
  }
  if (key === 'services') {
    if (kind === 'new') return `New: ${subject}. ${methodsWord((detail ?? '').split(' ').filter(Boolean))}.`
    if (kind === 'moved') return `Calls ${subject} instead of ${detail}`
    if (kind === 'more') return `${subject}: now also ${methodsWord((detail ?? '').split(' '), true)}`
    if (kind === 'stored') return `${subject}: whole answers may now be stored in buckets`
    return `No longer calls ${subject}`
  }
  if (key === 'secrets') {
    if (kind === 'new') return `New: ${slotName(subject)}. ${secretKind(detail ?? '')}.`
    if (kind === 'reads') return `${slotName(subject)}: the plugin code now reads its value`
    return `No longer needed: ${slotName(subject)}`
  }
  if (kind === 'new') return `New: ${subject}`
  if (kind === 'changed') return `${subject}: new limits`
  return `No longer runs: ${subject}`
}

/** The field a refusal names: a setting, a form field, a secret slot or `read` and `write`. */
export function badField(error: unknown): string | null {
  const text = error instanceof ApiError ? error.message : ''
  const named = /^(?:settings|the manual form): `([^`]+)`/.exec(text) ?? /for `([^`]+)`$/.exec(text) ?? /of slot `([^`]+)`$/.exec(text)
  if (named) return named[1]!
  const grant = /is not a (read|write) resource of this group$/.exec(text) ?? /^(read|write) is required/.exec(text)
  return grant ? grant[1]! : null
}

/** A refused setting: needs a value, has the wrong type, or is not a field of this version. */
export function settingRefusal(error: unknown): { name: string; why: 'missing' | 'invalid' | 'unknown' } | null {
  const text = error instanceof ApiError && error.status === 400 ? error.message : ''
  const match = /^(?:settings|the manual form): `([^`]+)` (needs a value|has the wrong type or an invalid value|is not a field of this plugin)$/.exec(text)
  if (!match) return null
  const why = match[2]!.startsWith('needs') ? 'missing' : match[2]!.startsWith('has') ? 'invalid' : 'unknown'
  return { name: match[1]!, why }
}

/** Whether a change may have happened although no answer came: say "not confirmed", never retry. */
export function uncertain(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true
  return error.status === 502 || error.code === 'relay_failed' || error.status === 504
}

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** The node's refusal as one plain sentence; `labels` names settings and form fields. */
export function refusalText(error: unknown, labels: (name: string) => string = slotName): string {
  if (!(error instanceof ApiError)) return 'The node did not answer. Read again to see whether the change happened.'
  const text = error.message
  if (error.code === 'feature_disabled') return 'Plugins are turned off here, so this cannot be changed.'
  if (error.status === 429) {
    const seconds = Number(error.headers?.get('Retry-After')) || Math.ceil((error.retryAfter ?? 60_000) / 1000)
    return `Too many unfinished runs. Try again in ${seconds} seconds.`
  }
  const setting = settingRefusal(error)
  if (setting) {
    const label = labels(setting.name)
    return setting.why === 'missing' ? `Enter a value for ${label}.` : setting.why === 'invalid' ? `${label} has the wrong type or an invalid value.` : `${label} is not a setting of this version.`
  }
  const rules: Array<[RegExp, (match: RegExpExecArray) => string]> = [
    [/is not a (read|write) resource of this group$/, (m) => `${rightWord(m[1]!)}: enter a folder under /meta/ or /data/, such as /meta/**, or /** for the whole group.`],
    [/^(read|write) is required by this plugin version$/, (m) => `${rightWord(m[1]!)} is required and cannot be left out.`],
    [/^no (\w+) secret `([^`]+)` for `([^`]+)`$/, (m) => `There is no secret ${secretName(m[2]!)} that ${slotName(m[3]!)} can use. It needs ${secretKind(m[1]!).toLowerCase()}.`],
    [/^`(.*)` is not a secret of slot `([^`]+)`$/, (m) => (m[1] ? `The secret ${m[1]} cannot be used for ${slotName(m[2]!)}.` : `Choose a secret for ${slotName(m[2]!)}.`)],
    [/^the caller does not hold (.+) and cannot grant it$/, () => 'You do not hold this right yourself, so you cannot grant it.'],
    [/jobs\.run/, () => 'Plugins that run jobs on the cluster cannot be installed yet.'],
    [/^a task asks for more CPU, memory or time/, () => 'A container task asks for more CPU, memory or time than jobs of this group may have.'],
    [/^the install is (preparing|removing|blocked|paused|active)$/, (m) => `The plugin is ${m[1]} right now. The list shows where it stands.`],
    [/^an install with this id exists for another request$/, () => 'The check is out of date. Check again.'],
    [/^the install stopped at step/, () => 'The install stopped before it finished. Resume it from its menu.'],
    [/^no published version of this plugin matches$/, () => 'This version is not published.'],
    [/^no install with this id$/, () => 'This plugin is no longer installed here.'],
    [/^the install is blocked: (.*) \(node (.*)\)$/, () => 'The node that runs this plugin cannot run it right now.'],
    [/^the plugin has no manual trigger$/, () => 'This plugin cannot be started by hand.'],
    [/^The job did not finish, or its end was delivered$/i, () => 'No follow-up run waits for this job any more.'],
    [/^the run does not need attention/i, () => 'This run no longer needs attention.'],
  ]
  for (const [pattern, say] of rules) {
    const match = pattern.exec(text)
    if (match) return say(match)
  }
  if (error.status === 403) return 'Only an admin of this group may change its plugins.'
  if (error.status === 404) return 'This is not there any more. Read again to see where it stands.'
  if (error.status === 409) return 'It changed in the meantime. Read again to see where it stands.'
  const message = apiErrorMessage(error)
  return /[.!]$/.test(message) ? cap(message) : `${cap(message)}.`
}
