// What the plugin screens decide from the node's answers alone: rights paths below the group, the
// order of versions, what changes between two summaries, and what an approval grants.
import type { Grants, InstallSummary, InstallView, PermissionLine, PluginView } from '@/lib/api/plugins'

/** The group's policy path, `/<realm>/g/<group>`; rights of a plugin lie below it. */
export function groupPath(realmId: string, groupId: string): string {
  return `/${realmId}/g/${groupId}`
}

/** A pattern as the part below the group: `/<realm>/g/<group>/meta/**` reads `/meta/**`. */
export function belowGroup(pattern: string, group: string): string {
  return pattern.startsWith(`${group}/`) ? pattern.slice(group.length) : pattern
}

/** The full pattern of the part a person typed below the group. */
export function fullPattern(group: string, typed: string): string {
  const part = typed.trim()
  return `${group}${part.startsWith('/') ? part : `/${part}`}`
}

/** Why the node would refuse a typed part (grants.rs `within`), or null when it fits. */
export function pathProblem(typed: string): string | null {
  const part = typed.trim().replace(/^\/?/, '/')
  if (part === '/**') return null
  const match = /^\/(meta|data)\/(.+)$/.exec(part)
  if (!match) return 'Enter a folder under /meta/ or /data/, such as /meta/**, or /** for the whole group.'
  const segments = match[2]!.split('/')
  const clean = segments.every((segment, index) => {
    if (segment === '**') return index === segments.length - 1
    return segment !== '' && segment !== '.' && segment !== '..' && !/[*?[\]{}\\]/.test(segment)
  })
  return clean ? null : 'Empty, "." and ".." parts and wildcards inside a folder name are not allowed.'
}

/** Numeric parts first, so 0.10.0 is newer than 0.9.0; other text compares as text. */
export function compareVersions(left: string, right: string): number {
  const a = left.split(/[.+-]/)
  const b = right.split(/[.+-]/)
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const x = a[index] ?? ''
    const y = b[index] ?? ''
    if (x === y) continue
    const nx = Number(x)
    const ny = Number(y)
    if (x !== '' && y !== '' && Number.isInteger(nx) && Number.isInteger(ny)) return nx - ny
    return x < y ? -1 : 1
  }
  return 0
}

/** The versions of each plugin by plugin name. The first is the one the node installs when none is
 *  named (install.rs `pick_version`): the latest publication, the larger digest on a tie. */
export function byPlugin(plugins: readonly PluginView[]): Map<string, PluginView[]> {
  const out = new Map<string, PluginView[]>()
  const digest = (a: PluginView, b: PluginView) => (a.digest === b.digest ? 0 : a.digest < b.digest ? 1 : -1)
  for (const plugin of [...plugins].sort((a, b) => a.name.localeCompare(b.name) || b.published_at_ms - a.published_at_ms || digest(a, b) || compareVersions(b.version, a.version))) {
    out.set(plugin.name, [...(out.get(plugin.name) ?? []), plugin])
  }
  return out
}

/** An update that asks for rights nobody granted waits for a group admin; a lost receiver is not that. */
export function waitsForApproval(install: Pick<InstallView, 'status' | 'blocked_reason'>): boolean {
  return install.status === 'blocked' && !install.blocked_reason
}

/** The rights the install's version requires that nobody granted yet. */
export function missingRights(summary: InstallSummary): string[] {
  return summary.permissions.filter((line) => line.required && !line.granted.length).map((line) => line.permission)
}

/** What Approve sends: the granted rights as they are; a missing one left out gets all of the group. */
export function approvalGrants(summary: InstallSummary): Grants {
  const grants: Grants = {}
  for (const line of summary.permissions) if (line.granted.length) grants[line.permission] = line.granted
  return grants
}

/** The narrowed rights of an install, for a form that changes them: the whole group is left out. */
export function narrowedGrants(summary: InstallSummary, group: string): Grants {
  const grants: Grants = {}
  for (const line of summary.permissions) {
    if (line.granted.length && !(line.granted.length === 1 && line.granted[0] === `${group}/**`)) grants[line.permission] = line.granted
  }
  return grants
}

export interface Change {
  kind: 'new' | 'gone' | 'moved' | 'more' | 'stored' | 'reads' | 'changed'
  /** The trigger kind, right, address, slot or task the change is about. */
  subject: string
  /** The old address of a move, added methods or a slot's kind. */
  detail?: string
}

export interface ChangeGroup {
  key: 'starts' | 'rights' | 'services' | 'secrets' | 'tasks'
  items: Change[]
}

