import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api/client'
import { compileClientComponent, content, flush, mountApp, moduleDefault, nodes, type HostNode } from '@/test/clientRender'

const sessionEpoch = ref(1)
const getBucketDistribution = vi.fn()
const deleteDistributedBucket = vi.fn()

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const IconButtonStub = defineComponent({
  props: { label: String },
  emits: ['click'],
  setup: (props, { emit }) => () => h('button', { 'aria-label': props.label, onClick: () => emit('click') }),
})
const ConfirmStub = defineComponent({
  props: { open: Boolean, typed: String, error: String, busy: Boolean },
  emits: ['confirm', 'update:open'],
  setup: (props, { emit }) => () =>
    props.open ? h('dialog', { 'data-typed': props.typed }, [props.error ?? '', h('button', { onClick: () => emit('confirm') }, 'confirm')]) : null,
})

const component = compileClientComponent(new URL('./PendingSet.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': { Trash2: defineComponent(() => () => h('i')) },
  '@/components/ui/Badge.vue': moduleDefault(Slotted('span')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/IconButton.vue': moduleDefault(IconButtonStub),
  '@/composables/useAruna': { useAruna: () => ({ deleteDistributedBucket, getBucketDistribution, sessionEpoch }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ isLocalNode: (id: string) => id === 'here' }) },
  '@/lib/api': { apiErrorMessage: (cause: unknown) => (cause as Error).message },
})

const status = (phase: 'pending' | 'active', admitted: boolean[], setId = 's1') => ({
  set_id: setId,
  phase,
  members: admitted.map((value, index) => ({ member_id: `m${index}`, node_id: `n${index}`, admitted: value })),
})

async function mount(props: Record<string, unknown> = {}) {
  const deleted = vi.fn()
  const { root } = await mountApp(component, {
    props: { groupId: 'g1', setId: 's1', bucket: 'qa-dist', nodeId: 'far', admin: true, onDeleted: deleted, ...props },
  })
  await flush()
  return { root, deleted }
}

const buttonLabelled = (root: HostNode, label: string) => nodes(root).find((node) => node.tag === 'button' && node.props['aria-label'] === label)
const confirm = (root: HostNode) => nodes(root).find((node) => node.tag === 'button' && content(node) === 'confirm')

beforeEach(() => {
  getBucketDistribution.mockReset()
  deleteDistributedBucket.mockReset()
})

describe('pending set', () => {
  it('marks a pending set without admitted members and asks the node that lists it', async () => {
    getBucketDistribution.mockResolvedValue(status('pending', [false, false]))
    const { root } = await mount()
    expect(getBucketDistribution).toHaveBeenCalledWith('qa-dist', undefined, 'far')
    expect(content(root)).toContain('Pending')
    expect(buttonLabelled(root, 'Delete pending bucket')).toBeDefined()
  })

  it('leaves an admitted, active or unreadable set unmarked', async () => {
    getBucketDistribution.mockResolvedValueOnce(status('pending', [true, false]))
    expect(content((await mount()).root)).not.toContain('Pending')
    getBucketDistribution.mockResolvedValueOnce(status('active', [true]))
    expect(content((await mount()).root)).not.toContain('Pending')
    getBucketDistribution.mockResolvedValueOnce(status('pending', [false], 'other'))
    expect(content((await mount()).root)).not.toContain('Pending')
    getBucketDistribution.mockRejectedValueOnce(new ApiError(404, 'Not found'))
    expect(content((await mount()).root)).not.toContain('Pending')
  })

  it('offers the delete to a group admin only', async () => {
    getBucketDistribution.mockResolvedValue(status('pending', [false]))
    const { root } = await mount({ admin: false, nodeId: 'here' })
    expect(getBucketDistribution).toHaveBeenCalledWith('qa-dist', undefined, null)
    expect(content(root)).toContain('Pending')
    expect(buttonLabelled(root, 'Delete pending bucket')).toBeUndefined()
  })

  it('deletes the set once the name is confirmed and reports it', async () => {
    getBucketDistribution.mockResolvedValue(status('pending', [false]))
    deleteDistributedBucket.mockResolvedValue({ set_id: 's1', revision: 3 })
    const { root, deleted } = await mount()
    ;(buttonLabelled(root, 'Delete pending bucket')!.props.onClick as () => void)()
    await flush()
    expect(nodes(root).find((node) => node.tag === 'dialog')?.props['data-typed']).toBe('qa-dist')
    await (confirm(root)!.props.onClick as () => Promise<void>)()
    await flush()
    expect(deleteDistributedBucket).toHaveBeenCalledWith('g1', 's1')
    expect(deleted).toHaveBeenCalledTimes(1)
    expect(content(root)).not.toContain('Pending')
  })

  it('keeps the dialog with the reason when the node refuses', async () => {
    getBucketDistribution.mockResolvedValue(status('pending', [false]))
    deleteDistributedBucket.mockRejectedValue(new ApiError(503, 'The publisher is not reachable'))
    const { root, deleted } = await mount()
    ;(buttonLabelled(root, 'Delete pending bucket')!.props.onClick as () => void)()
    await flush()
    await (confirm(root)!.props.onClick as () => Promise<void>)()
    await flush()
    expect(deleted).not.toHaveBeenCalled()
    expect(content(root)).toContain('The publisher is not reachable')
  })
})
