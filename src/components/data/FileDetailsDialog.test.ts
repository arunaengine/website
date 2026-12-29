import { computed, defineComponent, h, inject, provide, ref, type ComputedRef } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import * as assistantObject from '@/composables/useAssistantObject'
import * as StateBadge from '@/lib/stateBadge'
import * as NotebookDocument from '@/lib/notebook/document'
import * as Utils from '@/lib/utils'
import * as PublicAccessLib from '@/lib/publicAccess'
import * as SyncLib from '@/lib/sync'
import * as ChecksumsLib from '@/lib/checksums'
import * as ContentIdentity from '@/lib/contentIdentity'
import * as DatabasesLib from '@/lib/databases'
import * as TablesLib from '@/lib/api/tables'
import {
  button,
  click,
  compileClientComponent,
  content,
  flush,
  element,
  mountApp,
  moduleDefault,
  nodes,
} from '@/test/clientRender'

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const DetailDialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () =>
    props.open ? h('div', [slots.header?.(), slots.actions?.(), slots.default?.()]) : null,
})
const TabsStub = defineComponent({
  props: { modelValue: String },
  setup(props, { slots }) {
    provide('active-tab', computed(() => props.modelValue))
    return () => h('div', slots.default?.())
  },
})
const TabsContentStub = defineComponent({
  props: { value: String },
  setup(props, { slots }) {
    const active = inject<ComputedRef<string>>('active-tab')
    return () => (active?.value === props.value ? h('div', slots.default?.()) : null)
  },
})
const Marker = (text: string) => defineComponent({ setup: () => () => h('section', text) })
const IconStub = defineComponent((_, { attrs }) => () => h('i', attrs))
const ButtonStub = defineComponent({
  inheritAttrs: false,
  props: { variant: String, size: String, class: String },
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})

const headObject = vi.fn()
const apiRequest = vi.fn()
const getFileOrigin = vi.fn()
// The origin section hands its answer to the details; null stands for a section still reading.
const originAnswer = ref<Record<string, unknown> | null>(null)
const OriginStub = defineComponent({
  emits: ['origin'],
  setup: (_, { emit, slots }) => {
    emit('origin', originAnswer.value)
    return () => h('section', ['origin of this version', slots.technical?.()])
  },
})
let afterReset: (() => void) | null = null
const hasActiveKey = ref(true)
const activeContext = ref<{ nodeId: string; groupId: string } | null>({ nodeId: 'node-1', groupId: 'g-1' })
const downloadUrl = vi.fn(async (..._args: unknown[]): Promise<string> => { throw new Error('no session') })
const currentUser = ref<{ id: string } | null>({ id: 'u-1' })
const loadReferences = vi.fn()
const filePublic = ref(false)
const accessDetail = ref<object | null>({ group_id: 'g-1' })
const accessLoading = ref(false)
const resetReferences = vi.fn()
// Another node's address is known once the realm read with the token names the node.
let addressKnown: Promise<void> = Promise.resolve()

