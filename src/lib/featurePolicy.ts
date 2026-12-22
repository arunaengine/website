// The realm feature policy as the node resolves it (aruna_core identity/features.rs), what a change
// does before it is saved, and the words for a state. Unknown stays unknown in every sentence.
import type { FeatureKey, FeaturePolicy, FeatureSetting, FeatureState } from '@/lib/api/effectiveFeatures'
import { FEATURES, featureVerb, nodeFeature, type FeatureInfo } from '@/lib/features'

/** One node's own off list, or null while it cannot read the realm settings or did not answer. */
export interface NodeView {
  id: string
  name: string
  off: FeatureKey[] | null
}

export interface GroupName {
  id: string
  name: string
}

export interface Resolved {
  on: boolean
  reason: 'node' | 'realm' | 'group' | 'default' | 'dependency'
  dependency?: FeatureKey
}

/** The realm setting of a key, or null for "not set". */
export function settingOf(policy: FeaturePolicy | null, key: string): FeatureSetting | null {
  return policy?.features[key] ?? null
}

function parentOf(key: FeatureKey): FeatureKey | undefined {
  const info = nodeFeature(key)
  return info?.needs ? FEATURES.find((other) => other.key === info.needs)?.node : undefined
}

function builtIn(key: FeatureKey): boolean {
  return !nodeFeature(key)?.offByDefault
}

/** `resolve` of features.rs. `legacyCompute` is the older portal default that holds `runs` when unset. */
export function resolveFeature(
  policy: FeaturePolicy | null,
  key: FeatureKey,
  groupId: string | null,
  nodeOff: FeatureKey[] = [],
  legacyCompute?: boolean,
): Resolved {
  const own = ownState(policy, key, groupId, nodeOff, legacyCompute)
  const parent = parentOf(key)
  if (parent && own.on && !resolveFeature(policy, parent, groupId, nodeOff, legacyCompute).on)
    return { on: false, reason: 'dependency', dependency: parent }
  return own
}

function ownState(policy: FeaturePolicy | null, key: FeatureKey, groupId: string | null, nodeOff: FeatureKey[], legacyCompute?: boolean): Resolved {
  if (nodeOff.includes(key)) return { on: false, reason: 'node' }
  const setting = settingOf(policy, key)
  if (setting?.mode === 'forced_off') return { on: false, reason: 'realm' }
  if (setting) {
    const exception = groupId ? setting.groups[groupId] : undefined
    return exception === undefined ? { on: setting.default, reason: 'realm' } : { on: exception, reason: 'group' }
  }
  if (key === 'runs' && typeof legacyCompute === 'boolean') return { on: legacyCompute, reason: 'realm' }
  return { on: builtIn(key), reason: 'default' }
}

/** Groups named in any exception of either policy: the only groups a change can treat differently. */
export function exceptionGroups(...policies: (FeaturePolicy | null)[]): string[] {
  const ids = new Set<string>()
  for (const policy of policies)
    for (const setting of Object.values(policy?.features ?? {})) if (setting.mode === 'scoped') Object.keys(setting.groups).forEach((id) => ids.add(id))
  return [...ids].sort()
}

function plural(count: number, one: string): string {
  return `${count} ${one}${count === 1 ? '' : 's'}`
}

function label(key: FeatureKey | undefined): string {
  return (key && nodeFeature(key)?.label) ?? String(key)
}

/** Whether the node keeps `key` off itself, or a feature it needs. */
function nodeTakes(off: FeatureKey[], key: FeatureKey): boolean {
  for (let current: FeatureKey | undefined = key; current; current = parentOf(current)) if (off.includes(current)) return true
  return false
}

export interface DifferingGroup {
  id: string
  on: boolean
  reason: Resolved['reason']
  dependency?: FeatureKey
}

/** Groups with an exception anywhere whose state of `key` differs from the realm's, with the reason. */
export function differingGroups(policy: FeaturePolicy | null, key: FeatureKey, legacyCompute?: boolean): DifferingGroup[] {
  const realm = resolveFeature(policy, key, null, [], legacyCompute)
  return exceptionGroups(policy)
    .map((id) => ({ id, ...resolveFeature(policy, key, id, [], legacyCompute) }))
    .filter((group) => group.on !== realm.on)
}

