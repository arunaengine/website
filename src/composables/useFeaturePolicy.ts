// The realm feature policy as a realm admin edits it: one draft shared by Admin, Features and a
// group's Features tab, saved once with PUT /system/realm/features. The policy is read again right
// before the save and a change by someone else stops it; a node that keeps a revision checks it too.
import { computed, ref, watch } from 'vue'
import { ApiError, getFeaturePolicy, getPortalFeatures, listGroupStatistics, setFeaturePolicy, type FeatureKey, type FeaturePolicy, type FeatureSetting } from '@/lib/api'
import { settingOf, switchOn } from '@/lib/featurePolicy'
import { FEATURES } from '@/lib/features'
import { errorMessage, stableJson } from '@/lib/utils'
import { invalidateFeatures, loadFeatures } from './aruna/effectiveFeatures'
import { refreshContext, sessionEpoch } from './aruna/state'
import { policySaves } from './useFeatureNodes'
import { activeGroupId } from './useGroupSelection'

export type PolicyRead = 'idle' | 'loading' | 'ready' | 'refused' | 'missing' | 'failed'

export interface PolicyOutcome {
  tone: 'success' | 'error' | 'warning' | 'info'
  title: string
  text?: string
  /** The answer did not come: offer to read the policy again, never to send it again. */
  uncertain?: boolean
}

export interface PolicyConflict {
  /** Keys someone else changed since the draft started. */
  theirs: FeatureKey[]
  mine: FeatureKey[]
  base: FeaturePolicy
  now: FeaturePolicy
}

interface Draft {
  features: FeaturePolicy['features']
  base: FeaturePolicy
}

const stored = ref<FeaturePolicy | null>(null)
const read = ref<PolicyRead>('idle')
const readError = ref<string | null>(null)
const older = ref<Record<string, boolean> | null>(null)
const groupNames = ref(new Map<string, string>())
const draft = ref<Draft | null>(null)
const saving = ref(false)
const outcome = ref<PolicyOutcome | null>(null)
const conflict = ref<PolicyConflict | null>(null)
let readCount = 0
let installed = false

// A node lists features and groups in any order, so the order is no change.
const same = (left: unknown, right: unknown) => stableJson(left ?? null) === stableJson(right ?? null)
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const keys = () => FEATURES.map((info) => info.node)
const changedKeys = (from: FeaturePolicy | null, to: FeaturePolicy | null) => keys().filter((key) => !same(settingOf(from, key), settingOf(to, key)))

function install() {
  if (installed) return
  installed = true
  watch(sessionEpoch, () => {
    readCount++
    stored.value = null
    read.value = 'idle'
    older.value = null
    groupNames.value = new Map()
    draft.value = null
    outcome.value = null
    conflict.value = null
    saving.value = false
  })
}

async function load() {
  const turn = ++readCount
  const { epoch, client } = refreshContext()
  const current = () => turn === readCount && epoch === sessionEpoch.value
  // The policy on screen stays while it is read again.
  if (read.value !== 'ready') read.value = 'loading'
  readError.value = null
  const [policy, portal, groups] = await Promise.allSettled([getFeaturePolicy(client), getPortalFeatures(client), listGroupStatistics(client)])
  if (!current()) return
  if (portal.status === 'fulfilled') older.value = portal.value.features ?? {}
  if (groups.status === 'fulfilled') groupNames.value = new Map(groups.value.groups.map((group) => [group.group_id, group.display_name]))
  if (policy.status === 'fulfilled') {
    stored.value = policy.value
    read.value = 'ready'
    return
  }
  const error = policy.reason
  read.value = error instanceof ApiError && error.status === 403 ? 'refused' : error instanceof ApiError && error.status === 404 ? 'missing' : 'failed'
  readError.value = errorMessage(error)
}

/** The start value of a key the realm does not set: an older Runs switch, or the built-in default. */
function startValue(key: FeatureKey): boolean {
  const older = olderCompute()
  return key === 'runs' && older !== undefined ? older : switchOn(null, key)
}

