import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { madeWords, STEP_WORDS, type Made } from '@/lib/applets/making'
import { newSpec } from '@/lib/applets/spec'
import { PARTS } from '@/lib/applets/steps'
import { sampleApplet } from '@/lib/applets/testing'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Titled = defineComponent({ inheritAttrs: false, props: { title: String }, setup: (props, { attrs, slots }) => () => h('div', attrs, [props.title, slots.default?.()]) })

const NOTHING: Made = { dataset: null, applet: null, commit: null, version: null, unsure: null }
const draft = reactive({ spec: newSpec(), name: 'Reef depths', slug: 'reef-depths', dataset: 'new' as string | null, node: null, way: 'hand', open: 0, reach: 0, slugTyped: false, chat: 'c1', made: { ...NOTHING } as Made, undo: [] })
const builder = {
  draft,
  table: ref(null),
  ownerKey: () => 'owner',
  updateFor: (_owner: string, change: (value: typeof draft) => void) => change(draft),
  discard: vi.fn(),
  loadFile: vi.fn(),
}
const parts = ref([true, true, true, true])
const page = { done: (index: number) => parts.value[index]!, size: ref<string | null>(null), host: ref({ nodeId: 'n2' }) }
const choices = {
  hostState: ref<'loading' | 'ready' | 'failed'>('ready'),
  hosts: ref([{ nodeId: 'n2' }]),
  hostsUnread: ref<string[]>([]),
  datasetState: ref('ready'),
  mayCreateDataset: ref(true),
  writable: ref<string[]>([]),
  reload: vi.fn(),
}
const groupId = ref<string | null>('g1')
const writes = ref<boolean | null>(true)
const push = vi.fn(async () => undefined)
const makeApplet = vi.fn()
const nodeClientReady = vi.fn(async () => ({ baseUrl: 'https://n2.example.org/api/v1', token: 't' }))

const View = compileClientComponent(new URL('./AppletBuilderView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a'), useRouter: () => ({ push }) },
  '@/components/dashboard/PageHeader.vue': moduleDefault(defineComponent({ setup: (_, { slots }) => () => h('header', slots.actions?.()) })),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/EmptyState.vue': moduleDefault(Titled),
  '@/components/ui/Notice.vue': moduleDefault(Titled),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(defineComponent(() => () => h('i', { 'data-skeleton': '' }))),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/applets/access': { useAppletAccess: () => ({ access: () => ({ read: true, write: writes.value, admin: false }) }) },
  '@/components/applets/builder/BuilderParts.vue': moduleDefault(Empty),
  '@/components/applets/builder/BuilderPreview.vue': moduleDefault(Empty),
  '@/components/onboarding/WizardSteps.vue': moduleDefault(Empty),
  '@/components/applets/builder/bridge': { appletBridge: () => ({}) },
  '@/components/applets/builder/choices': { useBuilderChoices: () => choices },
  '@/components/applets/builder/page': { provideBuilderPage: () => page, SAVE_MESSAGE: 'Made in the applet builder' },
  '@/components/applets/builder/state': { useBuilder: () => builder },
  '@/composables/assistantState': { assistantAvailable: false },
  '@/composables/aruna/state': { nodeClientReady, sessionEpoch: ref(1) },
  '@/composables/useAssistantApplet': { provideAppletBridge: () => undefined },
  '@/composables/useAruna': { useAruna: () => ({ userInfo: ref({ groups: [{ group_id: 'g1', display_name: 'Reef lab' }] }) }) },
  '@/composables/useGroupSelection': { activeGroupId: groupId },
  '@/composables/usePageContext': { providePageContext: () => undefined },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/aruna/catalog': { listMetadataPage: vi.fn() },
  '@/composables/aruna/documents': { createMetadata: vi.fn() },
  '@/lib/api/applets': {},
  '@/lib/applets/making': { makeApplet, madeWords, STEP_WORDS },
  '@/lib/applets/page': { APPLET_ROOT: 'applet', savedFiles: () => ({ 'index.html': '<main></main>' }) },
  '@/lib/graphGround': { GRAPH_GROUND: '' },
  '@/lib/applets/steps': { datasetName: (name: string) => `${name} applet files`, NEW_DATASET: 'new', PARTS, partHead: (index: number) => PARTS[index]!.head },
  '@/lib/assistant/prompt': { APPLET_PAGE: 'applet' },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/workbench/switched': { useSectionLink: () => null },
})

const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const has = (root: HostNode, key: string) => nodes(root).some((node) => node.props[key] !== undefined)

let previous: { unmount: () => void } | null = null
async function render() {
  previous?.unmount()
  const { app, root } = await mountApp(View)
  previous = app
  return root
}

beforeEach(() => {
  Object.assign(draft, { spec: newSpec(), name: 'Reef depths', slug: 'reef-depths', dataset: 'new', way: 'hand', open: 0, reach: 0, made: { ...NOTHING } })
  parts.value = [true, true, true, true]
  page.size.value = null
  choices.hostState.value = 'ready'
  choices.hosts.value = [{ nodeId: 'n2' }]
  choices.hostsUnread.value = []
  groupId.value = 'g1'
  writes.value = true
  makeApplet.mockReset()
  nodeClientReady.mockClear()
  push.mockClear()
  builder.discard.mockClear()
  builder.table.value = null
  builder.loadFile.mockReset()
})

