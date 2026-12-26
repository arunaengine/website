import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { ApiError, getFeaturePolicy, setFeaturePolicy, type FeatureKey, type FeaturePolicy, type FeatureSetting } from '@/lib/api'
import { settingOf, switchOn } from '@/lib/featurePolicy'
import { nodeFeature } from '@/lib/features'

const sessionEpoch = ref(1)
let olderSwitches: Record<string, boolean> = { compute: false }
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  getFeaturePolicy: vi.fn(),
  setFeaturePolicy: vi.fn(),
  getPortalFeatures: vi.fn(async () => ({ features: olderSwitches })),
  listGroupStatistics: vi.fn(async () => ({ groups: [{ group_id: 'G1', display_name: 'Plant genomics' }] })),
}))
vi.mock('@/composables/aruna/state', () => ({ sessionEpoch, refreshContext: () => ({ epoch: sessionEpoch.value, client: {} }) }))
const effective = vi.hoisted(() => ({ invalidateFeatures: vi.fn(async () => {}), loadFeatures: vi.fn(async () => {}) }))
vi.mock('@/composables/aruna/effectiveFeatures', () => effective)
vi.mock('@/composables/useFeatureNodes', () => ({ policySaves: ref(0) }))
vi.mock('@/composables/useGroupSelection', () => ({ activeGroupId: ref('G1') }))

const { useFeaturePolicy } = await import('./useFeaturePolicy')
const { policySaves } = await import('@/composables/useFeatureNodes')

const EMPTY: FeaturePolicy = { features: {} }
const WATCHES_OFF: FeaturePolicy = { features: { watches: { mode: 'scoped', default: false, groups: {} } } }

async function loaded(stored: FeaturePolicy = EMPTY) {
  vi.mocked(getFeaturePolicy).mockResolvedValueOnce(stored)
  const policy = useFeaturePolicy()
  await policy.load()
  return policy
}

beforeEach(() => {
  olderSwitches = { compute: false }
  sessionEpoch.value++
  vi.mocked(getFeaturePolicy).mockReset()
  vi.mocked(setFeaturePolicy).mockReset()
})