/** Up to three group names, "a, b and c", then "+N more"; a group held by a parent says so. */
function groupList(groups: DifferingGroup[], groupName: (id: string) => string): string {
  const names = groups.map((group) => groupName(group.id) + (group.reason === 'dependency' ? ` (needs ${label(group.dependency)})` : ''))
  if (names.length > 3) return `${names.slice(0, 3).join(', ')}, +${names.length - 3} more`
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '')
}

/** One line on where a feature is in effect across the realm, its groups with exceptions and the nodes. */
export function realmSentence(
  policy: FeaturePolicy | null,
  key: FeatureKey,
  nodes: NodeView[],
  legacyCompute?: boolean,
  groupName?: (id: string) => string,
): string {
  const setting = settingOf(policy, key)
  if (setting?.mode === 'forced_off') return 'Off for all groups'
  const realm = resolveFeature(policy, key, null, [], legacyCompute)
  const groups = differingGroups(policy, key, legacyCompute)
  const which = groupName ? groupList(groups, groupName) : plural(groups.length, 'group')
  const head = realm.on
    ? groups.length ? `On, off for ${which}` : 'On'
    : realm.reason === 'dependency'
      ? `Off, needs ${label(realm.dependency)}${groups.length ? `, on for ${which}` : ''}`
      : groups.length ? `Off, on for ${which}` : 'Off'
  const anyOn = realm.on || groups.length > 0
  const known = nodes.filter((node) => node.off)
  const taken = anyOn ? known.filter((node) => nodeTakes(node.off!, key)) : []
  const unknown = nodes.length - known.length
  // One node is named, of more only the number fits the line.
  const tail = (taken.length ? `, off on ${taken.length === 1 ? taken[0]!.name : `${taken.length} of ${nodes.length} nodes`}` : '') + (unknown && anyOn ? `, not known for ${plural(unknown, 'node')}` : '')
  return head === 'On' && !tail ? 'On everywhere' : head + tail
}

/** The line under a realm switch: only what the switch does not say itself. */
export function switchNote(
  policy: FeaturePolicy | null,
  key: FeatureKey,
  nodes: NodeView[],
  legacyCompute?: boolean,
  groupName?: (id: string) => string,
): string {
  const sentence = realmSentence(policy, key, nodes, legacyCompute, groupName)
  if (sentence === 'Off for all groups') return 'Off for all groups. Group settings do not apply.'
  if (sentence === 'On everywhere' || sentence === 'Off' || sentence === 'On') return ''
  if (sentence.startsWith('Off, needs ')) return sentence
  const rest = sentence.replace(/^(On|Off), /, '')
  return rest.charAt(0).toUpperCase() + rest.slice(1)
}

/** The switch position: the realm setting itself, or the built-in default while it is not set. */
export function switchOn(policy: FeaturePolicy | null, key: FeatureKey, legacyCompute?: boolean): boolean {
  const setting = settingOf(policy, key)
  if (!setting) return key === 'runs' && typeof legacyCompute === 'boolean' ? legacyCompute : builtIn(key)
  return setting.mode === 'scoped' && setting.default
}

export interface Move {
  /** A group id, or '' for groups without their own setting. */
  scope: string
  key: FeatureKey
  gain: boolean
  /** The feature it comes or goes with, when that is why. */
  via?: FeatureKey
}

export interface Consequences {
  changed: FeatureKey[]
  moves: Move[]
  /** Exceptions a forced off or the built-in default drop, per key. */
  dropped: { key: FeatureKey; count: number }[]
  offs: boolean
}

/** What saving `after` over `before` changes, for groups without a setting and each group with one. */
export function consequences(before: FeaturePolicy | null, after: FeaturePolicy | null, legacyCompute?: boolean): Consequences {
  const keys = FEATURES.map((info) => info.node)
  const same = (key: FeatureKey) => JSON.stringify(settingOf(before, key)) === JSON.stringify(settingOf(after, key))
  const changed = keys.filter((key) => !same(key))
  const moves: Move[] = []
  for (const scope of ['', ...exceptionGroups(before, after)]) {
    for (const key of keys) {
      const was = resolveFeature(before, key, scope || null, [], legacyCompute)
      const now = resolveFeature(after, key, scope || null, [], legacyCompute)
      if (was.on === now.on) continue
      const via = now.on ? (changed.includes(key) ? undefined : parentOf(key)) : now.reason === 'dependency' ? now.dependency : undefined
      moves.push({ scope, key, gain: now.on, via })
    }
  }
  const count = (setting: FeatureSetting | null) => (setting?.mode === 'scoped' ? Object.keys(setting.groups).length : 0)
  const dropped = changed
    .map((key) => ({ key, setting: settingOf(after, key), count: count(settingOf(before, key)) - count(settingOf(after, key)) }))
    .filter((entry) => entry.count > 0 && (!entry.setting || entry.setting.mode === 'forced_off'))
    .map(({ key, count }) => ({ key, count }))
  return { changed, moves, dropped, offs: moves.some((move) => !move.gain) }
}