/** The differences between what two versions may do, grouped as the summary is; never assumed. */
export function summaryChanges(before: InstallSummary, after: InstallSummary): ChangeGroup[] {
  const groups: ChangeGroup[] = []
  const add = (key: ChangeGroup['key'], items: Change[]) => void (items.length && groups.push({ key, items }))
  add('starts', [
    ...after.triggers.filter((kind) => !before.triggers.includes(kind)).map((kind): Change => ({ kind: 'new', subject: kind })),
    ...before.triggers.filter((kind) => !after.triggers.includes(kind)).map((kind): Change => ({ kind: 'gone', subject: kind })),
  ])
  const had = new Set(before.permissions.map((line) => line.permission))
  const has = new Set(after.permissions.map((line) => line.permission))
  add('rights', [
    ...after.permissions.filter((line) => !had.has(line.permission)).map((line): Change => ({ kind: 'new', subject: line.permission })),
    ...before.permissions.filter((line) => !has.has(line.permission)).map((line): Change => ({ kind: 'gone', subject: line.permission })),
  ])
  const services: Change[] = []
  for (const line of after.connections) {
    const old = before.connections.find((entry) => entry.name === line.name)
    if (!old) services.push({ kind: 'new', subject: line.url, detail: line.methods.join(' ') })
    else {
      if (old.url !== line.url) services.push({ kind: 'moved', subject: line.url, detail: old.url })
      const more = line.methods.filter((method) => !old.methods.includes(method))
      if (more.length) services.push({ kind: 'more', subject: line.url, detail: more.join(' ') })
      if (line.stored && !old.stored) services.push({ kind: 'stored', subject: line.url })
    }
  }
  for (const line of before.connections) if (!after.connections.some((entry) => entry.name === line.name)) services.push({ kind: 'gone', subject: line.url })
  add('services', services)
  add('secrets', [
    ...after.secrets.filter((line) => !before.secrets.some((old) => old.slot === line.slot)).map((line): Change => ({ kind: 'new', subject: line.slot, detail: line.kind })),
    ...after.secrets.filter((line) => line.value && before.secrets.some((old) => old.slot === line.slot && !old.value)).map((line): Change => ({ kind: 'reads', subject: line.slot })),
    ...before.secrets.filter((line) => !after.secrets.some((entry) => entry.slot === line.slot)).map((line): Change => ({ kind: 'gone', subject: line.slot })),
  ])
  const tasks: Change[] = []
  for (const task of after.tasks) {
    const old = before.tasks.find((entry) => entry.name === task.name)
    if (!old) tasks.push({ kind: 'new', subject: task.name })
    else if (JSON.stringify(old) !== JSON.stringify(task)) tasks.push({ kind: 'changed', subject: task.name })
  }
  for (const task of before.tasks) if (!after.tasks.some((entry) => entry.name === task.name)) tasks.push({ kind: 'gone', subject: task.name })
  add('tasks', tasks)
  return groups
}

/** A setting's text as the value the node expects: a number or true/false unless kept as text. */
export function settingValue(text: string, asText: boolean): unknown {
  const value = text.trim()
  if (asText) return value
  if (/^-?\d+$/.test(value)) return Number(value)
  if (value === 'true' || value === 'false') return value === 'true'
  return value
}

/** The parts a form starts with: the granted folder, else `missing`, the whole group by default. */
export function startParts(lines: readonly PermissionLine[], group: string, missing = '/**'): Record<string, string> {
  return Object.fromEntries(lines.map((line) => [line.permission, line.granted.length ? line.granted.map((pattern) => belowGroup(pattern, group)).join(', ') : missing]))
}

/** The grants to send: the whole group is left out, as the node then grants all of it. */
export function partsGrants(parts: Record<string, string>, group: string): Grants {
  const grants: Grants = {}
  for (const [permission, text] of Object.entries(parts)) {
    const patterns = text.split(',').map((part) => part.trim()).filter(Boolean).map((part) => fullPattern(group, part))
    if (!(patterns.length === 1 && patterns[0] === `${group}/**`)) grants[permission] = patterns
  }
  return grants
}

/** The first typed part the node would refuse, with its reason; `mayOmit` lets an empty one pass. */
export function partsProblem(parts: Record<string, string>, mayOmit = false): { permission: string; text: string } | null {
  for (const [permission, text] of Object.entries(parts)) {
    if (mayOmit && !text.trim()) continue
    const pieces = text.split(',').map((part) => part.trim())
    const wrong = pieces.map((part) => pathProblem(part)).find(Boolean)
    if (wrong || !pieces.some(Boolean)) return { permission, text: `${permission === 'write' ? 'Write' : 'Read'}: ${wrong ?? 'Enter a folder, or /** for the whole group.'}` }
  }
  return null
}
