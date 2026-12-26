import { computed, effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TesTask } from '@/lib/tes'

const listTasks = vi.fn()
const listWorkflowRuns = vi.fn()
const starts = { items: ref<Array<{ firing_id: string; state: string }>>([]), failed: ref<unknown[]>([]), truncated: ref<unknown[]>([]), loaded: ref(true), reload: vi.fn() }
const features = ref<Record<string, boolean>>({ notebooks: true, workflows: true, applets: true })
const hostNodes = ref<Array<{ nodeId: string | null; name: string }>>([{ nodeId: null, name: 'Giessen main' }, { nodeId: 'n3', name: 'Frankfurt compute' }])

vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async (nodeId: string | null) => ({ baseUrl: nodeId ?? 'here' }) }))
vi.mock('@/components/compute/starts/nodes', async (original) => ({
  ...(await original<typeof import('@/components/compute/starts/nodes')>()),
  useHostNodes: () => hostNodes,
}))
vi.mock('@/components/compute/starts/started', () => ({ useHostedStarts: () => starts }))
vi.mock('@/composables/useTes', () => ({ useTes: () => ({ tesEnabled: computed(() => true), listTasks: (...args: unknown[]) => listTasks(...args) }) }))
vi.mock('@/composables/useJobs', () => ({ useJobs: () => ({ jobsEnabled: computed(() => true) }) }))
vi.mock('@/composables/usePortalFeatures', () => ({ usePortalFeatures: () => ({ shown: (key: string) => features.value[key] ?? true, optedIn: () => false }) }))
vi.mock('@/lib/config', async (original) => ({ ...(await original<typeof import('@/lib/config')>()), featureEnabled: () => true }))
vi.mock('@/lib/api/workflows', async (original) => ({ ...(await original<typeof import('@/lib/api/workflows')>()), listWorkflowRuns: (...args: unknown[]) => listWorkflowRuns(...args) }))
vi.mock('@/lib/poll', () => ({ follow: () => () => {}, onWake: () => () => {} }))

const { againRun, clearProgress, reportProgress, sessionRows, sessionState, useGroupTasks, useInProgress, useWorkflowStarts } = await import('./monitor')

const settle = async () => {
  for (let turn = 0; turn < 5; turn++) await nextTick()
  await new Promise((done) => setTimeout(done, 0))
}

const SESSION = { 'aruna-engine.org/session': 'notebook', 'aruna-engine.org/session-runtime': 'python-notebook' }
function task(id: string, state: TesTask['state'], extra: Partial<TesTask> = {}, session = false): TesTask {
  return { id, state, name: id, executors: [], creation_time: '2026-11-29T08:00:00Z', ...extra, tags: { 'aruna-engine.org/group': 'g', ...(session ? SESSION : {}), ...extra.tags } }
}

beforeEach(() => {
  features.value = { notebooks: true, workflows: true, applets: true }
  hostNodes.value = [{ nodeId: null, name: 'Giessen main' }, { nodeId: 'n3', name: 'Frankfurt compute' }]
  starts.items.value = []
  starts.failed.value = []
  starts.truncated.value = []
  starts.loaded.value = true
  listWorkflowRuns.mockResolvedValue({ items: [], next_cursor: null })
})
afterEach(() => {
  clearProgress()
  vi.clearAllMocks()
})

