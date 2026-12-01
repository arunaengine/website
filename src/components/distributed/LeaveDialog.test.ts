import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, type HostNode } from '@/test/clientRender'
import * as Distribution from '@/lib/distribution'

const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const failure = ref<string | null>(null)
const leave = vi.fn(async () => {
  failure.value = 'The node refused the change.'
  return false
})

const Dialog = compileClientComponent(new URL('./LeaveDialog.vue', import.meta.url), {
  vue: VueRuntime,
  ...Object.fromEntries(['Button', 'Dialog', 'DialogContent', 'DialogDescription', 'DialogFooter', 'DialogHeader', 'DialogTitle', 'Notice'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Slotted(name === 'Button' ? 'button' : 'div'))])),
  '@/components/ui/NodeLabel.vue': moduleDefault(defineComponent({ props: { nodeId: String }, setup: (props) => () => h('span', props.nodeId) })),
  '@/composables/useSetChanges': { useSetChanges: () => ({ busy: ref(false), failure, leave }) },
  '@/lib/distribution': Distribution,
})

const LIVE = { setId: 's1', groupId: 'g1', pending: false, serving: true, conflicted: false, changesUnavailable: false, recommendedGrant: '', transfers: [], deletion: null, publicationsClosed: false }
const bucketOf = (setId: string): Distribution.DistributedBucket => ({
  name: 'spire',
  preset: 'mirror',
  members: [{ memberId: 'm1', nodeId: 'n1', state: 'ready', strategy: 'copy', coverage: 'all' }, { memberId: 'm2', nodeId: 'n2', state: 'ready', strategy: 'copy', coverage: 'all' }],
  ranges: [],
  live: { ...LIVE, setId } as Distribution.LiveState,
})

async function choose(root: HostNode, key: string) {
  const radio = element(root, (node) => node.tag === 'input' && node.props.value === key)
  for (const listener of radio.listeners.get('change') ?? []) listener({ target: radio })
  await flush()
}

describe('removing a node from a distributed bucket', () => {
  it('opens again without the last failure and choice, also for another bucket', async () => {
    const props = reactive({ open: true, bucket: bucketOf('s1') })
    const { root, app } = await mountApp(defineComponent(() => () => h(Dialog, props)))
    await choose(root, 'm2')
    await click(button(root, 'Remove node'))
    expect(leave).toHaveBeenCalledWith('m2')
    expect(content(root)).toContain('The node refused the change.')

    props.open = false
    await flush()
    props.open = true
    await flush()
    expect(content(root)).not.toContain('The node refused the change.')
    expect(button(root, 'Remove node').props.disabled).toBe(true)

    await choose(root, 'm2')
    await click(button(root, 'Remove node'))
    expect(content(root)).toContain('The node refused the change.')
    props.bucket = bucketOf('s2')
    await flush()
    expect(content(root)).not.toContain('The node refused the change.')
    app.unmount()
  })
})