function olderCompute(): boolean | undefined {
  return typeof older.value?.compute === 'boolean' ? older.value.compute : undefined
}

/** What a setting does, so that two forms with the same effect compare equal. */
function effect(setting: FeatureSetting | null, key: FeatureKey): string {
  const value = setting ?? { mode: 'scoped' as const, default: startValue(key), groups: {} }
  if (value.mode === 'forced_off') return 'forced_off'
  return JSON.stringify([value.default, Object.entries(value.groups).sort(([left], [right]) => left.localeCompare(right))])
}

// A key edited back to the effect of its stored setting takes the stored form again, unless `exact`.
function edit(key: FeatureKey, change: (features: FeaturePolicy['features']) => void, exact = false) {
  const base = draft.value?.base ?? stored.value
  if (!base) return
  const features = clone(draft.value?.features ?? base.features)
  change(features)
  const saved = settingOf(stored.value, key)
  if (!exact && effect(settingOf({ features }, key), key) === effect(saved, key)) {
    if (saved) features[key] = clone(saved)
    else delete features[key]
  }
  draft.value = changedKeys(stored.value, { features }).length ? { features, base: draft.value?.base ?? clone(base) } : null
  outcome.value = null
}

/** Sets a key's realm setting; null returns it to its built-in default. `exact` keeps a same-effect form. */
function setFeature(key: FeatureKey, setting: FeatureSetting | null, exact = false) {
  edit(key, (features) => {
    if (setting) features[key] = clone(setting)
    else delete features[key]
  }, exact)
}

// The plain switch: on or off for the realm; group settings stay. Off again restores a stored "off for all groups".
function setSwitch(key: FeatureKey, on: boolean) {
  const setting = settingOf(draft.value ? { features: draft.value.features } : stored.value, key)
  const saved = settingOf(stored.value, key)
  const groups = setting?.mode === 'scoped' ? setting.groups : {}
  if (!on && saved?.mode === 'forced_off' && !Object.keys(groups).length) return setFeature(key, saved)
  setFeature(key, { mode: 'scoped', default: on, groups: { ...groups } })
}

/** Drops every group setting of a key, so all groups follow the realm setting. */
function clearGroupOverrides(key: FeatureKey) {
  const setting = settingOf(draft.value ? { features: draft.value.features } : stored.value, key)
  if (setting?.mode === 'scoped' && Object.keys(setting.groups).length) setFeature(key, { ...setting, groups: {} })
}

/** A group's own setting: `realm` follows the realm, a missing setting starts at the built-in value. */
function setGroup(key: FeatureKey, groupId: string, value: 'realm' | 'on' | 'off', builtIn: boolean) {
  edit(key, (features) => {
    const setting = features[key]
    if (setting?.mode === 'forced_off') return
    const next = setting ? clone(setting) : { mode: 'scoped' as const, default: key === 'runs' ? (olderCompute() ?? builtIn) : builtIn, groups: {} }
    if (value === 'realm') delete next.groups[groupId]
    else next.groups[groupId] = value === 'on'
    features[key] = next
  })
}

function undo(key: FeatureKey) {
  setFeature(key, settingOf(stored.value, key))
}

function discard() {
  draft.value = null
  outcome.value = null
  conflict.value = null
}

function afterSave(policy: FeaturePolicy) {
  stored.value = policy
  draft.value = null
  policySaves.value++
  // Every group and node read in this session may answer differently now.
  void invalidateFeatures()
  void loadFeatures(activeGroupId.value || null)
}

function uncertain(error: unknown): boolean {
  return !(error instanceof ApiError) || [500, 502, 504].includes(error.status)
}

