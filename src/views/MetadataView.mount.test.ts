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
// The router puts a new tab into the address a moment after it was asked for.
const routedTab = VueRuntime.computed({ get: () => tab.value, set: (next) => void VueRuntime.nextTick().then(VueRuntime.nextTick).then(() => (tab.value = next)) })
const opened: string[] = []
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
  '@/components/metadata/view/DatasetActions.vue': moduleDefault(defineComponent({
    emits: ['import', 'raw'],
    setup: (_, { emit }) => () => [
      h('button', { onClick: () => emit('import') }, 'Replace from file'),
      h('button', { onClick: () => emit('raw') }, 'View raw JSON-LD'),
    ],
  })),
  '@/components/dashboard/PageHeader.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', [slots.default?.(), slots.actions?.()]))),
  '@/components/metadata/CrateImportExport.vue': moduleDefault(defineComponent((_, { expose }) => {
    const openImport = () => void opened.push('import')
    const openRaw = () => void opened.push('raw')
    expose({ openImport, openRaw })
    return () => null
  })),
  '@/components/data/tabActions': { provideTabActions: none },
  '@/composables/useAruna': { useAruna: () => ({ apiBaseUrl: ref('/api/v1'), authToken: ref('t'), currentUser: ref(null), saving: ref(false), fullCrates: ref({}), sessionEpoch: ref(0) }) },
  '@/composables/useAuth': { useAuth: () => ({}) },
  '@/composables/useDatasetView': { useDatasetView: () => state },
  '@/composables/useDatasetHistory': { useDatasetHistory: () => ({ supported: ref(false), conflicts: ref([]) }) },
  '@/composables/useRouteTab': { useRouteTab: (allowed: string[]) => (allowed.includes('overview') ? routedTab : ref(allowed[0])) },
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

describe('MetadataView JSON-LD tab', () => {
  it('opens the import form at the first click from another tab, and the raw view otherwise', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://portal.example.test' } })
    tab.value = 'overview'
    const { app, root } = await mountApp(MetadataView)
    await click(button(root, 'Replace from file'))
    await flush()
    await flush()
    expect(opened).toEqual(['import'])
    await click(button(root, 'View raw JSON-LD'))
    expect(opened).toEqual(['import', 'raw'])

    tab.value = 'overview'
    await flush()
    tab.value = 'jsonld'
    await flush()
    expect(opened).toEqual(['import', 'raw', 'raw'])
    tab.value = 'overview'
    app.unmount()
  })
})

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