const dialog = compileClientComponent(new URL('./FileDetailsDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => IconStub }),
  '@/components/data/ObjectIcon.vue': moduleDefault({ render: () => null }),
  'vue-router': { RouterLink: defineComponent({ props: { to: Object }, setup: (props, { slots }) => () => h('a', { to: props.to, 'data-to': JSON.stringify(props.to) }, slots.default?.()) }) },
  '@/components/ui/Badge.vue': moduleDefault(Slotted('span')),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/CopyButton.vue': moduleDefault(defineComponent({ props: { value: String }, setup: (props) => () => h('button', { 'data-copy': props.value }) })),
  '@/components/ui/DetailDialog.vue': moduleDefault(DetailDialogStub),
  '@/components/ui/DetailList.vue': moduleDefault(compileClientComponent(new URL('../ui/DetailList.vue', import.meta.url), { vue: VueRuntime })),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/ui/ExternalLink.vue': moduleDefault(defineComponent({ props: { href: String, label: String }, setup: (props) => () => h('a', { href: props.href }, props.label) })),
  '@/components/ui/Spinner.vue': moduleDefault(Slotted('i')),
  '@/components/ui/Tabs.vue': moduleDefault(TabsStub),
  '@/components/ui/TabsContent.vue': moduleDefault(TabsContentStub),
  '@/components/ui/TabsList.vue': moduleDefault(Slotted('div')),
  '@/components/ui/TabsTrigger.vue': moduleDefault(Slotted('button')),
  '@/components/data/LinkedDatasets.vue': moduleDefault(Marker('datasets that link this')),
  '@/components/data/FilePartOf.vue': moduleDefault(Marker('datasets this file is part of')),
  '@/components/data/FileOrigin.vue': moduleDefault(OriginStub),
  '@/components/data/ObjectMetadata.vue': moduleDefault(compileClientComponent(new URL('./ObjectMetadata.vue', import.meta.url), { vue: VueRuntime })),
  '@/components/data/ObjectLocationsPanel.vue': moduleDefault(Marker('copies of this version')),
  '@/components/data/ObjectVersionsPanel.vue': moduleDefault(defineComponent({
    emits: ['preview'],
    setup: (_, { emit }) => () => h('section', ['version rows', h('button', { 'data-pick-version': '', onClick: () => emit('preview', '01J000000000000000000OLD1', 512) }, 'Preview old')]),
  })),
  '@/components/data/ReferencedBy.vue': moduleDefault(defineComponent({
    props: { busy: Boolean },
    setup: (props) => () => h('section', props.busy ? 'referencing datasets, loading' : 'referencing datasets'),
  })),
  '@/components/data/PublicAccessDialog.vue': moduleDefault(defineComponent({ props: { open: Boolean }, setup: (props) => () => (props.open ? h('section', 'public access dialog') : null) })),
  '@/components/storage/ObjectRulesEditor.vue': moduleDefault(Marker('edit rules for this file')),
  '@/components/storage/PolicyColumn.vue': moduleDefault(Marker('rules this file carries')),
  '@/components/tables/FileInspect.vue': moduleDefault(defineComponent({
    props: { active: Boolean, bucket: String, objectKey: String, nodeId: String, versionId: String },
    setup: (props) => () => h('section', { 'data-table-version': props.versionId }, `table of ${props.bucket}/${props.objectKey} on ${props.nodeId}${props.active ? ', read' : ''}`),
  })),
  '@/lib/api/tables': TablesLib,
  '@/components/preview/PreviewBody.vue': moduleDefault(defineComponent({
    props: { size: Number, versionId: String },
    setup: (props, { slots }) => () => h('section', { 'data-preview-size': props.size, 'data-preview-version': props.versionId }, [slots.actions?.(), 'preview']),
  })),
  '@/composables/useLockedBucket': {
    useLockedBucket: (_bucket: unknown, _node: unknown, _group: unknown, plain: (object: object) => unknown) => ({ wait: ref(null), cancel: vi.fn(), download: plain }),
  },
  '@/components/storage/KeyedReadNotice.vue': moduleDefault(Marker('waiting for a key')),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/composables/useS3': {
    useS3: () => ({ headObject, hasActiveKey, activeContext, downloadUrl }),
    s3ErrorMessage: (error: unknown) => String(error),
  },
  '@/composables/s3/endpoints': {
    localNodeId: () => 'node-1',
    nodeApiBaseReady: async (nodeId: string) => {
      await addressKnown
      return `https://${nodeId}/api/v1`
    },
    endpointForNode: () => 'https://s3.node-1.example',
  },
  '@/lib/publicAccess': PublicAccessLib,
  '@/lib/sync': SyncLib,
  '@/lib/api': { ApiError, apiRequest },
  '@/lib/checksums': ChecksumsLib,
  '@/lib/contentIdentity': ContentIdentity,
  '@/lib/databases': DatabasesLib,
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/useAruna': {
    useAruna: () => ({
      currentUser,
      apiBaseUrl: ref('https://local/api/v1'),
      authToken: ref('token-1'),
      nodeInfo: ref({ node: { realm_id: 'realm-1', peer_id: 'node-1' } }),
      getFileOrigin,
    }),
  },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: () => 'this node' }) },
  '@/composables/usePublicAccess': {
    usePublicAccess: () => ({ isPublic: () => filePublic.value, groupName: ref('Reef lab'), detail: accessDetail, loading: accessLoading }),
  },
  '@/composables/useBacklinks': {
    useBacklinks: () => ({
      result: ref(null),
      error: ref(null),
      busy: ref(false),
      load: loadReferences,
      reset: resetReferences,
    }),
  },
  '@/lib/backlinks': { exactFileBacklinkPreflight: (response: unknown) => response },
  '@/composables/useAssistantObject': assistantObject,
  '@/lib/config': { featureEnabled: () => true },
  '@/lib/notebook/document': NotebookDocument,
  '@/lib/stateBadge': StateBadge,
  '@/lib/utils': Utils,
})