/** Reads the policy again and stops on someone else's change; then sends the whole map once. */
async function save() {
  const pending = draft.value
  if (!pending || saving.value) return
  const { epoch, client } = refreshContext()
  saving.value = true
  outcome.value = null
  try {
    let now: FeaturePolicy
    try {
      now = await getFeaturePolicy(client)
    } catch (error) {
      if (epoch === sessionEpoch.value) outcome.value = { tone: 'error', title: 'Nothing was sent.', text: `The stored policy could not be read first: ${errorMessage(error)} Your changes are kept.` }
      return
    }
    if (epoch !== sessionEpoch.value) return
    if (!same(now.features, pending.base.features)) return startConflict(pending, now)
    try {
      const saved = await setFeaturePolicy({ features: pending.features }, client, now.revision)
      if (epoch === sessionEpoch.value) {
        afterSave(saved)
        outcome.value = { tone: 'success', title: 'The feature policy was saved.', text: 'Nodes answer with the new policy once they read the realm configuration.' }
      }
    } catch (error) {
      if (epoch !== sessionEpoch.value) return
      if (error instanceof ApiError && error.status === 409) {
        const latest = await getFeaturePolicy(client).catch(() => null)
        if (epoch !== sessionEpoch.value) return
        if (latest) return startConflict(pending, latest)
      }
      outcome.value = uncertain(error)
        ? { tone: 'warning', title: 'Not confirmed.', text: 'The node did not confirm the save, so the change may be stored. Nothing is sent again by itself.', uncertain: true }
        : { tone: 'error', title: 'The policy was not saved.', text: `${errorMessage(error)} Your changes are kept.` }
    }
  } finally {
    if (epoch === sessionEpoch.value) saving.value = false
  }
}

function startConflict(pending: Draft, now: FeaturePolicy) {
  stored.value = now
  conflict.value = { theirs: changedKeys(pending.base, now), mine: changedKeys(pending.base, { features: pending.features }), base: pending.base, now }
}

/** After an unconfirmed save: is the change stored? Never sends anything. */
async function reread() {
  const pending = draft.value
  const { epoch, client } = refreshContext()
  try {
    const now = await getFeaturePolicy(client)
    if (epoch !== sessionEpoch.value) return
    if (pending && same(now.features, pending.features)) {
      afterSave(now)
      outcome.value = { tone: 'success', title: 'Your change is stored.', text: 'Nothing else is needed.' }
      return
    }
    stored.value = now
    outcome.value = { tone: 'warning', title: 'Your change is not stored.', text: 'Your changes are kept. Save again when you are ready.' }
  } catch (error) {
    if (epoch === sessionEpoch.value) outcome.value = { tone: 'error', title: 'The policy could not be read.', text: `${errorMessage(error)} Your changes are kept.`, uncertain: true }
  }
}

/** Applies my changed keys to the policy stored now; returns whether anything is left to save. */
function keepMine(): boolean {
  const open = conflict.value
  const pending = draft.value
  conflict.value = null
  if (!open || !pending) return false
  const features = clone(open.now.features)
  for (const key of open.mine) {
    const setting = pending.features[key]
    if (setting) features[key] = clone(setting)
    else delete features[key]
  }
  draft.value = same(features, open.now.features) ? null : { features, base: clone(open.now) }
  if (!draft.value) outcome.value = { tone: 'info', title: 'The stored policy already has your change.', text: 'Nothing else to save.' }
  return Boolean(draft.value)
}

function discardMine() {
  discard()
  outcome.value = { tone: 'info', title: 'Your changes were discarded.', text: 'The page shows the stored policy.' }
}

export function useFeaturePolicy() {
  install()
  const current = computed<FeaturePolicy | null>(() => (draft.value ? { features: draft.value.features } : stored.value))
  const changed = computed(() => changedKeys(stored.value, current.value))
  // The older portal default `compute` holds `runs` while the realm does not set it.
  const legacyCompute = computed(() => (settingOf(stored.value, 'runs') || typeof older.value?.compute !== 'boolean' ? undefined : older.value.compute))
  function groupName(id: string) {
    return groupNames.value.get(id) ?? 'A group not listed here'
  }
  return {
    stored, read, readError, older, draft, current, changed, legacyCompute, saving, outcome, conflict,
    groupNames, groupName, load, setFeature, setSwitch, setGroup, clearGroupOverrides, undo, discard, save, reread, keepMine, discardMine,
  }
}