describe('new applet page', () => {
  it('says why no applet can be made here', async () => {
    groupId.value = null
    expect(content(await render())).toContain('Choose a group')
    groupId.value = 'g1'
    writes.value = false
    expect(content(await render())).toContain('You may not create applets in Reef lab')
    writes.value = true
    choices.hosts.value = []
    expect(content(await render())).toContain('No node hosts applets for Reef lab')
    choices.hostsUnread.value = ['Node B']
    expect(content(await render())).toContain('Node B did not answer.')
    choices.hostState.value = 'loading'
    expect(has(await render(), 'data-skeleton')).toBe(true)
  })

  it('offers Save only once the data and the look are chosen and the files fit', async () => {
    parts.value = [true, false, false, false]
    expect(has(await render(), 'data-builder-save')).toBe(false)
    parts.value = [true, true, true, true]
    page.size.value = 'The files are larger than one save takes.'
    const tooLarge = await render()
    expect(has(tooLarge, 'data-builder-save')).toBe(false)
    expect(content(marked(tooLarge, 'data-builder-size'))).toContain('Nothing is made until it fits.')
  })

  it('opens the name part instead of saving while the name is not done', async () => {
    parts.value = [true, true, true, false]
    const root = await render()
    await click(marked(root, 'data-builder-save'))

    expect(makeApplet).not.toHaveBeenCalled()
    expect(draft.open).toBe(3)
  })

  it('makes the applet on the host node with a Dataset for its files and opens its workspace', async () => {
    const applet = sampleApplet({ applet_id: 'a9', host_node: 'n2' })
    makeApplet.mockImplementation(async (_made: Made, input: Record<string, unknown>) => ({ made: { ...NOTHING, applet, commit: 'c1', version: 1 }, failed: null, input }))
    const root = await render()
    await click(marked(root, 'data-builder-save'))

    expect(nodeClientReady).toHaveBeenCalledWith('n2', 1)
    const input = makeApplet.mock.calls[0]![1] as { dataset: { path: string; name: string; public: boolean }; create: unknown; files: Record<string, string> }
    expect(input.dataset).toMatchObject({ path: 'applets/reef-depths', name: 'Reef depths applet files', public: false })
    expect(input.create).toEqual({ group_id: 'g1', name: 'Reef depths', slug: 'reef-depths', repository: null })
    expect(Object.keys(input.files)).toEqual(['applet/index.html'])
    expect(builder.discard).toHaveBeenCalledWith('owner')
    expect(push).toHaveBeenCalledWith({ name: 'applet', params: { appletId: 'a9' }, query: { node: 'n2' } })
  })

  it('sends the address back to the name part when it is taken', async () => {
    makeApplet.mockResolvedValue({ made: NOTHING, failed: { step: 'create', text: 'taken', unconfirmed: false, taken: true } })
    const root = await render()
    await click(marked(root, 'data-builder-save'))

    expect(content(marked(root, 'data-builder-made'))).toContain('This address is taken. Choose another one. Nothing was made.')
    expect(draft.open).toBe(3)
    expect(push).not.toHaveBeenCalled()
  })

  it('says nothing was sent when the host node cannot be reached', async () => {
    nodeClientReady.mockRejectedValueOnce(new Error('offline'))
    const root = await render()
    await click(marked(root, 'data-builder-save'))

    expect(content(marked(root, 'data-builder-made'))).toContain('The node that hosts it could not be reached. Nothing was sent.')
    expect(makeApplet).not.toHaveBeenCalled()
  })

  it('goes on from what exists after an unanswered step, only when asked', async () => {
    draft.made = { ...NOTHING, applet: sampleApplet({ applet_id: 'a9', host_node: 'n7' }), unsure: 'commit' }
    makeApplet.mockResolvedValue({ made: draft.made, failed: { step: 'commit', text: 'no answer', unconfirmed: true, taken: false } })
    const root = await render()

    expect(content(marked(root, 'data-builder-made'))).toContain('It is not known whether its files were saved.')
    expect(has(root, 'data-builder-save')).toBe(false)
    expect(makeApplet).not.toHaveBeenCalled()
    await click(marked(root, 'data-builder-go-on'))
    expect(nodeClientReady).toHaveBeenCalledWith('n7', 1)
    expect(makeApplet).toHaveBeenCalledTimes(1)
  })

  it('goes on with unsaved files only once the data the draft shows is read again', async () => {
    const source = { type: 'file' as const, bucket: 'raw', key: 'depths.csv', node: 'n7' }
    draft.spec = { ...newSpec(), kind: 'chart', source }
    draft.made = { ...NOTHING, applet: sampleApplet({ applet_id: 'a9', host_node: 'n7' }), unsure: 'commit' }
    builder.loadFile.mockResolvedValueOnce('depths.csv could not be read from raw. The node that holds it did not answer.')
    makeApplet.mockResolvedValue({ made: draft.made, failed: { step: 'commit', text: 'no answer', unconfirmed: true, taken: false } })
    const root = await render()
    await click(marked(root, 'data-builder-go-on'))
    await flush()
    expect(builder.loadFile).toHaveBeenCalledWith(source)
    expect(makeApplet).not.toHaveBeenCalled()
    expect(content(marked(root, 'data-builder-made'))).toContain('depths.csv could not be read from raw.')

    // Another draft took its place while the file was read: nothing is sent for either.
    builder.loadFile.mockResolvedValueOnce(null)
    await click(marked(root, 'data-builder-go-on'))
    await flush()
    expect(makeApplet).not.toHaveBeenCalled()

    builder.loadFile.mockImplementationOnce(async () => (builder.table.value = { columns: [] } as never))
    await click(marked(root, 'data-builder-go-on'))
    await flush()
    expect(makeApplet).toHaveBeenCalledTimes(1)

    // Its files are saved, so the version needs no data anymore.
    builder.table.value = null
    draft.made = { ...draft.made, commit: 'c2', unsure: 'release' }
    await click(marked(root, 'data-builder-go-on'))
    await flush()
    expect(builder.loadFile).toHaveBeenCalledTimes(3)
    expect(makeApplet).toHaveBeenCalledTimes(2)
  })
})