describe('notebook sessions joined with their files', () => {
  it('keeps the latest session per notebook and joins a file only when one notebook has its name', () => {
    const held = [
      { task: task('old', 'COMPLETE', { name: 'drought-trial', creation_time: '2026-11-28T08:00:00Z' }, true), nodeId: null },
      { task: task('new', 'RUNNING', { name: 'drought-trial.ipynb', tags: { 'aruna-engine.org/node-id': 'n3' } }, true), nodeId: null },
      { task: task('twin', 'COMPLETE', { name: 'qc' }, true), nodeId: 'n3' },
      { task: task('tool', 'RUNNING', { name: 'Count reads' }), nodeId: null },
    ]
    const files = [
      { bucket: 'plant', key: 'notebooks/drought-trial.ipynb' },
      { bucket: 'plant', key: 'a/qc.ipynb' },
      { bucket: 'plant', key: 'b/qc.ipynb' },
    ]
    const rows = sessionRows(held, files)
    expect(rows.map((row) => [row.name, row.task.id, row.state, row.nodeId, row.file?.key ?? null])).toEqual([
      ['drought-trial', 'new', 'running', 'n3', 'notebooks/drought-trial.ipynb'],
      ['qc', 'twin', 'stopped', 'n3', null],
    ])
  })

  it('keeps every session that still works when two notebooks share a name', () => {
    const session = (id: string, state: TesTask['state'], hour: string) => ({ task: task(id, state, { name: 'qc', creation_time: `2026-11-29T${hour}:00:00Z` }, true), nodeId: null })
    const held = [session('ended', 'COMPLETE', '07'), session('first', 'RUNNING', '08'), session('second', 'QUEUED', '09'), session('newest', 'COMPLETE', '10')]
    expect(sessionRows(held, null).map((row) => [row.key, row.state])).toEqual([['newest', 'stopped'], ['second', 'starting'], ['first', 'running']])
  })

  it('joins no file while the notebook files are not known', () => {
    const rows = sessionRows([{ task: task('s', 'RUNNING', { name: 'drought-trial' }, true), nodeId: null }], null)
    expect(rows[0]!.file).toBeNull()
  })

  it('words each state of a session', () => {
    expect(['QUEUED', 'PAUSED', 'RUNNING', 'CANCELING', 'COMPLETE', 'EXECUTOR_ERROR', 'UNKNOWN'].map((state) => sessionState({ state: state as TesTask['state'] })))
      .toEqual(['starting', 'starting', 'running', 'stopping', 'stopped', 'stopped', 'unknown'])
  })
})

describe('the runs of a group from every node', () => {
  it('asks each node for the group and names a node that did not answer', async () => {
    listTasks.mockImplementation(async (_query: unknown, baseUrl: string) => {
      if (baseUrl === 'n3') throw new TypeError('Failed to fetch')
      return { tasks: [task('a', 'RUNNING'), task('b', 'RUNNING', { tags: { 'aruna-engine.org/group': 'other' } })] }
    })
    const scope = effectScope()
    const tasks = scope.run(() => useGroupTasks(ref('g')))!
    await settle()
    expect(listTasks).toHaveBeenCalledWith(expect.objectContaining({ tag_key: 'aruna-engine.org/group', tag_value: 'g' }), 'here')
    expect(tasks.items.value.map((entry) => entry.task.id)).toEqual(['a'])
    expect(tasks.failed.value.map((node) => node.name)).toEqual(['Frankfurt compute'])
    scope.stop()
  })

  it('drops the late answer of a group that is no longer chosen', async () => {
    let release: (value: unknown) => void = () => {}
    listTasks.mockImplementationOnce(() => new Promise((done) => (release = done))).mockResolvedValue({ tasks: [] })
    const group = ref('g')
    const scope = effectScope()
    const tasks = scope.run(() => useGroupTasks(group))!
    group.value = 'h'
    await settle()
    release({ tasks: [task('late', 'RUNNING')] })
    await settle()
    expect(tasks.items.value).toEqual([])
    scope.stop()
  })
})

