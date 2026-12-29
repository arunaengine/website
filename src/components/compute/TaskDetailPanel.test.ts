import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api'
import type { TesTask } from '@/lib/tes'

const getTask = vi.fn()
const cancelTask = vi.fn()
const deleteJob = vi.fn()
const targets = ref<Array<{ nodeId: string; isLocal: boolean; apiBase: string | null }>>([{ nodeId: 'n2', isLocal: false, apiBase: 'https://n2.test/api/v1' }])
const getJob = vi.fn()
const push = vi.fn()
const hasActiveKey = ref(false)
const ensureSession = vi.fn(async () => {})
const activateContext = vi.fn(async () => {})
const previewDialogs: Array<Record<string, unknown>> = []

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())),
})
const Empty = defineComponent(() => () => null)
const Dialog = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', { 'data-detail': '' }, [slots.header?.(), slots.default?.(), slots.footer?.()]) : null),
})

// Every child component not named here renders its slots and nothing else.
const named: Record<string, unknown> = {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a'), useRouter: () => ({ push }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/DetailDialog.vue': moduleDefault(Dialog),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/compute/TaskHeader.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('h2', props.title) })),
  '@/composables/useTes': { useTes: () => ({ getTask, cancelTask, listTasks: vi.fn(async () => ({ tasks: [] })), busy: ref(false) }), isTesUnsupported: () => false },
  '@/composables/useJobs': { useJobs: () => ({ getJob, deleteJob }) },
  '@/composables/useAruna': {
    useAruna: () => ({ myGroups: ref([]), apiBaseUrl: ref('https://here.test/api/v1'), metadataAtPath: vi.fn(async () => null), downloadProvenanceCrate: vi.fn(), getFileOrigin: vi.fn(), getRun: vi.fn(async () => null), loadRoCrate: vi.fn() }),
  },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string | null) => id ?? 'this node', targets }) },
  '@/composables/useS3': { useS3: () => ({ hasActiveKey, ensureSession, activateContext, endpoint: ref('https://s3.here.test') }) },
  '@/composables/useRefresh': { useRefresh: (run: () => Promise<void>) => ({ busy: ref(false), refresh: run }) },
  '@/composables/useDeviceStatus': { useDeviceStatus: () => ({ deviceClient: ref(null) }) },
  '@/composables/s3/endpoints': { resolveObjectUrl: (url: string) => (url.startsWith('https://s3.n2.test/') ? { bucket: 'results', key: 'out.txt', nodeId: 'n2' } : null) },
  '@/lib/poll': { POLL_ACTIVE_MS: 5000, follow: () => () => {}, onWake: () => () => {} },
  '@/lib/chunk-recovery': { asyncChunkError: () => undefined },
  '@/components/data/FileDetailsDialog.vue': moduleDefault(defineComponent({
    props: { nodeId: String, groupId: String, browseHref: String },
    setup: (props) => () => {
      previewDialogs.push({ nodeId: props.nodeId, groupId: props.groupId, browseHref: props.browseHref })
      return h('div', { 'data-file-preview': '' })
    },
  })),
}
const modules = new Proxy(named, {
  has: () => true,
  get: (target, id: string) => {
    if (id in target) return target[id]
    if (id.endsWith('.vue')) return moduleDefault(Plain('div'))
    throw new Error(`Missing test module ${id}`)
  },
})
const libraries = ['@/lib/crateImport', '@/lib/deviceApi', '@/lib/jobs', '@/lib/applets/builds', '@/lib/fileGroups', '@/lib/runCrate', '@/lib/tes', '@/lib/notebook/submit', '@/lib/assistant/objectLinks', '@/lib/utils']
for (const id of libraries) named[id] = await import(/* @vite-ignore */ id.replace('@/', '/src/'))

const TaskDetailPanel = compileClientComponent(new URL('./TaskDetailPanel.vue', import.meta.url), modules)

const task = (state: TesTask['state']): TesTask => ({
  id: 'J1', name: 'qc-sample42', state, creation_time: '2026-12-01T10:00:00Z', tags: {},
  executors: [{ image: 'quay.io/biocontainers/fastqc:0.12.1', command: ['fastqc'] }],
  logs: [{ start_time: '2026-12-01T10:01:00Z', ...(state === 'COMPLETE' ? { end_time: '2026-12-01T10:05:00Z' } : {}) }],
} as TesTask)
const footerText = (root: HostNode) => nodes(root).filter((node) => node.tag === 'button').map((node) => content(node).trim())