async function mount(
  tab: string,
  overrides: Record<string, unknown> = {},
  checksums: Array<{ type: string; checksum: string }> = [],
) {
  headObject.mockResolvedValue({ contentType: 'text/plain', versionId: '01J000000000000000000HEAD' })
  apiRequest.mockReset()
  apiRequest.mockResolvedValue({ checksums })
  afterReset?.()
  loadReferences.mockClear()
  resetReferences.mockClear()
  const tabs: string[] = []
  const closed: boolean[] = []
  const host = defineComponent({
    setup: () => () =>
      h(dialog, {
        open: true,
        tab,
        bucket: 'reef-survey',
        objectKey: 'raw/reads.fastq',
        name: 'reads.fastq',
        nodeId: null,
        groupId: 'g-1',
        ...overrides,
        'onUpdate:tab': (value: string) => tabs.push(value),
        'onUpdate:open': (value: boolean) => closed.push(value),
      }),
  })
  const { root } = await mountApp(host)
  await flush()
  return { root, tabs, closed }
}

async function render(tab: string) {
  return content((await mount(tab)).root)
}

describe('file details storage tab', () => {
  it('loads the head once the S3 session arrives', async () => {
    // A deep link opens the dialog before the browser holds a session.
    hasActiveKey.value = false
    headObject.mockRejectedValueOnce(new Error('S3SessionUnavailableError: no session'))
    const { root } = await mount('general')
    expect(content(root)).toContain('S3SessionUnavailableError')

    hasActiveKey.value = true
    await flush()

    expect(content(root)).not.toContain('S3SessionUnavailableError')
    expect(content(root)).toContain('HEAD')
    expect(headObject).toHaveBeenCalledTimes(2)
  })

  it('drops the error of the node asked before the bucket node was known and shows the origin', async () => {
    const shown = VueRuntime.reactive<Record<string, unknown>>({ nodeId: null })
    headObject.mockRejectedValueOnce(new Error('The node refused the request with the code NotFound.'))
    const host = defineComponent({
      setup: () => () => h(dialog, { open: true, tab: 'general', bucket: 'laptop', objectKey: 'raw/a.fastq', name: 'a.fastq', groupId: 'g-1', ...shown }),
    })
    const { root } = await mountApp(host)
    await flush()
    expect(content(root)).toContain('code NotFound')

    shown.nodeId = 'node-2'
    await flush()
    expect(content(root)).not.toContain('code NotFound')
    expect(content(root)).toContain('origin of this version')
    expect(content(root)).toContain('datasets this file is part of')
  })

  it('loads head details, checksums and retries on context change for a file on another node', async () => {
    headObject.mockClear()
    activeContext.value = { nodeId: 'node-1', groupId: 'g-1' }
    headObject.mockRejectedValueOnce(new Error('wrong node session'))
    const { root } = await mount('general', { nodeId: 'node-2' }, [{ type: 'sha256', checksum: 'abc123' }])
    expect(headObject).toHaveBeenCalledWith('reef-survey', 'raw/reads.fastq', 'node-2', undefined)

    activeContext.value = { nodeId: 'node-2', groupId: 'g-1' }
    await vi.waitFor(() => expect(content(root)).toContain('abc123'))
    const text = content(root)
    expect(text).toContain('text/plain')
    expect(text).toContain('HEAD')
  })

  it('puts the rules beside the copies of the chosen version', async () => {
    const text = await render('storage')

    expect(text).toContain('rules this file carries')
    expect(text).toContain('copies of this version')
    expect(text).toContain('edit rules for this file')
  })

  it('keeps the storage tab out of the other tabs', async () => {
    const text = await render('general')

    expect(text).not.toContain('rules this file carries')
    expect(text).not.toContain('copies of this version')
  })
})

