import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import * as CrateIdentity from '@/lib/crate/dataIdentity'
import * as CrateType from '@/lib/crateType'
import * as DataEntities from '@/lib/dataEntities'
import * as DatasetAbout from '@/lib/datasetAbout'
import * as DatasetFacts from '@/lib/datasetFacts'
import * as GraphIri from '@/lib/graphIri'
import * as LinkedPart from '@/lib/linkedPart'
import * as Repository from '@/lib/repository'
import * as RunCrate from '@/lib/runCrate'
import * as Utils from '@/lib/utils'

const detailId = ref('a')
const tab = ref('overview')
const none = () => undefined
const listPersistentIds = vi.fn(async (_id: string): Promise<Array<{ state: string; value?: string }>> => [])

const Pass = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const state = {
  detailId,
  docState: ref('found'),
  loadingCrate: ref(false),
  fetchedSummary: ref({ group_id: 'g1', document_path: 'soil' }),
  current: ref(undefined),
  currentCrate: ref({}),
  currentPath: ref(''),
  profileName: ref(''),
  canWrite: ref(false),
  subcrateIris: ref(new Set()),
  runProvenance: ref(null),
  presentation: ref({ people: [], organizations: [], entities: [], comments: [] }),
  highlightId: ref(''),
  projectCrate: ref(false),
}
const modules: Record<string, unknown> = {
  vue: VueRuntime,
  'vue-router': {
    RouterLink: Pass,
    useRoute: () => ({ query: {}, params: {}, fullPath: '' }),
    useRouter: () => ({ resolve: (to: { params: { id: string } }) => ({ href: `/datasets/${to.params.id}` }) }),
  },
  '@/components/metadata/view/DatasetAbout.vue': moduleDefault(defineComponent({
    emits: ['persistent-id'],
    setup: (_, { emit }) => () => h('button', { onClick: () => emit('persistent-id', `https://w3id.org/aruna/${detailId.value}`) }, 'Persistent ID read'),
  })),
  '@/components/metadata/view/CiteDialog.vue': moduleDefault(defineComponent({
    props: { citation: String },
    setup: (props) => () => h('p', props.citation),
  })),
  '@/components/data/tabActions': { provideTabActions: none },
  '@/composables/useAruna': { useAruna: () => ({ apiBaseUrl: ref('/api/v1'), authToken: ref('t'), currentUser: ref(null), saving: ref(false), fullCrates: ref({}), sessionEpoch: ref(0) }) },
  '@/composables/useAuth': { useAuth: () => ({}) },
  '@/composables/useDatasetView': { useDatasetView: () => state },
  '@/composables/useDatasetHistory': { useDatasetHistory: () => ({ supported: ref(false), conflicts: ref([]) }) },
  '@/composables/useRouteTab': { useRouteTab: (allowed: string[]) => (allowed.includes('overview') ? tab : ref(allowed[0])) },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/usePageContext': { providePageContext: none },
  '@/composables/useFirstPaint': { useFirstPaint: () => ref(true) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: String, isLocalNode: () => true }) },
  '@/composables/useUserDirectory': { useUserDirectory: () => ({ resolveUsers: none, cachedUser: none }) },
  '@/composables/useS3': { useS3: () => ({ endpoint: ref('') }) },
  '@/lib/crate/dataIdentity': CrateIdentity,
  '@/lib/crateType': CrateType,
  '@/lib/dataEntities': DataEntities,
  '@/lib/datasetAbout': DatasetAbout,
  '@/lib/datasetFacts': DatasetFacts,
  '@/lib/graphIri': GraphIri,
  '@/lib/linkedPart': LinkedPart,
  '@/lib/pid': { listPersistentIds: (id: string) => listPersistentIds(id) },
  '@/lib/repository': Repository,
  '@/lib/runCrate': RunCrate,
  '@/lib/utils': Utils,
}
// Every other part of the page only frames its content here.
const MetadataView = compileClientComponent(new URL('./MetadataView.vue', import.meta.url), new Proxy(modules, {
  has: () => true,
  get: (known, id: string) => known[id] ?? moduleDefault(Pass),
}))

afterEach(() => vi.unstubAllGlobals())

describe('MetadataView citation', () => {
  it('never ends with the persistent ID of the dataset seen before', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://portal.example.test' } })
    const { app, root, errors } = await mountApp(MetadataView)
    await click(button(root, 'Persistent ID read'))
    expect(content(root)).toContain('https://w3id.org/aruna/a')

    // Back to a dataset without a persistent ID on its Provenance tab.
    tab.value = 'provenance'
    detailId.value = 'c'
    await flush()

    expect(content(root)).toContain('https://portal.example.test/datasets/c')
    expect(content(root)).not.toContain('https://w3id.org/aruna/a')
    expect(errors).toEqual([])
    app.unmount()
  })

  it('cites the persistent ID of a dataset opened on another tab', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://portal.example.test' } })
    listPersistentIds.mockResolvedValue([{ state: 'active', value: 'https://w3id.org/aruna/d' }])
    tab.value = 'provenance'
    detailId.value = 'd'
    const { app, root, errors } = await mountApp(MetadataView)
    await flush()

    expect(content(root)).toContain('https://w3id.org/aruna/d')
    expect(errors).toEqual([])
    app.unmount()
  })
})
