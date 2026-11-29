import { effectScope, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api/client'

const getAutomationRun = vi.fn()
const getAutomation = vi.fn()
const decideRunStage = vi.fn()
const cancelAutomationRun = vi.fn()

vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async () => ({}) }))
vi.mock('@/lib/poll', () => ({ follow: () => () => {}, onWake: () => () => {} }))
vi.mock('@/lib/api/automations', async (original) => ({
  ...(await original<typeof import('@/lib/api/automations')>()),
  getAutomationRun: (...args: unknown[]) => getAutomationRun(...args),
  getAutomation: (...args: unknown[]) => getAutomation(...args),
  decideRunStage: (...args: unknown[]) => decideRunStage(...args),
  cancelAutomationRun: (...args: unknown[]) => cancelAutomationRun(...args),
}))

const { useStartRun } = await import('./run')
const { UNCONFIRMED_TEXT } = await import('@/lib/automations/outcome')

const run = (id: string, state = 'waiting_for_approval') => ({ firing_id: id, automation_id: 'A1', group_id: 'g', revision: 1, state, stages: [], resolutions: [] })
const settle = async () => {
  for (let turn = 0; turn < 5; turn++) await nextTick()
  await new Promise((done) => setTimeout(done, 0))
}

function open(id = 'F1') {
  const scope = effectScope()
  const runId = ref(id)
  const start = scope.run(() => useStartRun(runId, ref('n3')))!
  return { scope, runId, start }
}

afterEach(() => vi.clearAllMocks())

describe('the run page of a start', () => {
  it('sends a decision once, says when its answer did not come and reads the run again', async () => {
    getAutomationRun.mockResolvedValue(run('F1'))
    getAutomation.mockResolvedValue({ automation_id: 'A1' })
    decideRunStage.mockRejectedValue(new TypeError('Failed to fetch'))
    const { scope, start } = open()
    await settle()
    const reads = getAutomationRun.mock.calls.length

    const result = await start.change({ kind: 'decide', stage: 'review', approve: true, note: 'Fine' })
    await settle()
    expect(result).toEqual({ ok: false, text: UNCONFIRMED_TEXT })
    expect(decideRunStage).toHaveBeenCalledTimes(1)
    expect(getAutomationRun.mock.calls.length).toBe(reads + 1)
    scope.stop()
  })

  it('says an expired decision in plain words', async () => {
    getAutomationRun.mockResolvedValue(run('F1'))
    getAutomation.mockResolvedValue({ automation_id: 'A1' })
    decideRunStage.mockRejectedValue(new ApiError(409, 'x', undefined, { error: 'approval stage expired' }))
    const { scope, start } = open()
    await settle()
    expect(await start.change({ kind: 'decide', stage: 'review', approve: false, note: '' })).toEqual({ ok: false, text: 'The time to decide this step has passed. Nothing changed.' })
    scope.stop()
  })

  it('drops the answer for a run that is no longer the one shown', async () => {
    let answer: (value: unknown) => void = () => {}
    getAutomationRun.mockImplementationOnce(() => new Promise((done) => (answer = done))).mockResolvedValue(run('F2'))
    getAutomation.mockResolvedValue({ automation_id: 'A1' })
    const { scope, runId, start } = open('F1')
    runId.value = 'F2'
    await settle()
    answer(run('F1', 'failed'))
    await settle()
    expect(start.run.value?.firing_id).toBe('F2')
    scope.stop()
  })

  it('keeps a run of another group as not found', async () => {
    getAutomationRun.mockRejectedValue(new ApiError(404, 'Not found'))
    const { scope, start } = open()
    await settle()
    expect(start.loadState.value).toBe('missing')
    scope.stop()
  })
})