describe('file details download', () => {
  it('asks for the address of the file and says why when there is none', async () => {
    const { root } = await mount('general')
    await click(button(root, 'Download'))
    await flush()

    expect(downloadUrl).toHaveBeenCalledWith('reef-survey', 'raw/reads.fastq', null, undefined, 'reads.fastq')
    expect(content(root)).toContain('no session')
  })
})

describe('file details checksums', () => {
  it('lists the stored checksums of the current version', async () => {
    const { root } = await mount('general', {}, [
      { type: 'md5', checksum: 'aa'.repeat(16) },
      { type: 'sha256', checksum: 'bb'.repeat(32) },
    ])
    const text = content(root)

    expect(apiRequest).toHaveBeenCalledWith(
      `/ga4gh/drs/v1/objects/${encodeURIComponent('arn:aruna:realm-1:node-1:s3/reef-survey/raw/reads.fastq@01J000000000000000000HEAD')}`,
      {},
      { baseUrl: 'https://node-1/api/v1', token: 'token-1' },
    )
    expect(text).toContain('Checksums')
    expect(text).toContain('SHA-256')
    expect(text).not.toContain('MD5')
    expect(text).toContain('Show all 2')
    expect(element(root, (node) => node.props['data-copy'] === 'bb'.repeat(32))).toBeTruthy()
  })

  it('asks by the global id when the node ARN of a bucket on more nodes answers 409', async () => {
    const globalId = 'https://w3id.org/aruna/data/realm-1/01J000000000000000000HEAD'
    afterReset = () => {
      apiRequest.mockRejectedValueOnce(new ApiError(409, 'use the global id'))
      apiRequest.mockResolvedValueOnce({ checksums: [{ type: 'sha256', checksum: 'cc'.repeat(32) }] })
    }
    getFileOrigin.mockResolvedValue({ global_id: globalId })
    const { root } = await mount('general')
    afterReset = null

    expect(getFileOrigin).toHaveBeenCalledWith('reef-survey', { key: 'raw/reads.fastq', version_id: '01J000000000000000000HEAD' })
    expect(apiRequest).toHaveBeenLastCalledWith(
      `/ga4gh/drs/v1/objects/${encodeURIComponent(globalId)}`,
      {},
      { baseUrl: 'https://node-1/api/v1', token: 'token-1' },
    )
    expect(content(root)).toContain('Checksums')
  })

  it('hides the section when the node has no checksums', async () => {
    expect(await render('general')).not.toContain('Checksums')
  })
})

