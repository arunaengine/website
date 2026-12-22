import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as PagedList from '@/composables/usePagedList'
import * as Utils from '@/lib/utils'
import { button, click, compileClientComponent, content, flush, mountApp, moduleDefault, nodes } from '@/test/clientRender'

const GIB = 1024 ** 3
const stored = ref<Record<string, { bytes: number; complete: boolean } | null>>({})
const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })

const component = compileClientComponent(new URL('./BucketStorage.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })),
  '@/components/ui/ListPager.vue': moduleDefault({ render: () => 'pager' }),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String, count: String }, setup: (props) => () => h('h2', `${props.title} ${props.count ?? '-'}`) })),
  '@/components/ui/SectionSkeleton.vue': moduleDefault({ render: () => 'loading' }),
  '@/components/ui/Skeleton.vue': moduleDefault({ render: () => 'reading' }),
  '@/composables/useBucketUsage': {
    useListedUsage: () => ({ ensure: vi.fn(), storedOf: (bucket: string) => stored.value[bucket] ?? null, answered: (bucket: string) => bucket in stored.value }),
  },
  '@/composables/usePagedList': PagedList,
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ isLocalNode: (id: string) => id === 'n1' }) },
  '@/composables/useTableBuckets': { useTableBuckets: () => ({ kindOf: (bucket: string) => (bucket === 'tables' ? 'table' : 'ordinary') }) },
  '@/lib/upload/dropEntries': { collectDropFiles: vi.fn(async () => []) },
  '@/lib/utils': Utils,
})

function manager(names: string[], extra: { more?: boolean; loading?: boolean } = {}) {
  return {
    allBuckets: {
      hits: ref(names.map((bucket) => ({ bucket, node_id: bucket === 'far' ? 'n2' : 'n1', group_id: 'g1' }))),
      more: ref(extra.more ?? false),
      failedNodes: ref(0),
      loading: ref(extra.loading ?? false),
      needsName: ref(false),
    },
    bucketNameFilter: ref(''),
    openBucketOn: vi.fn(),
    selectedGroupId: ref('g1'),
    sidebarBuckets: ref([]),
  }
}
const mount = (state: unknown, props: Record<string, unknown> = {}) => mountApp(component, { props: { manager: state, files: 0, canUpload: true, ...props } })
const opens = (root: Parameters<typeof nodes>[0]) => nodes(root).filter((node) => String(node.props['aria-label'] ?? '').startsWith('Open '))

describe('storage of the group', () => {
  it('lists the buckets by size, opens one on its node and sums only what every node reported', async () => {
    stored.value = { small: { bytes: GIB, complete: true }, far: { bytes: 3 * GIB, complete: true }, tables: null }
    const state = manager(['small', 'tables', 'far'])
    const { root } = await mount(state)

    expect(opens(root).map((node) => node.props['aria-label'])).toEqual(['Open far', 'Open small', 'Open tables'])
    expect(content(root)).toContain('Storage 4\u00a0GiB')
    await click(opens(root)[0]!)
    expect(state.openBucketOn).toHaveBeenCalledWith('far', 'n2')

    stored.value = { small: { bytes: GIB, complete: true }, far: null, tables: null }
    await flush()
    expect(content(root)).toContain('Storage at least 1\u00a0GiB')
    expect(content(root)).toContain('Unknown')
  })

  it('names no sum while a node still counts, and at least one while more buckets follow', async () => {
    stored.value = { small: { bytes: GIB, complete: true } }
    expect(content((await mount(manager(['small', 'far']))).root)).toContain('Storage -')
    expect(content((await mount(manager(['small'], { more: true }))).root)).toContain('Storage at least 1\u00a0GiB')
  })

  it('keeps the whole list while a name is searched', async () => {
    stored.value = { small: { bytes: GIB, complete: true }, far: { bytes: GIB, complete: true } }
    const state = manager(['small', 'far'])
    const { root } = await mount(state)
    state.bucketNameFilter.value = 'sm'
    state.allBuckets.hits.value = state.allBuckets.hits.value.slice(0, 1)
    await flush()
    expect(opens(root)).toHaveLength(2)
  })

  it('offers an upload only to those who may write and says that files wait for a bucket', async () => {
    stored.value = { small: { bytes: GIB, complete: true } }
    expect(content((await mount(manager(['small']))).root)).toContain('Upload files')
    expect(content((await mount(manager(['small']), { canUpload: false })).root)).not.toContain('Upload files')
    const onFiles = vi.fn()
    const { root } = await mount(manager(['small']), { files: 3, onFiles })
    expect(content(root)).toContain('3 files ready')
    await click(button(root, 'Cancel'))
    expect(onFiles).toHaveBeenCalledWith([])
  })
})
