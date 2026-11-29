import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { ApiError, getFeaturePolicy, setFeaturePolicy, type FeaturePolicy } from '@/lib/api'

const sessionEpoch = ref(1)
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  getFeaturePolicy: vi.fn(),
  setFeaturePolicy: vi.fn(),
  getPortalFeatures: vi.fn(async () => ({ features: { compute: false } })),
  listGroupStatistics: vi.fn(async () => ({ groups: [{ group_id: 'G1', display_name: 'Plant genomics' }] })),
}))
vi.mock('@/composables/aruna/state', () => ({ sessionEpoch, refreshContext: () => ({ epoch: sessionEpoch.value, client: {} }) }))
vi.mock('@/composables/aruna/effectiveFeatures', () => ({ reloadFeatures: vi.fn() }))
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
})