describe('file details preview mode', () => {
  it('fills the dialog with the preview instead of a tab', async () => {
    const text = await render('preview')

    expect(text).toContain('preview')
    expect(text).not.toContain('Versions')
    expect(text).not.toContain('Storage')
  })

  it('switches between the preview and the details', async () => {
    const details = await mount('general')
    await click(button(details.root, 'Preview'))
    expect(details.tabs).toEqual(['preview'])

    const preview = await mount('preview')
    await click(button(preview.root, 'Details'))
    expect(preview.tabs).toEqual(['general'])
  })

  it('keeps the details tabs without a preview trigger', async () => {
    const text = await render('general')

    expect(text).toContain('General')
    expect(text).toContain('Versions')
    expect(text).not.toContain('preview')
  })

  it('judges the preview of an older version by the size of that version', async () => {
    const tab = ref('versions')
    headObject.mockResolvedValue({ contentType: 'text/plain', versionId: '01J000000000000000000HEAD' })
    apiRequest.mockResolvedValue({ checksums: [] })
    const host = defineComponent({
      setup: () => () => h(dialog, {
        open: true, tab: tab.value, bucket: 'reef-survey', objectKey: 'raw/reads.fastq', name: 'reads.fastq',
        size: 50 * 1024 * 1024, nodeId: null, groupId: 'g-1', 'onUpdate:tab': (value: string) => (tab.value = value),
      }),
    })
    const { root } = await mountApp(host)
    await flush()

    await click(element(root, (node) => node.props['data-pick-version'] !== undefined))
    const preview = () => element(root, (node) => node.tag === 'section' && 'data-preview-size' in node.props)
    expect(preview().props['data-preview-version']).toBe('01J000000000000000000OLD1')
    expect(preview().props['data-preview-size']).toBe(512)

    await click(button(root, 'Show the current version'))
    expect(preview().props['data-preview-version']).toBeNull()
    expect(preview().props['data-preview-size']).toBe(50 * 1024 * 1024)
  })
})

describe('file details of an older version', () => {
  it('shows the date, type and metadata of the shown version, and none while they are not known', async () => {
    const tab = ref('versions')
    let answer: (value: unknown) => void = () => undefined
    headObject.mockReset().mockImplementation((_bucket: string, _key: string, _node: string | null, version?: string) =>
      version
        ? new Promise((resolve) => (answer = resolve))
        : Promise.resolve({ contentType: 'text/current', versionId: '01J000000000000000000HEAD', metadata: { sample: 'new' } }))
    apiRequest.mockResolvedValue({ checksums: [] })
    const host = defineComponent({
      setup: () => () => h(dialog, {
        open: true, tab: tab.value, bucket: 'reef-survey', objectKey: 'raw/reads.fastq', name: 'reads.fastq',
        lastModified: new Date(2026, 9, 20, 12), nodeId: null, groupId: 'g-1', 'onUpdate:tab': (value: string) => (tab.value = value),
      }),
    })
    const { root } = await mountApp(host)
    await flush()
    const day = (date: number) => Utils.formatDateTime(new Date(2026, 9, date, 12))

    await click(element(root, (node) => node.props['data-pick-version'] !== undefined))
    tab.value = 'general'
    await flush()
    expect(headObject).toHaveBeenLastCalledWith('reef-survey', 'raw/reads.fastq', null, '01J000000000000000000OLD1')
    for (const current of [day(20), 'text/current', 'sample']) expect(content(root)).not.toContain(current)

    answer({ contentType: 'text/older', versionId: '01J000000000000000000OLD1', lastModified: new Date(2026, 9, 3, 12), metadata: { sample: 'old' } })
    await flush()
    for (const older of [day(3), 'text/older', 'Metadatasampleold']) expect(content(root)).toContain(older)

    tab.value = 'preview'
    await flush()
    await click(button(root, 'Show the current version'))
    tab.value = 'general'
    await flush()
    for (const current of [day(20), 'text/current', 'Metadatasamplenew']) expect(content(root)).toContain(current)
  })
})

