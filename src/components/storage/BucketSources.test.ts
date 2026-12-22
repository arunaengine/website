import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it } from 'vitest'
import type { FileSource } from '@/lib/api'
import * as Sources from '@/lib/bucketSources'
import { compileClientComponent, content, mountApp, moduleDefault } from '@/test/clientRender'

const state = ref('ready')
const sources = ref<FileSource[]>([])
const complete = ref(true)
const Empty = defineComponent(() => () => h('i'))

const component = compileClientComponent(new URL('./BucketSources.vue', import.meta.url), {
  '@/components/storage/SettingRow.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('div', [props.label, slots.hint?.(), slots.default?.(), slots.action?.()]) })),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', [h('p', props.title), slots.default?.()]) })),
  '@/components/ui/ListPager.vue': moduleDefault({ render: () => null }),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [h('h2', props.title), slots.actions?.()]) })),
  '@/composables/usePagedList': await import('@/composables/usePagedList'),
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/distributed/RowList.vue': moduleDefault(defineComponent({ props: { rows: Array }, setup: (props) => () => h('ul', `${props.rows?.length} rows`) })),
  '@/components/distributed/StorageFeatureLink.vue': moduleDefault(Empty),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/composables/useAruna': { useAruna: () => ({ listGroupBackends: async () => ({ backends: [] }) }) },
  '@/composables/useBucketSources': { useBucketSources: () => ({ sources, complete, state, error: ref('node busy') }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => id }) },
  '@/lib/bucketSources': Sources,
  '@/lib/storageRules': { splitPath: () => ({ bucket: '', folder: '' }) },
  '@/lib/utils': { truncateMiddle: (id: string) => id },
})

async function text(nodes: (string | null)[] = [null]) {
  return content((await mountApp(component, { props: { bucket: 'lab', nodes } })).root)
}

describe('bucket sources', () => {
  it('claims no sources only for a complete answer, and says what it never covers', async () => {
    state.value = 'ready'
    sources.value = []
    complete.value = true
    expect(await text()).toContain('No sync or linked folder')

    complete.value = false
    expect(await text()).not.toContain('No sync or linked folder')
    expect(await text()).toContain('More sources exist than are listed')
    complete.value = true
  })

  it('keeps a node without the list and a failure apart from no sources', async () => {
    sources.value = []
    state.value = 'missing'
    expect(await text()).toContain('The node does not list the sources')
    state.value = 'failed'
    expect(await text()).toContain('The sources could not be read: node busy')
    state.value = 'ready'
    expect(await text(['n2'])).not.toContain('on another node')
    for (const value of ['missing', 'failed']) {
      state.value = value
      expect(await text()).not.toContain('No sync or linked folder')
    }
  })
})
