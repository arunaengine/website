import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, typeValue } from '@/test/clientRender'
import { exactBuckets, lookupBuckets } from '@/composables/useBucketCount'
import * as Workspaces from '@/lib/workspaces'

const Empty = defineComponent(() => () => null)
const Slot = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const Input = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
// The chooser as one button per bucket of the group, with its node.
const Chooser = defineComponent({
  props: { groupId: String },
  emits: ['choose'],
  setup: (props, { emit }) => () => h('div', [['demo', 'node-2'], ['shared', 'node-3']].map(([bucket, nodeId]) =>
    h('button', { 'data-bucket': `${bucket}@${nodeId}`, onClick: () => emit('choose', { bucket, nodeId, groupId: props.groupId }) }, bucket))),
})

const searchBuckets = vi.fn(async (q: string, options: { groupId?: string }) => ({
  hits: [
    { bucket: 'demo', node_id: 'node-2', group_id: options.groupId },
    { bucket: 'shared', node_id: 'node-2', group_id: options.groupId },
    { bucket: 'shared', node_id: 'node-3', group_id: options.groupId },
    { bucket: 'laptop-files', node_id: 'laptop', group_id: options.groupId },
  ].filter((hit) => hit.bucket.includes(q)),
  nodes_failed: 0,
  next_cursor: null,
}))

const activeGroupId = ref('g1')
const TransferTarget = compileClientComponent(new URL('./TransferTarget.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Slot),
  '@/components/ui/Input.vue': moduleDefault(Input),
  '@/components/ui/NodeLabel.vue': moduleDefault(defineComponent({ props: { nodeId: String }, setup: (props) => () => h('span', `on ${props.nodeId}`) })),
  '@/components/compute/workflows/BucketChooser.vue': moduleDefault(Chooser),
  '@/components/data/ObjectBrowserPanel.vue': moduleDefault(Empty),
  '@/composables/useAruna': {
    useAruna: () => ({ groups: ref([{ id: 'g1', name: 'Lab' }]), searchBuckets, sessionEpoch: ref(0) }),
  },
  '@/composables/useBucketCount': { exactBuckets, lookupBuckets },
  '@/composables/useGroupSelection': { activeGroupId },
  '@/composables/useBucketShortcuts': { useBucketShortcuts: () => ({ recent: ref([]), pinned: ref([]) }) },
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({ isTarget: (id: string) => id !== 'laptop', isLocalNode: (id: string) => id === 'node-1', localNodeId: ref('node-1') }),
  },
  '@/composables/useS3': { useS3: () => ({ hasActiveKey: ref(true), endpoint: ref('https://s3.test') }) },
  '@/lib/utils': { errorMessage: String },
  '@/lib/workspaces': Workspaces,
})

function mountTarget() {
  const target = { bucket: ref(''), nodeId: ref<string | null>(null) }
  const mounted = mountApp(defineComponent(() => () => h(TransferTarget, {
    active: true,
    groupId: 'g1',
    bucket: target.bucket.value,
    nodeId: target.nodeId.value,
    prefix: '',
    'onUpdate:bucket': (value: string) => (target.bucket.value = value),
    'onUpdate:nodeId': (value: string | null) => (target.nodeId.value = value),
  })))
  return { mounted, target }
}

describe('TransferTarget', () => {
  it('takes the group of the top bar, also over one chosen before', async () => {
    const chosen: string[] = []
    const mount = (groupId: string) => mountApp(defineComponent(() => () => h(TransferTarget, { active: true, groupId, bucket: '', nodeId: null, prefix: '', 'onUpdate:groupId': (value: string) => chosen.push(value) })))
    ;(await mount('')).app.unmount()
    expect(chosen).toEqual(['g1'])
    const { root, app } = await mount('g2')
    app.unmount()
    expect(chosen).toEqual(['g1', 'g1'])
    expect(content(root)).not.toContain('Choose a group')
  })

  it('takes a chosen bucket with its node and picks none of several for the user', async () => {
    const { mounted, target } = mountTarget()
    const { root, app } = await mounted
    await flush()
    expect(target.bucket.value).toBe('')

    await click(element(root, (node) => node.props['data-bucket'] === 'shared@node-3'))
    await flush()
    expect([target.bucket.value, target.nodeId.value]).toEqual(['shared', 'node-3'])
    expect(content(root)).toContain('on node-3')
    expect(content(root)).toContain('Group: Lab')
    app.unmount()
  })

  it('takes a lone bucket of the group only when every node answered', async () => {
    const lone = (failed: number) => async () => ({ hits: [{ bucket: 'demo', node_id: 'node-2', group_id: 'g1' }], nodes_failed: failed, next_cursor: null })
    searchBuckets.mockImplementationOnce(lone(1))
    const partial = mountTarget()
    const first = await partial.mounted
    await flush()
    expect(partial.target.bucket.value).toBe('')
    first.app.unmount()

    searchBuckets.mockImplementationOnce(lone(0))
    const complete = mountTarget()
    const second = await complete.mounted
    await flush()
    expect([complete.target.bucket.value, complete.target.nodeId.value]).toEqual(['demo', 'node-2'])
    second.app.unmount()
  })

  it('looks a typed name up on the nodes and asks for a choice when several hold it', async () => {
    const { mounted, target } = mountTarget()
    const { root, app } = await mounted
    await flush()
    const typed = element(root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Type a bucket name')
    const submit = () => click(element(root, (node) => node.tag === 'button' && content(node).includes('Use name')))

    await typeValue(typed, 'shared')
    await submit()
    await flush()
    expect(target.bucket.value).toBe('')
    expect(content(root)).toContain('shared is on several nodes')

    await typeValue(typed, 'demo')
    await submit()
    await flush()
    expect([target.bucket.value, target.nodeId.value]).toEqual(['demo', 'node-2'])
    app.unmount()
  })

  it('refuses a typed name that the group does not hold and says when a node was silent', async () => {
    const { mounted, target } = mountTarget()
    const { root, app } = await mounted
    await flush()
    const typed = element(root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Type a bucket name')
    const submit = () => click(element(root, (node) => node.tag === 'button' && content(node).includes('Use name')))

    await typeValue(typed, 'archive')
    await submit()
    await flush()
    expect(target.bucket.value).toBe('')
    expect(content(root)).toContain('The group has no bucket archive to import into.')
    expect(content(root)).not.toContain('did not answer')

    // Another group's bucket of that name is no target either.
    searchBuckets.mockResolvedValueOnce({ hits: [{ bucket: 'archive', node_id: 'node-1', group_id: 'g2' }], nodes_failed: 1, next_cursor: null })
    await submit()
    await flush()
    expect(target.bucket.value).toBe('')
    expect(content(root)).toContain('Some nodes did not answer, so it may be there.')
    app.unmount()
  })
})