describe('notebook preview entry', () => {
  it.each(['preview', 'general'])('opens the notebook from %s in its bucket and group', async (tab) => {
    const { root, closed } = await mount(tab, { objectKey: 'notebooks/counts.IPYNB' })
    const link = element(root, (node) => node.tag === 'a' && content(node).includes('Open notebook'))
    expect(link.props.to).toEqual({
      name: 'notebook',
      params: { bucketId: 'reef-survey', key: 'notebooks/counts.IPYNB' },
      query: { group: 'g-1' },
    })
    await click(link)
    expect(closed).toEqual([])
  })

  it.each([
    { objectKey: 'reads.fastq' },
    { objectKey: 'counts.ipynb', nodeId: 'remote-node' },
    { objectKey: 'counts.ipynb', versionId: 'older-version' },
    { objectKey: 'counts.ipynb', groupId: null },
  ])('does not open unsupported or ambiguous notebook targets: %j', async (overrides) => {
    const { root } = await mount('preview', overrides)
    expect(content(root)).not.toContain('Open notebook')
  })
})

describe('file details references', () => {
  it('asks the node that holds the bucket which datasets reference the file', async () => {
    const local = await mount('general')
    expect(content(local.root)).toContain('referencing datasets')
    expect(loadReferences).toHaveBeenCalledWith(
      { target: { kind: 'bucket_prefix', bucket: 'reef-survey', prefix: 'raw/reads.fastq' } },
      'https://local/api/v1',
    )

    await mount('general', { nodeId: 'remote-node' })
    expect(loadReferences).toHaveBeenCalledWith(expect.anything(), 'https://remote-node/api/v1')
  })

  it('waits for the address of another node opened by a link, then asks it', async () => {
    let name!: () => void
    addressKnown = new Promise((resolve) => (name = resolve))
    await mount('general', { nodeId: 'node-2', versionId: '01J000000000000000000PIN0' })
    expect(loadReferences).not.toHaveBeenCalled()
    expect(apiRequest).not.toHaveBeenCalled()

    name()
    await flush()
    expect(loadReferences).toHaveBeenCalledWith(expect.anything(), 'https://node-2/api/v1')
    expect(apiRequest).toHaveBeenCalledWith(expect.stringContaining('/ga4gh/drs/v1/objects/'), {}, { baseUrl: 'https://node-2/api/v1', token: 'token-1' })
    addressKnown = Promise.resolve()
  })

  it('drops the earlier file lookup and shows loading while the next node address resolves', async () => {
    const shown = VueRuntime.reactive<Record<string, unknown>>({ nodeId: null, objectKey: 'raw/a.fastq' })
    loadReferences.mockClear()
    resetReferences.mockClear()
    const host = defineComponent({
      setup: () => () => h(dialog, { open: true, tab: 'general', bucket: 'reef-survey', name: 'file', groupId: 'g-1', ...shown }),
    })
    const { root } = await mountApp(host)
    await flush()
    expect(loadReferences).toHaveBeenCalledTimes(1)

    let name!: () => void
    addressKnown = new Promise((resolve) => (name = resolve))
    const resets = resetReferences.mock.calls.length
    Object.assign(shown, { nodeId: 'node-2', objectKey: 'raw/b.fastq' })
    await flush()
    expect(resetReferences.mock.calls.length).toBeGreaterThan(resets)
    expect(content(root)).toContain('referencing datasets, loading')

    name()
    await flush()
    expect(loadReferences).toHaveBeenLastCalledWith(
      { target: { kind: 'bucket_prefix', bucket: 'reef-survey', prefix: 'raw/b.fastq' } },
      'https://node-2/api/v1',
    )
    addressKnown = Promise.resolve()
  })

  it('skips the lookup for a signed-out viewer', async () => {
    currentUser.value = null
    try {
      const { root } = await mount('general')
      expect(loadReferences).not.toHaveBeenCalled()
      expect(resetReferences).toHaveBeenCalled()
      expect(content(root)).not.toContain('referencing datasets')
    } finally {
      currentUser.value = { id: 'u-1' }
    }
  })
})

