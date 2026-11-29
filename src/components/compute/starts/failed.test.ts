import { effectScope, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

const listWorkflowTasks = vi.fn()
const getTaskLogs = vi.fn()
const nodeClientReady = vi.fn(async (node: string | null) => ({ node }))

vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: (node: string | null) => nodeClientReady(node) }))
vi.mock('@/lib/api/workflows', async (original) => ({
  ...(await original<typeof import('@/lib/api/workflows')>()),
  listWorkflowTasks: (...args: unknown[]) => listWorkflowTasks(...args),
  getTaskLogs: (...args: unknown[]) => getTaskLogs(...args),
}))

const { useFailedTask } = await import('./failed')

const settle = async () => {
  for (let turn = 0; turn < 5; turn++) await nextTick()
  await new Promise((done) => setTimeout(done, 0))
}
const task = (id: string) => ({ task_id: id, step: 'fastqc', state: 'failed', exit_code: 2 })

function open(runId = 'R1') {
  const scope = effectScope()
  const asked = ref<string | null>(runId)
  const failed = scope.run(() => useFailedTask(() => (asked.value ? { runId: asked.value, nodeId: 'n3' } : null)))!
  return { scope, asked, failed }
}

afterEach(() => vi.clearAllMocks())

describe('the failed task of a failed run', () => {
  it('reads the last lines of stderr from the node that holds the run and marks the failing ones', async () => {
    listWorkflowTasks.mockResolvedValue({ items: [task('2')], total: 3 })
    const lines = Array.from({ length: 30 }, (_, index) => `INFO line ${index}`)
    getTaskLogs.mockResolvedValue({ stream: 'stderr', offset: 0, text: `${lines.join('\n')}\nERROR could not open genome file\n`, next_offset: 400, complete: true })
    const { scope, failed } = open()
    await settle()

    expect(nodeClientReady).toHaveBeenCalledWith('n3')
    expect(listWorkflowTasks).toHaveBeenCalledWith('R1', { state: 'failed', limit: 1 }, { node: 'n3' })
    expect(failed.state.value).toBe('ready')
    expect(failed.found.value?.others).toBe(2)
    expect(failed.found.value?.lines).toHaveLength(20)
    expect(failed.found.value?.lines.at(-1)).toEqual({ text: 'ERROR could not open genome file', failure: true })
    expect(failed.found.value?.lines[0]).toEqual({ text: 'INFO line 11', failure: false })
    scope.stop()
  })

  it('says when the output could not be read, never that the task wrote nothing', async () => {
    listWorkflowTasks.mockResolvedValue({ items: [task('2')], total: 1 })
    getTaskLogs.mockRejectedValue(new TypeError('Failed to fetch'))
    const { scope, failed } = open()
    await settle()
    expect(failed.state.value).toBe('error')
    expect(failed.found.value).toBeNull()
    scope.stop()
  })

  it('drops the answer of a run it no longer shows', async () => {
    let answer: (value: unknown) => void = () => {}
    listWorkflowTasks.mockImplementationOnce(() => new Promise((done) => (answer = done)))
    listWorkflowTasks.mockResolvedValue({ items: [], total: 0 })
    const { scope, asked, failed } = open('R1')
    await settle()
    asked.value = 'R2'
    await settle()
    answer({ items: [task('9')], total: 1 })
    await settle()
    expect(getTaskLogs).not.toHaveBeenCalled()
    expect(failed.state.value).toBe('none')
    scope.stop()
  })
})
