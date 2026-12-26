import { effectScope, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'

const startKeptEvents = vi.fn()
vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async () => ({}) }))
vi.mock('@/lib/api/automations', async (original) => ({
  ...(await original<typeof import('@/lib/api/automations')>()),
  getAutomation: async () => ({ automation_id: 'A1' }),
  listAutomationRuns: async () => ({ items: [], next_cursor: null }),
  listKeptEvents: async () => [],
  startKeptEvents: (...args: unknown[]) => startKeptEvents(...args),
}))

const { useWorkflowEvents } = await import('./events')

afterEach(() => vi.resetAllMocks())

it('says how many of the chosen events the node did not start', async () => {
  const scope = effectScope()
  const events = scope.run(() => useWorkflowEvents(ref('A1'), ref('n3')))!
  startKeptEvents.mockResolvedValue([{ firing_id: 'F1', state: 'running' }])
  const some = await events.start(['E1', 'E2', 'E3'])
  expect(some.left).toBe(2)
  expect(some.text).toBe('1 run started. 2 events were not started: the node refused one or reached a limit. Events that are still kept can be started again.')
  const all = await events.start(['E1'])
  expect(all).toMatchObject({ left: 0, text: '1 run started.' })
  scope.stop()
})