describe('file details facts', () => {
  it('leaves out a content type and version the node did not give', async () => {
    headObject.mockResolvedValueOnce({})
    const { root } = await mount('general')
    expect(content(root)).not.toContain('Content type')
    expect(content(root)).not.toContain('Current version')
    expect(content(root)).not.toContain('unknown')
  })

  it('labels a pinned older version as selected, not current', async () => {
    const { root } = await mount('general', { versionId: '01J000000000000000000PIN0' })
    expect(content(root)).toContain('Selected version')
    expect(content(root)).not.toContain('Current version')
  })
})

describe('file details identifiers', () => {
  const links = (root: Parameters<typeof content>[0]) =>
    nodes(root).filter((node) => node.tag === 'a' && node.props.href).map((node) => `${content(node)} ${node.props.href}`)

  it('shows the file, record and dataset identifiers the origin names, as links where they resolve', async () => {
    originAnswer.value = {
      content_id: 'https://w3id.org/aruna/data/abc',
      identifiers: [{ name: 'RefSeq assembly', value: 'GCF_000005845.2', url: 'https://www.ncbi.nlm.nih.gov/assembly/GCF_000005845.2', target: 'key' }],
      bucket_metadata: { database: true, dataset: 'doc-1' },
      description: { identifiers: [{ name: 'DOI', value: '10.5281/zenodo.4247252', url: '' }, { name: 'Accession', value: 'PRJNA1', url: '' }] },
    }
    const { root } = await mount('general')
    originAnswer.value = null
    const text = content(root)

    expect(text).toContain('Identifiers')
    expect(text).toContain('Record')
    expect(text).toContain('Dataset')
    expect(links(root)).toEqual([
      'https://w3id.org/aruna/data/abc https://w3id.org/aruna/data/abc',
      'GCF_000005845.2 https://www.ncbi.nlm.nih.gov/assembly/GCF_000005845.2',
      '10.5281/zenodo.4247252 https://doi.org/10.5281/zenodo.4247252',
    ])
    expect(element(root, (node) => node.props['data-copy'] === 'PRJNA1')).toBeTruthy()
    expect(element(root, (node) => node.props['data-to'] === JSON.stringify({ name: 'dataset', params: { id: 'doc-1' } }))).toBeTruthy()
  })

  it('shows no identifier rows while the origin is unknown', async () => {
    const text = content((await mount('general')).root)

    expect(text).not.toContain('Identifiers')
    expect(text).not.toContain('Record')
  })
})

describe('file details public access', () => {
  it('shows the state and opens the public access dialog', async () => {
    filePublic.value = false
    const { root } = await mount('general')
    expect(content(root)).toContain('Group only')
    expect(content(root)).not.toContain('public access dialog')

    expect(nodes(root).some((node) => String(node.props['data-copy'] ?? '').startsWith('https://'))).toBe(false)

    await click(button(root, 'Manage access'))

    expect(content(root)).toContain('public access dialog')
  })

  it('names a public file', async () => {
    filePublic.value = true
    try {
      const { root } = await mount('general')
      expect(content(root)).toContain('Public')
      expect(content(root)).toContain('Manage access')
      const copy = element(root, (node) => String(node.props['data-copy'] ?? '').startsWith('https://'))
      expect(copy.props['data-copy']).toBe('https://s3.node-1.example/reef-survey/raw/reads.fastq')
      expect(content(root)).toContain('https://s3.node-1.example/reef-survey/raw/reads.fastq')
    } finally {
      filePublic.value = false
    }
  })

  it('shows neither public nor group only before the roles are known', async () => {
    accessDetail.value = null
    accessLoading.value = true
    try {
      const { root } = await mount('general')
      expect(element(root, (node) => node.props.label === 'Checking public access')).toBeTruthy()
      expect(content(root)).not.toContain('Group only')

      accessLoading.value = false
      const failed = content((await mount('general')).root)
      expect(failed).toContain('Unknown')
      expect(failed).not.toContain('Group only')
    } finally {
      accessDetail.value = { group_id: 'g-1' }
      accessLoading.value = false
    }
  })

  it('has no public access row without a group', async () => {
    const { root } = await mount('general', { groupId: null })
    expect(content(root)).not.toContain('Public access')
  })
})