/** What holds at one place in the end, and which level decided it. */
export function endWords(state: FeatureState | null): string {
  if (!state) return 'Not known. The node did not answer.'
  if (state.state === 'unknown') return 'Not known. The node cannot read the realm settings.'
  const word = state.state === 'on' ? 'On' : 'Off'
  switch (state.reason) {
    case 'node':
      return "Off. The node turns it off. A node's setting wins over the realm's."
    case 'group':
      return `${word}. The group setting wins over the realm's.`
    case 'dependency':
      return `Off. It needs ${label(state.dependency)}, which is off here.`
    case 'default':
      return `${word}, as the built-in default.`
    default:
      return `${word}, as the realm.`
  }
}

/** One group's view across nodes; a null cell is a node that did not answer. */
export function groupSentence(cells: (FeatureState | null)[], names?: readonly string[]): string {
  const on = cells.filter((cell) => cell?.state === 'on')
  const off = cells.filter((cell) => cell?.state === 'off') as FeatureState[]
  const unknown = cells.length - on.length - off.length
  const tail = unknown ? `, not known for ${plural(unknown, 'node')}` : ''
  if (!off.length) return on.length ? (unknown ? `On${tail}` : 'On everywhere') : 'Not known'
  // With the names of the nodes a single one is named.
  const one = off.length === 1 ? names?.[cells.indexOf(off[0]!)] : undefined
  if (on.length) return `On, off on ${one ?? `${off.length} of ${cells.length} nodes`}${tail}`
  const reasons = new Set(off.map((cell) => (cell.reason === 'dependency' ? `needs ${cell.dependency}` : cell.reason)))
  if (reasons.size > 1) return `Off${tail}`
  const reason = off[0]!.reason
  const words =
    reason === 'node' ? `Off on ${off.length === cells.length ? 'every node' : plural(off.length, 'node')}`
    : reason === 'group' ? 'Off for this group'
    : reason === 'realm' ? 'Off in the realm'
    : reason === 'default' ? 'Off until a realm admin turns it on'
    : `Off, needs ${label(off[0]!.dependency)}`
  return words + tail
}

/** Why a feature has its state on one node for a group, as a sentence for a person. */
export function reasonWords(info: FeatureInfo, state: FeatureState, nodeName: string, groupName: string | null): string {
  const verb = featureVerb(info)
  const them = verb === 'are' ? 'them' : 'it'
  const who = groupName ?? 'people without a group'
  switch (state.reason) {
    case 'node':
      return `${nodeName} turns ${info.label} off in its own configuration. The realm setting does not change that.`
    case 'dependency': {
      const parent = label(state.dependency)
      return `${info.label} ${verb === 'are' ? 'need' : 'needs'} ${parent}, which ${parent.endsWith('s') ? 'are' : 'is'} off here. ${verb === 'are' ? 'They come' : 'It comes'} back with ${parent}.`
    }
    case 'unreadable':
      return `${nodeName} cannot read the realm settings right now. Only what the node turns off itself is known.`
    case 'group':
      return `A realm admin set ${info.label} ${state.state} for ${who}. Other groups follow the realm setting.`
    case 'realm':
      return `The realm has ${info.label} ${state.state} for groups without a setting of their own.`
    default:
      return state.state === 'off'
        ? `${info.label} ${verb} off until a realm admin turns ${them} on.`
        : `${info.label} ${verb} on, as the built-in default, until a realm admin sets ${them}.`
  }
}

/** A realm setting in words: "On, 2 group exceptions", "Off for all groups", "Built-in default (off)". */
export function describeSetting(setting: FeatureSetting | null, key: FeatureKey): string {
  if (!setting) return `Built-in default (${builtIn(key) ? 'on' : 'off'})`
  if (setting.mode === 'forced_off') return 'Off for all groups'
  const count = Object.keys(setting.groups).length
  return (setting.default ? 'On' : 'Off') + (count ? `, ${plural(count, 'group exception')}` : '')
}