async function mount(apiBase?: string) {
  const events: string[] = []
  const mounted = await mountApp(TaskDetailPanel, {
    props: { taskId: 'J1', open: true, apiBase, onCanceled: () => events.push('canceled'), onDeleted: () => events.push('deleted'), 'onUpdate:open': (open: boolean) => events.push(`open:${open}`) },
  })
  for (let round = 0; round < 4; round++) await flush()
  return { ...mounted, events }
}

beforeEach(() => {
  getTask.mockReset()
  cancelTask.mockReset().mockResolvedValue(undefined)
  deleteJob.mockReset().mockResolvedValue(undefined)
  getJob.mockReset().mockRejectedValue(new ApiError(404, 'not found'))
  push.mockReset()
  hasActiveKey.value = false
  ensureSession.mockReset().mockResolvedValue(undefined)
  activateContext.mockReset().mockResolvedValue(undefined)
  previewDialogs.length = 0
  vi.stubGlobal('window', { setTimeout: (run: () => void, ms: number) => setTimeout(run, ms), clearTimeout: (id: number) => clearTimeout(id) })
})
afterEach(() => vi.unstubAllGlobals())

describe('the run details', () => {
  it('cancels a working run only after the second press, on the node that owns it', async () => {
    getTask.mockResolvedValueOnce(task('RUNNING')).mockResolvedValue(task('CANCELED'))
    const mounted = await mount('https://n2.test/api/v1')
    expect(getTask).toHaveBeenCalledWith('J1', 'FULL', 'https://n2.test/api/v1')
    expect(footerText(mounted.root)).not.toContain('Run again')
    expect(footerText(mounted.root).some((label) => label.includes('Delete'))).toBe(false)

    await click(button(mounted.root, 'Cancel run'))
    expect(cancelTask).not.toHaveBeenCalled()
    expect(footerText(mounted.root)).toContain('Keep running')
    await click(button(mounted.root, 'Keep running'))
    expect(footerText(mounted.root)).toContain('Cancel run')

    await click(button(mounted.root, 'Cancel run'))
    await click(button(mounted.root, 'Confirm cancel'))
    expect(cancelTask).toHaveBeenCalledWith('J1', 'https://n2.test/api/v1')
    expect(mounted.events).toContain('canceled')
    await flush()
    expect(footerText(mounted.root)).toContain('Run again')
    mounted.app.unmount()
  })

  it('says why a cancel failed and keeps the run as it was', async () => {
    getTask.mockResolvedValue(task('RUNNING'))
    cancelTask.mockRejectedValue(new Error('The node refused the cancel.'))
    const mounted = await mount()
    await click(button(mounted.root, 'Cancel run'))
    await click(button(mounted.root, 'Confirm cancel'))
    expect(content(mounted.root)).toContain('The node refused the cancel.')
    expect(mounted.events).not.toContain('canceled')
    mounted.app.unmount()
  })

  it('deletes a finished run after the confirmation and closes', async () => {
    getTask.mockResolvedValue(task('COMPLETE'))
    const mounted = await mount('https://n2.test/api/v1')
    await click(button(mounted.root, 'Delete'))
    expect(deleteJob).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Removes the run from the run list in every browser. Its outputs and run dataset stay.')
    await click(button(mounted.root, 'Confirm delete'))
    expect(deleteJob).toHaveBeenCalledWith('J1', 'https://n2.test/api/v1')
    expect(mounted.events).toEqual(['deleted', 'open:false'])
    mounted.app.unmount()
  })

  it('deletes a run opened by its link on the node that lists it, and says when a node did not answer', async () => {
    getTask.mockResolvedValue(task('COMPLETE'))
    deleteJob.mockRejectedValueOnce(new ApiError(404, 'not found')).mockRejectedValueOnce(new Error('No connection to n2.'))
    const mounted = await mount()
    await click(button(mounted.root, 'Delete'))
    await click(button(mounted.root, 'Confirm delete'))
    expect(content(mounted.root)).toContain('No connection to n2.')
    expect(mounted.events).toEqual([])

    deleteJob.mockRejectedValueOnce(new ApiError(404, 'not found'))
    await click(button(mounted.root, 'Confirm delete'))
    expect(deleteJob).toHaveBeenLastCalledWith('J1', 'https://n2.test/api/v1')
    expect(mounted.events).toEqual(['deleted', 'open:false'])
    mounted.app.unmount()
  })

  it('does not call a run deleted while a node without an address may list it', async () => {
    getTask.mockResolvedValue(task('COMPLETE'))
    targets.value = [{ nodeId: 'n3', isLocal: false, apiBase: null }]
    deleteJob.mockRejectedValueOnce(new ApiError(404, 'not found'))
    const mounted = await mount()
    await click(button(mounted.root, 'Delete'))
    await click(button(mounted.root, 'Confirm delete'))
    expect(content(mounted.root)).toContain('Another node may still list it.')
    expect(mounted.events).toEqual([])
    mounted.app.unmount()
    targets.value = [{ nodeId: 'n2', isLocal: false, apiBase: 'https://n2.test/api/v1' }]
  })

  it('keeps the dialog with the reason when the node has not finished the run, and counts a gone run as deleted', async () => {
    getTask.mockResolvedValue(task('COMPLETE'))
    deleteJob.mockRejectedValueOnce(new ApiError(409, 'conflict'))
    const mounted = await mount()
    await click(button(mounted.root, 'Delete'))
    await click(button(mounted.root, 'Confirm delete'))
    expect(content(mounted.root)).toContain('This run has not finished on the node yet. Try again once it stopped.')
    expect(mounted.events).toEqual([])

    deleteJob.mockRejectedValueOnce(new ApiError(404, 'not found'))
    await click(button(mounted.root, 'Confirm delete'))
    expect(mounted.events).toEqual(['deleted', 'open:false'])
    mounted.app.unmount()
  })

  it('starts a new run prefilled from a finished one', async () => {
    getTask.mockResolvedValue(task('EXECUTOR_ERROR'))
    const mounted = await mount()
    await click(button(mounted.root, 'Run again'))
    expect(push).toHaveBeenCalledWith({ name: 'compute-new', query: { rerun: 'J1' } })
    mounted.app.unmount()
  })

  it('activates the run group and output node and passes the node to the preview dialog', async () => {
    hasActiveKey.value = true
    getTask.mockResolvedValue({
      ...task('COMPLETE'),
      tags: { 'aruna-engine.org/group': 'group-b' },
      logs: [{
        start_time: '2026-12-01T10:01:00Z',
        end_time: '2026-12-01T10:05:00Z',
        outputs: [{ url: 's3://results/out?a.txt?versionId=V1', path: '/out/out.txt', size_bytes: '42' }],
      }],
    })
    // The job, which names the node of the output, arrives after the click.
    let arrive = (_job: unknown) => {}
    getJob.mockReturnValue(new Promise((resolve) => (arrive = resolve)))
    const mounted = await mount()
    const clicked = click(button(mounted.root, 'Preview'))
    await flush()
    expect(activateContext).not.toHaveBeenCalled()
    arrive({
      job_id: 'J1', kind: 'execution', state: 'succeeded', attempts: 1, cancel_requested: false,
      created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:05:00Z',
      progress: { current: 1, unit: 'items' }, workspace_mode: 'none',
      family: {
        request_digest: 'rd', canonical_job_id: 'J1', aliases: ['J1'], alias_count: 1, conflict_count: 0,
        logical_state: 'succeeded', executions: 1, duplicate_successes: 0, revision: 1,
        projection_digest: 'pd', partial: false, locally_exhausted: false, cancel_requested: false,
        outputs: [{ bucket: 'results', key: 'out?a.txt', version_id: 'V1', execution_id: 'E1', size: 42, endpoint_url: 'https://s3.n2.test' }],
      },
    })
    await clicked
    expect(activateContext.mock.calls).toEqual([['n2', 'group-b']])
    expect(previewDialogs.at(-1)).toEqual({ nodeId: 'n2', groupId: 'group-b', browseHref: '/app/buckets/results?object=out%3Fa.txt&node=n2' })
    mounted.app.unmount()
  })

  it('opens no session for a preview whose run was closed meanwhile', async () => {
    getTask.mockResolvedValue({
      ...task('COMPLETE'),
      tags: { 'aruna-engine.org/group': 'group-b' },
      logs: [{ outputs: [{ url: 's3://results/out.txt?versionId=V1', path: '/out/out.txt', size_bytes: '42' }] }],
    })
    let arrive = (_job: unknown) => {}
    getJob.mockReturnValue(new Promise((resolve) => (arrive = resolve)))
    const mounted = await mount()
    const clicked = click(button(mounted.root, 'Preview'))
    await flush()
    mounted.app.unmount()
    arrive({ job_id: 'J1' })
    await clicked
    expect(activateContext).not.toHaveBeenCalled()
  })

  it('reads the native job from the node that owns the run', async () => {
    getTask.mockResolvedValue(task('COMPLETE'))
    const mounted = await mount('https://n2.test/api/v1')
    expect(getJob).toHaveBeenCalledWith('J1', 'https://n2.test/api/v1')
    mounted.app.unmount()
  })
})