describe('folder details', () => {
  it('shows only the general details of a folder and the metadata of its marker', async () => {
    headObject.mockClear()
    loadReferences.mockClear()
    headObject.mockResolvedValueOnce({ metadata: { taxid: '511145', 'aruna-search-text': 'organism_name' } })
    const { root } = await mount('general', { objectKey: 'raw/', name: 'raw/', folder: true })
    await flush()

    expect(content(root)).toContain('Folder')
    expect(content(root)).toContain('raw/')
    expect(content(root)).not.toContain('Versions')
    expect(content(root)).not.toContain('Preview')
    expect(content(root)).not.toContain('Current version')
    expect(content(root)).not.toContain('referencing datasets')
    expect(content(root)).toContain('Manage access')
    expect(headObject).toHaveBeenCalledWith(expect.any(String), 'raw/', null)
    expect(content(root)).toContain('taxid')
    expect(content(root)).toContain('511145')
    expect(content(root)).not.toContain('aruna-search-text')
    expect(loadReferences).not.toHaveBeenCalled()
  })
})

describe('file details shared state and syncs', () => {
  it('uses the view state it is given, so the list badges follow a change', async () => {
    filePublic.value = false
    const shared = { isPublic: () => true, groupName: ref('Reef lab'), detail: ref({}), loading: ref(false) }
    const { root } = await mount('general', { access: shared })

    expect(content(root)).toContain('Public')
    expect(nodes(root).some((node) => String(node.props['data-copy'] ?? '').startsWith('https://'))).toBe(true)
  })

  it('lists the syncs that cover the key and links to their settings', async () => {
    const relationship = {
      id: 'sync-1',
      source: 'arn:aruna:realm-1:node-1:s3/reef-survey/raw',
      target: 'arn:aruna:realm-1:node-2:s3/reef-mirror/raw',
      state: 'enabled',
    }
    const { root } = await mount('general', {
      nodeId: null,
      syncs: [
        { relationship, direction: 'outgoing' },
        { relationship: { ...relationship, id: 'sync-2', source: 'arn:aruna:realm-1:node-3:s3/archive' }, direction: 'incoming' },
      ],
    })

    const text = content(root)
    expect(text).toContain('Sync')
    expect(text).toContain('To')
    expect(text).toContain('reef-mirror/raw')
    expect(text).toContain('From')
    expect(text).toContain('archive')
    expect(text).toContain('enabled')
    const link = element(root, (node) => node.tag === 'a' && content(node) === 'Manage syncs')
    expect(JSON.parse(String(link.props['data-to']))).toEqual({
      name: 'bucket-storage',
      params: { bucketId: 'reef-survey' },
      query: { tab: 'transfers', group: 'g-1' },
    })
  })

  it('has no sync section without a covering sync', async () => {
    const { root } = await mount('general')
    expect(content(root)).not.toContain('Manage syncs')
  })
})

describe('file details table tab', () => {
  it('reads a tabular file on the node that holds the bucket', async () => {
    const { root } = await mount('table', { objectKey: 'runs/samples.csv.gz', name: 'samples.csv.gz', nodeId: 'node-2' })

    expect(nodes(root).some((node) => node.tag === 'button' && content(node) === 'Table')).toBe(true)
    expect(content(root)).toContain('table of reef-survey/runs/samples.csv.gz on node-2, read')
    // Every part of the table comes from the version shown, also after somebody replaced the file.
    expect(nodes(root).some((node) => node.props?.['data-table-version'] === '01J000000000000000000HEAD')).toBe(true)
  })

  it('offers no table tab for another file and opens its general details instead', async () => {
    const { root } = await mount('table', { objectKey: 'raw/reads.fastq' })

    expect(nodes(root).some((node) => node.tag === 'button' && content(node) === 'Table')).toBe(false)
    expect(content(root)).not.toContain('table of')
    expect(content(root)).toContain('referencing datasets')
  })
})
