import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, mountApp, moduleDefault, type HostNode } from '@/test/clientRender'

const Empty = defineComponent(() => () => null)
const ButtonStub = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
let opened: unknown = null
let dialogEmit: ((event: 'close' | 'completed', ...args: unknown[]) => void) | null = null
const DeleteDialogStub = defineComponent({
  props: { request: Object },
  emits: ['close', 'completed'],
  setup: (props, { emit }) => {
    dialogEmit = emit as typeof dialogEmit
    return () => ((opened = props.request), null)
  },
})
const push = vi.fn()
const refresh = vi.fn()
const forgetBucket = vi.fn()
const removeShortcut = vi.fn()

const Section = compileClientComponent(new URL('./BucketDeleteSection.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRouter: () => ({ push }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/data/DeleteDialog.vue': moduleDefault(DeleteDialogStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/composables/useBuckets': { useBuckets: () => ({ refresh }) },
  '@/composables/useAllBuckets': { forgetBucket },
  '@/composables/useBucketShortcuts': { useBucketShortcuts: () => ({ remove: removeShortcut, recent: ref([]), pinned: ref([]) }) },
})

const button = (root: HostNode, label: string) => element(root, (node) => node.tag === 'button' && content(node).includes(label))

beforeEach(() => {
  opened = null
  for (const mock of [push, refresh, forgetBucket, removeShortcut]) mock.mockClear()
})

describe('BucketDeleteSection', () => {
  it('deletes a bucket on another node through that node', async () => {
    const { root, app } = await mountApp(Section, { props: { bucket: 'demo', nodeId: 'node-2', groupId: 'g1' } })
    expect(button(root, 'Delete bucket').props.disabled).toBeUndefined()
    ;(button(root, 'Delete bucket').props.onClick as () => void)()
    await VueRuntime.nextTick()
    expect(opened).toEqual({ kind: 'bucket', bucket: 'demo', nodeId: 'node-2', groupId: 'g1' })
    app.unmount()
  })

  it('leaves the rights of a local bucket to the node, with the group on both buttons', async () => {
    const { root, app } = await mountApp(Section, { props: { bucket: 'local', nodeId: null, groupId: 'g1' } })
    expect(content(root)).not.toContain('This session cannot delete this bucket')
    ;(button(root, 'Delete permanently').props.onClick as () => void)()
    await VueRuntime.nextTick()
    expect(opened).toEqual({ kind: 'bucket', bucket: 'local', nodeId: null, groupId: 'g1', option: 'delete-permanently' })
    ;(button(root, 'Delete bucket').props.onClick as () => void)()
    await VueRuntime.nextTick()
    expect(opened).toEqual({ kind: 'bucket', bucket: 'local', nodeId: null, groupId: 'g1' })
    app.unmount()
  })

  it('marks a table bucket so the dialog asks for its namespaces', async () => {
    const { root, app } = await mountApp(Section, { props: { bucket: 'lake', nodeId: null, groupId: 'g1', tableBucket: true } })
    ;(button(root, 'Delete permanently').props.onClick as () => void)()
    await VueRuntime.nextTick()
    expect(opened).toEqual({ kind: 'bucket', bucket: 'lake', nodeId: null, groupId: 'g1', tableBucket: true, option: 'delete-permanently' })
    app.unmount()
  })

  it('leaves the page once the dialog of a finished purge closes', async () => {
    const { root, app } = await mountApp(Section, { props: { bucket: 'local', nodeId: null, groupId: 'g1' } })
    ;(button(root, 'Delete permanently').props.onClick as () => void)()
    await VueRuntime.nextTick()
    dialogEmit?.('completed', { request: opened, option: {}, committed: ['local'] })
    await flush()
    // The result stays readable until the dialog closes.
    expect(push).not.toHaveBeenCalled()
    dialogEmit?.('close')
    await flush()
    expect(removeShortcut).toHaveBeenCalledWith('local', null)
    expect(forgetBucket).toHaveBeenCalledWith('local')
    expect(refresh).toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith({ name: 'buckets', query: { group: 'g1' } })
    expect(opened).toBeNull()
    app.unmount()
  })

  it('stays on the page when the dialog closes without a deleted bucket', async () => {
    const { root, app } = await mountApp(Section, { props: { bucket: 'local', nodeId: null, groupId: 'g1' } })
    ;(button(root, 'Delete permanently').props.onClick as () => void)()
    await VueRuntime.nextTick()
    dialogEmit?.('completed', { request: opened, option: {}, committed: [] })
    dialogEmit?.('close')
    await flush()
    expect(push).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
    app.unmount()
  })
})
