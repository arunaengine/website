import { effectScope, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api/client'

const getAutomation = vi.fn()
const getAutomationRun = vi.fn()
const listAutomationRuns = vi.fn()
const listKeptEvents = vi.fn()
const startAutomation = vi.fn()
const startKeptEvents = vi.fn()

vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async () => ({}) }))
vi.mock('@/lib/api/workflows', () => ({ getWorkflowSchema: async () => ({ properties: { sample: { title: 'Sample name' } } }) }))
vi.mock('@/lib/api/automations', async (original) => ({
  ...(await original<typeof import('@/lib/api/automations')>()),
  getAutomation: (...args: unknown[]) => getAutomation(...args),
  getAutomationRun: (...args: unknown[]) => getAutomationRun(...args),
  listAutomationRuns: (...args: unknown[]) => listAutomationRuns(...args),
  listKeptEvents: (...args: unknown[]) => listKeptEvents(...args),
  startAutomation: (...args: unknown[]) => startAutomation(...args),
  startKeptEvents: (...args: unknown[]) => startKeptEvents(...args),
}))

const { useWholeStart } = await import('./whole')

const spec = { triggers: [{ kind: 'manual' }], conditions: { mode: 'all', items: [] }, stages: [{ name: 'count', kind: 'run', workflow_id: 'W1', version: 1, values_json: '{"sample":"{{trigger.sample}}"}' }], scope: { limits: {} } }
const workflow = (id = 'A1') => ({ automation_id: id, group_id: 'g', name: 'Report', host_node: 'n3', lifecycle: 'active', spec, revision: 2 })
const run = (id: string, automation = 'A1', state = 'running') => ({ firing_id: id, automation_id: automation, state, trigger_kind: 'manual', trigger_event: { kind: 'manual', actor: 'u', values: { sample: 'S1' } } })
const settle = async () => {
  for (let turn = 0; turn < 5; turn++) await nextTick()
  await new Promise((done) => setTimeout(done, 0))
}

function open(options: { again?: string; event?: string } = {}) {
  const scope = effectScope()
  const automationId = ref('A1')
  const whole = scope.run(() => useWholeStart(automationId, ref('n3'), ref(options.again ?? ''), ref(options.event ?? '')))!
  return { scope, automationId, whole }
}

afterEach(() => vi.resetAllMocks())

describe('the launch page of a whole workflow', () => {
  it('reads the earlier start of this workflow and drops one of another workflow', async () => {
    getAutomation.mockResolvedValue(workflow())
    listAutomationRuns.mockResolvedValue({ items: [], next_cursor: null })
    getAutomationRun.mockResolvedValue(run('F1'))
    const mine = open({ again: 'F1' })
    await settle()
    expect(mine.whole.earlier.value?.firing_id).toBe('F1')
    expect(mine.whole.schemas.value.get('W1@1')).toMatchObject({ properties: { sample: { title: 'Sample name' } } })
    mine.scope.stop()

    getAutomationRun.mockResolvedValue(run('F9', 'A2'))
    const other = open({ again: 'F9' })
    await settle()
    expect(other.whole.earlier.value).toBeNull()
    expect(other.whole.earlierMissing.value).toBe(true)
    other.scope.stop()
  })

  it('sends a start once and opens a skipped start like a started one', async () => {
    getAutomation.mockResolvedValue(workflow())
    listAutomationRuns.mockResolvedValue({ items: [], next_cursor: null })
    const { scope, whole } = open()
    await settle()
    const skipped = { ...run('F2'), state: 'skipped' }
    startAutomation.mockResolvedValue({ outcome: 'skipped', run: skipped, message: 'It was Sunday.' })
    const first = whole.start({ sample: 'S1' })
    const second = whole.start({ sample: 'S1' })
    expect(await first).toEqual({ kind: 'opened', run: skipped })
    expect(await second).toEqual({ kind: 'refused', text: 'This workflow is not loaded.' })
    expect(startAutomation).toHaveBeenCalledTimes(1)
    expect(startAutomation.mock.calls[0]!.slice(0, 2)).toEqual(['A1', { sample: 'S1' }])
    scope.stop()
  })

  it('says the limit of runs at once with its time, and a lost answer as not confirmed', async () => {
    getAutomation.mockResolvedValue(workflow())
    listAutomationRuns.mockResolvedValue({ items: [], next_cursor: null })
    const { scope, whole } = open()
    await settle()
    startAutomation.mockRejectedValueOnce(new ApiError(429, 'x', undefined, { error: 'max_active_firings limit reached' }, 30, new Headers({ 'Retry-After': '30' })))
    expect(await whole.start({ sample: 'S1' })).toEqual({ kind: 'refused', text: 'Nothing started. Too many runs of this workflow go on at once. You can try again in 30 seconds.' })
    startAutomation.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await whole.start({ sample: 'S1' })).toEqual({ kind: 'unconfirmed' })
    expect(startAutomation).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('starts from the asked kept event', async () => {
    getAutomation.mockResolvedValue(workflow())
    listAutomationRuns.mockResolvedValue({ items: [], next_cursor: null })
    listKeptEvents.mockResolvedValue([{ event_id: 'E1' }])
    startKeptEvents.mockResolvedValue([run('F3')])
    const { scope, whole } = open({ event: 'E1' })
    await settle()
    expect(whole.kept.value).toEqual([{ event_id: 'E1' }])
    expect(await whole.start(null)).toEqual({ kind: 'opened', run: run('F3') })
    expect(startKeptEvents.mock.calls[0]!.slice(0, 2)).toEqual(['A1', ['E1']])
    scope.stop()
  })

  it('drops the answer for a workflow that is no longer the one shown', async () => {
    let answer: (value: unknown) => void = () => {}
    getAutomation.mockImplementationOnce(() => new Promise((done) => (answer = done))).mockResolvedValue(workflow('A2'))
    listAutomationRuns.mockResolvedValue({ items: [], next_cursor: null })
    const { scope, automationId, whole } = open()
    automationId.value = 'A2'
    await settle()
    answer(workflow('A1'))
    await settle()
    expect(whole.automation.value?.automation_id).toBe('A2')
    scope.stop()
  })
})
