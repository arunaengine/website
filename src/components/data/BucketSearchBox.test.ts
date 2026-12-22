import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Picker from '@/composables/usePicker'
import * as Distribution from '@/lib/distribution'
import { button, click, compileClientComponent, content, element, flush, mountApp, moduleDefault } from '@/test/clientRender'

const Empty = defineComponent(() => () => null)
const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const hit = (bucket: string, node: string) => ({ arn: `${node}/${bucket}`, bucket, node_id: node, group_id: 'g1', created_at: '' })
const searchBuckets = vi.fn()

const component = compileClientComponent(new URL('./BucketSearchBox.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/data/BucketRow.vue': moduleDefault(defineComponent({ props: { bucket: String }, setup: (props) => () => h('span', props.bucket) })),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/useBucketSearch': { MIN_CHARS: 2 },
  '@/composables/useAruna': { useAruna: () => ({ searchBuckets }) },
  '@/composables/usePicker': Picker,
  '@/lib/distribution': Distribution,
  '@vueuse/core': { useDebounceFn: (fn: (...args: unknown[]) => unknown) => fn },
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({ displayName: (id: string) => id, isLocalNode: () => false, isTarget: (id: string) => id !== 'device-1', localNodeId: ref('node-1') }),
  },
  '@/composables/useBucketShortcuts': { useBucketShortcuts: () => ({ isPinned: () => false, togglePin: () => {} }) },
  '@/composables/useTableBuckets': { useTableBuckets: () => ({ ensure: () => {}, kindOf: () => null }) },
  '@/lib/sync': { syncBucketKey: () => '' },
  '@/lib/workspaces': { isHiddenBucket: () => false },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

describe('bucket search box', () => {
  it('offers no bucket a device answers for', async () => {
    searchBuckets.mockResolvedValue({ hits: [hit('results', 'node-2'), hit('laptop-notes', 'device-1')], nodes_queried: 3, nodes_failed: 0, next_cursor: null })
    const { root } = await mountApp(component, { props: { modelValue: 'res', mode: 'picker' } })
    ;(element(root, (node) => node.tag === 'input').props.onFocus as () => void)()
    await flush()

    expect(content(root)).toContain('results')
    expect(content(root)).not.toContain('laptop-notes')
  })

  it('passes over a page of device buckets and pages the matches by cursor', async () => {
    searchBuckets.mockImplementation(async (_q: string, options: { cursor?: string }) => (
      options.cursor === 'c2' ? { hits: [hit('reads-1', 'node-2')], nodes_queried: 2, nodes_failed: 0, next_cursor: 'c3' }
        : options.cursor === 'c3' ? { hits: [hit('reads-2', 'node-3')], nodes_queried: 2, nodes_failed: 0, next_cursor: null }
          : { hits: [hit('reads-laptop', 'device-1')], nodes_queried: 2, nodes_failed: 0, next_cursor: 'c2' }))
    const { root } = await mountApp(component, { props: { modelValue: 'reads', mode: 'picker' } })
    ;(element(root, (node) => node.tag === 'input').props.onFocus as () => void)()
    await flush()
    expect(content(root)).toContain('reads-1')
    expect(content(root)).toContain('Page 1')

    await click(button(root, 'Next'))
    await flush()
    expect(searchBuckets).toHaveBeenLastCalledWith('reads', expect.objectContaining({ cursor: 'c3' }))
    expect(content(root)).toContain('reads-2')
    expect(content(root)).not.toContain('reads-1')
  })
})