describe('feature policy draft', () => {
  it('reads the older compute default and leaves a draft once it equals the stored policy', async () => {
    const policy = await loaded()
    expect(policy.legacyCompute.value).toBe(false)
    expect(policy.groupName('G1')).toBe('Plant genomics')
    policy.setFeature('applets', { mode: 'scoped', default: true, groups: {} })
    expect(policy.changed.value).toEqual(['applets'])
    policy.undo('applets')
    expect(policy.draft.value).toBeNull()
  })

  it('saves the whole map once and counts the save', async () => {
    const policy = await loaded()
    policy.setGroup('workflows', 'G1', 'off', true)
    const sent = { features: { workflows: { mode: 'scoped', default: true, groups: { G1: false } } } } as FeaturePolicy
    vi.mocked(getFeaturePolicy).mockResolvedValueOnce(EMPTY)
    vi.mocked(setFeaturePolicy).mockResolvedValueOnce(sent)
    const before = policySaves.value
    await policy.save()
    expect(setFeaturePolicy).toHaveBeenCalledTimes(1)
    expect(vi.mocked(setFeaturePolicy).mock.calls[0]![0]).toEqual(sent)
    expect([policy.draft.value, policy.stored.value, policySaves.value]).toEqual([null, sent, before + 1])
  })

  it('stops on a change someone else saved and keeps mine on top', async () => {
    const policy = await loaded()
    policy.setFeature('applets', { mode: 'scoped', default: true, groups: {} })
    vi.mocked(getFeaturePolicy).mockResolvedValueOnce(WATCHES_OFF)
    await policy.save()
    expect(setFeaturePolicy).not.toHaveBeenCalled()
    expect(policy.conflict.value).toMatchObject({ theirs: ['watches'], mine: ['applets'] })
    expect(policy.keepMine()).toBe(true)
    expect(policy.current.value?.features).toEqual({ ...WATCHES_OFF.features, applets: { mode: 'scoped', default: true, groups: {} } })
  })

  it('names the revision it read when the node keeps one, and none otherwise', async () => {
    const policy = await loaded({ features: {}, revision: 7 })
    policy.setFeature('applets', { mode: 'forced_off' })
    vi.mocked(getFeaturePolicy).mockResolvedValueOnce({ features: {}, revision: 7 })
    vi.mocked(setFeaturePolicy).mockResolvedValueOnce({ features: { applets: { mode: 'forced_off' } }, revision: 8 })
    await policy.save()
    expect(vi.mocked(setFeaturePolicy).mock.calls[0]![2]).toBe(7)

    policy.setFeature('applets', null)
    vi.mocked(getFeaturePolicy).mockResolvedValueOnce({ features: { applets: { mode: 'forced_off' } } })
    vi.mocked(setFeaturePolicy).mockResolvedValueOnce(EMPTY)
    await policy.save()
    expect(vi.mocked(setFeaturePolicy).mock.calls[1]![2]).toBeUndefined()
  })

  it('turns a refused race into the same conflict', async () => {
    const policy = await loaded()
    policy.setFeature('applets', { mode: 'forced_off' })
    vi.mocked(getFeaturePolicy).mockResolvedValueOnce(EMPTY).mockResolvedValueOnce(WATCHES_OFF)
    vi.mocked(setFeaturePolicy).mockRejectedValueOnce(new ApiError(409, 'Conflict'))
    await policy.save()
    expect(policy.conflict.value?.theirs).toEqual(['watches'])
    expect(policy.draft.value).not.toBeNull()
  })

  it('never sends an unconfirmed save again and reads the policy instead', async () => {
    const policy = await loaded()
    policy.setFeature('applets', { mode: 'scoped', default: true, groups: {} })
    vi.mocked(getFeaturePolicy).mockResolvedValueOnce(EMPTY)
    vi.mocked(setFeaturePolicy).mockRejectedValueOnce(new ApiError(502, 'Bad gateway'))
    await policy.save()
    expect(policy.outcome.value).toMatchObject({ title: 'Not confirmed.', uncertain: true })

    vi.mocked(getFeaturePolicy).mockResolvedValueOnce({ features: { applets: { mode: 'scoped', default: true, groups: {} } } })
    await policy.reread()
    expect(setFeaturePolicy).toHaveBeenCalledTimes(1)
    expect([policy.outcome.value?.title, policy.draft.value]).toEqual(['Your change is stored.', null])
    // Every group and node read before may answer differently now.
    expect(effective.invalidateFeatures).toHaveBeenCalled()
  })

  it('finds an unconfirmed change that the node stored in another order', async () => {
    const setting = (groups: Record<string, boolean>): FeaturePolicy => ({ features: { applets: { mode: 'scoped', default: true, groups } } })
    const policy = await loaded()
    policy.setFeature('applets', { mode: 'scoped', default: true, groups: { G1: false, G2: true } })
    vi.mocked(getFeaturePolicy).mockResolvedValueOnce(EMPTY)
    vi.mocked(setFeaturePolicy).mockRejectedValueOnce(new ApiError(502, 'Bad gateway'))
    await policy.save()
    vi.mocked(getFeaturePolicy).mockResolvedValueOnce(setting({ G2: true, G1: false }))
    await policy.reread()
    expect([policy.outcome.value?.title, policy.draft.value]).toEqual(['Your change is stored.', null])

    policy.setFeature('watches', { mode: 'forced_off' })
    vi.mocked(getFeaturePolicy).mockResolvedValueOnce(setting({ G1: false, G2: true }))
    vi.mocked(setFeaturePolicy).mockResolvedValueOnce(EMPTY)
    await policy.save()
    expect([policy.conflict.value, vi.mocked(setFeaturePolicy).mock.calls.length]).toEqual([null, 2])
  })

  it('keeps the changes when the node refuses, and drops an answer of an ended session', async () => {
    const policy = await loaded()
    policy.setFeature('applets', { mode: 'scoped', default: true, groups: {} })
    vi.mocked(getFeaturePolicy).mockResolvedValueOnce(EMPTY)
    vi.mocked(setFeaturePolicy).mockRejectedValueOnce(new ApiError(403, 'Forbidden'))
    await policy.save()
    expect(policy.outcome.value?.tone).toBe('error')
    expect(policy.changed.value).toEqual(['applets'])

    let answer!: (value: FeaturePolicy) => void
    vi.mocked(getFeaturePolicy).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const save = policy.save()
    sessionEpoch.value++
    answer(EMPTY)
    await save
    expect(setFeaturePolicy).toHaveBeenCalledTimes(1)
    expect(policy.draft.value).toBeNull()
  })
  it('drops every group setting of a key and keeps the realm setting', async () => {
    const policy = await loaded({ features: { workflows: { mode: 'scoped', default: true, groups: { G1: false, G2: true } } } })
    policy.clearGroupOverrides('workflows')
    expect(settingOf(policy.current.value, 'workflows')).toEqual({ mode: 'scoped', default: true, groups: {} })
    expect(policy.changed.value).toEqual(['workflows'])
    policy.discard()
    policy.clearGroupOverrides('vault')
    expect(policy.draft.value).toBeNull()
  })
})