describe('the count on the Monitor tab', () => {
  it('counts runs in progress, a workflow run of a start once, and no notebook session or unknown state', async () => {
    listTasks.mockResolvedValue({ tasks: [task('t1', 'RUNNING'), task('t2', 'COMPLETE'), task('t3', 'PAUSED'), task('t4', 'UNKNOWN'), task('s1', 'RUNNING', { name: 'nb' }, true)] })
    listWorkflowRuns.mockResolvedValue({ items: [{ run_id: 'r1', state: 'running' }, { run_id: 'r2', state: 'running', firing_id: 'f1' }, { run_id: 'r3', state: 'succeeded' }], next_cursor: null })
    starts.items.value = [{ firing_id: 'f1', state: 'running' }, { firing_id: 'f2', state: 'succeeded' }, { firing_id: 'f3', state: 'waiting_for_approval' }, { firing_id: 'f4', state: 'skipped' }, { firing_id: 'f5', state: 'mystery' }]
    const scope = effectScope()
    const count = scope.run(() => useInProgress(ref('g')))!
    await settle()
    expect(count.value).toBe(5)
    features.value = { ...features.value, notebooks: false }
    expect(count.value).toBe(5)
    // Workflows off or hidden takes the ways to start, never the runs that exist.
    features.value = { ...features.value, workflows: false }
    await settle()
    expect(count.value).toBe(5)
    scope.stop()
  })

  it('is not known while a node does not answer', async () => {
    listTasks.mockImplementation(async (_query: unknown, baseUrl: string) => {
      if (baseUrl === 'n3') throw new TypeError('Failed to fetch')
      return { tasks: [task('t1', 'RUNNING')] }
    })
    const scope = effectScope()
    const count = scope.run(() => useInProgress(ref('g')))!
    await settle()
    expect(count.value).toBeNull()
    scope.stop()
  })

  it('is not known while a node holds more runs or starts than were read', async () => {
    listTasks.mockResolvedValue({ tasks: [task('t1', 'RUNNING')] })
    const scope = effectScope()
    const count = scope.run(() => useInProgress(ref('g')))!
    await settle()
    expect(count.value).toBe(1)
    starts.truncated.value = [{ nodeId: 'n3', name: 'Frankfurt compute' }]
    expect(count.value).toBeNull()
    scope.stop()

    starts.truncated.value = []
    listWorkflowRuns.mockResolvedValue({ items: [{ run_id: 'r1', state: 'running' }], next_cursor: 'c2' })
    const second = effectScope()
    const more = second.run(() => useInProgress(ref('g')))!
    await settle()
    expect(more.value).toBeNull()
    second.stop()
  })

  it('takes the open Monitor figure of the same group, never one of another group', async () => {
    listTasks.mockResolvedValue({ tasks: [task('t1', 'RUNNING')] })
    const group = ref('g')
    const scope = effectScope()
    const count = scope.run(() => useInProgress(group))!
    await settle()
    expect(count.value).toBe(1)
    reportProgress('g', 5)
    expect(count.value).toBe(5)
    reportProgress('g', null)
    expect(count.value).toBeNull()
    reportProgress('other', 7)
    expect(count.value).toBe(1)
    scope.stop()
  })

  it('re-reads workflow runs when remote nodes finish loading after mount', async () => {
    hostNodes.value = [{ nodeId: null, name: 'Giessen main' }]
    listTasks.mockResolvedValue({ tasks: [] })
    listWorkflowRuns.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => ({
      items: client.baseUrl === 'n3' ? [{ run_id: 'r-remote', state: 'running' }] : [],
      next_cursor: null,
    }))
    const scope = effectScope()
    const count = scope.run(() => useInProgress(ref('g')))!
    await settle()
    expect(count.value).toBe(0)

    hostNodes.value = [{ nodeId: null, name: 'Giessen main' }, { nodeId: 'n3', name: 'Frankfurt compute' }]
    await settle()
    expect(count.value).toBe(1)
    scope.stop()
  })
})

describe('the one rule for starting a workflow', () => {
  const ended = { workflow_id: 'wf1', run_id: 'r1', state: 'succeeded' as const, writable: true, local_only: false }

  it('takes Run again away while workflows are off for the group or hidden, and keeps it otherwise', () => {
    features.value = { ...features.value, workflows: false }
    const scope = effectScope()
    const starts = scope.run(() => useWorkflowStarts())!
    expect(starts.value).toBe(false)
    expect(againRun(ended, 'n3', starts.value)).toBeNull()
    features.value = { ...features.value, workflows: true }
    expect(starts.value).toBe(true)
    expect(againRun(ended, 'n3', starts.value)).toEqual({ name: 'workflow-launch', params: { workflowId: 'wf1' }, query: { again: 'r1', node: 'n3' } })
    scope.stop()
  })

  it('offers no Run again for a run that still works, may not be repeated or ran only on a computer', () => {
    expect(againRun({ ...ended, state: 'running' }, null, true)).toBeNull()
    expect(againRun({ ...ended, state: 'unknown' }, 'n3', true)).not.toBeNull()
    expect(againRun({ ...ended, writable: false }, null, true)).toBeNull()
    expect(againRun({ ...ended, local_only: true }, null, true)).toBeNull()
  })
})