// Seeded random edits through the controls: the switch, a group's choice, the dialog and Undo.
const KEYS: FeatureKey[] = ['runs', 'applets', 'assistant', 'vault', 'plugins']
const GROUPS = ['G1', 'G2', 'G3']
const SEQUENCES = 300

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function anySetting(next: () => number): FeatureSetting | null {
  const pick = next()
  if (pick < 0.3) return null
  if (pick < 0.45) return { mode: 'forced_off' }
  const groups: Record<string, boolean> = {}
  for (const group of GROUPS) if (next() < 0.4) groups[group] = next() < 0.5
  return { mode: 'scoped', default: next() < 0.5, groups }
}

/** Where the controls of a key stand: forced off, the realm switch, and each group's choice. */
function controls(policy: FeaturePolicy | null, key: FeatureKey): string {
  const setting = settingOf(policy, key)
  const older = typeof olderSwitches.compute === 'boolean' ? olderSwitches.compute : undefined
  const own = (group: string) => (setting?.mode === 'scoped' && group in setting.groups ? String(setting.groups[group]) : 'realm')
  return JSON.stringify([setting?.mode === 'forced_off', switchOn(policy, key, older), ...GROUPS.map(own)])
}

type Policy = Awaited<ReturnType<typeof loaded>>

/** One random edit; returns the edit that puts the controls back where they stood. */
function step(policy: Policy, next: () => number): () => void {
  const key = KEYS[Math.floor(next() * KEYS.length)]!
  const before = settingOf(policy.current.value, key)
  const kind = next()
  if (kind < 0.35) {
    const on = switchOn(policy.current.value, key, policy.legacyCompute.value)
    policy.setSwitch(key, !on)
    return () => policy.setSwitch(key, on)
  }
  if (kind < 0.7 && before?.mode !== 'forced_off') {
    const group = GROUPS[Math.floor(next() * GROUPS.length)]!
    const was = before?.mode === 'scoped' && group in before.groups ? (before.groups[group] ? 'on' : 'off') : 'realm'
    const choice = (['realm', 'on', 'off'] as const)[Math.floor(next() * 3)]!
    policy.setGroup(key, group, choice, !nodeFeature(key)?.offByDefault)
    return () => policy.setGroup(key, group, was, !nodeFeature(key)?.offByDefault)
  }
  if (kind < 0.85 && policy.changed.value.includes(key)) policy.undo(key)
  else policy.setFeature(key, anySetting(next))
  return () => policy.setFeature(key, before)
}

function expectCount(policy: Policy) {
  const differ = KEYS.filter((key) => controls(policy.stored.value, key) !== controls(policy.current.value, key))
  expect([...policy.changed.value].sort()).toEqual(differ.sort())
  expect(policy.draft.value === null).toBe(differ.length === 0)
}

async function start(next: () => number): Promise<Policy> {
  olderSwitches = next() < 0.5 ? {} : { compute: next() < 0.5 }
  const features: FeaturePolicy['features'] = {}
  for (const key of KEYS) {
    const setting = anySetting(next)
    if (setting) features[key] = setting
  }
  const policy = await loaded({ features })
  policy.discard()
  return policy
}

describe('a draft that equals the stored policy', () => {
  it(`is no draft after ${SEQUENCES} seeded random edits that go back the way they came`, async () => {
    let drafted = 0
    for (let seed = 1; seed <= SEQUENCES; seed++) {
      const next = random(seed)
      const policy = await start(next)
      const back: (() => void)[] = []
      for (let count = 1 + Math.floor(next() * 12); count > 0; count--) back.push(step(policy, next))
      if (policy.draft.value) drafted++
      while (back.length) {
        back.pop()!()
        expectCount(policy)
      }
      expect(policy.changed.value, `seed ${seed}`).toEqual([])
      expect(policy.draft.value, `seed ${seed}`).toBeNull()
    }
    expect(drafted).toBeGreaterThan(SEQUENCES / 2)
  })

  it(`counts exactly the features that differ after ${SEQUENCES} seeded random edits`, async () => {
    for (let seed = 1001; seed <= 1000 + SEQUENCES; seed++) {
      const next = random(seed)
      const policy = await start(next)
      for (let count = 1 + Math.floor(next() * 12); count > 0; count--) {
        step(policy, next)
        expectCount(policy)
      }
    }
  })

  it('keeps the older Runs switch taken over although it has the same effect', async () => {
    const policy = await loaded()
    policy.setFeature('runs', { mode: 'scoped', default: false, groups: {} }, true)
    expect(policy.changed.value).toEqual(['runs'])
    policy.setSwitch('applets', true)
    expect(policy.changed.value).toEqual(['runs', 'applets'])
  })
})
