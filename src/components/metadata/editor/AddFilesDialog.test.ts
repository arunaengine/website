import * as DataEntities from '@/lib/dataEntities'
import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  button,
  click,
  compileClientComponent,
  content,
  element,
  flush,
  moduleDefault,
  mountApp,
  nodes,
  typeValue,
} from '@/test/clientRender'
import { ApiError } from '@/lib/api'
import * as Editor from '@/lib/crate/editor'
import * as References from '@/lib/crate/references'
import * as ContentIdentity from '@/lib/contentIdentity'
import * as LinkedPart from '@/lib/linkedPart'
import * as Uri from '@/lib/profiles/uri'
import * as Utils from '@/lib/utils'
import { exactBuckets } from '@/composables/useBucketCount'
import * as Workspaces from '@/lib/workspaces'

// The identity of a picked object is decided once, in dataIdentity; here it is
// pinned to the two forms it answers with.
const BLAKE3 = 'a'.repeat(64)
let resolvable = true
let bucketNames = ['reads']
// Buckets the search lists on other nodes and devices, beside this node's `bucketNames`.
let otherHits: Array<{ bucket: string; node_id: string }> = []
const headObject = vi.fn()
const referenceForNode = vi.fn(async (nodeId: string, groupId: string) => ({ nodeId, groupId, accessKeyId: 'k-2' }))
const getGroup = vi.fn()
const getStorageLocation = vi.fn()
const getFileOrigin = vi.fn()
const getFilePartOf = vi.fn()
const getBucketDistribution = vi.fn()
const getPartTarget = vi.fn()

interface QueuedUpload {
  session?: unknown
  id: number
  bucket: string
  key: string
  name: string
  size: number
  state: string
  progress: number
}

const items = ref<QueuedUpload[]>([])
let counter = 0
const enqueue = vi.fn((files: Array<{ name: string; size: number }>, target: { bucket: string; prefix: string }) => {
  for (const file of files) {
    items.value = [...items.value, {
      id: ++counter,
      bucket: target.bucket,
      key: `${target.prefix}${file.name}`,
      name: file.name,
      size: file.size,
      state: 'uploading',
      progress: 0,
    }]
  }
})

const Passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const ButtonStub = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
const EmptyStub = defineComponent(() => () => null)
const InputStub = defineComponent({
  props: { modelValue: { type: [String, Number], default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', {
    ...attrs,
    value: props.modelValue,
    onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value),
  }),
})
// The node the browser says holds the picked bucket, and whether it listed every node.
let browserNode: string | null = null
const browserEveryNode: boolean[] = []
const BrowserStub = defineComponent({
  props: { allNodes: Boolean, nodeId: { type: String, default: null } },
  emits: ['add'],
  setup: (props, { emit }) => () => (browserEveryNode.push(props.allNodes), h('button', {
    onClick: () => emit('add', {
      bucket: 'reads',
      nodeId: props.nodeId ?? browserNode,
      objects: [{ key: 'raw/one.csv', name: 'one.csv', size: 2048 }],
      folders: [{ prefix: 'raw/nested/', name: 'nested' }],
    }),
  }, 'Pick objects')),
})
const UploadStub = defineComponent({
  emits: ['add'],
  setup: (_, { emit }) => () => h('button', {
    onClick: () => emit('add', [{ name: 'two.json', size: 64 }]),
  }, 'Pick files'),
})

// The real tab beside the stub's shortcut. The test says when a dropped folder has been walked.
let walked: (files: unknown[]) => void = () => {}
const UploadTab = compileClientComponent(new URL('../../data/add/UploadTab.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => EmptyStub }),
  '@/components/ui/IconTile.vue': moduleDefault(EmptyStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(EmptyStub),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(EmptyStub),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(EmptyStub),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(EmptyStub),
  '@/lib/connectivity': { OFFLINE_WRITE_HINT: 'offline', useConnectivity: () => ({ writesDisabled: ref(false) }) },
  '@/lib/upload/dropEntries': { collectDropFiles: () => new Promise((resolve) => (walked = resolve)) },
  '@/lib/upload/pickers': { pickersSupported: () => false },
})

// The source select as one button per option; other selects render nothing.
const SelectStub = defineComponent({
  props: { options: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => attrs['aria-label'] === 'Source'
    ? h('div', (props.options as Array<{ value: string; label: string }>).map((option) =>
      h('button', { onClick: () => emit('update:modelValue', option.value) }, `Source ${option.label}`)))
    : null,
})
const AddFilesDialog = compileClientComponent(new URL('./AddFilesDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => EmptyStub }),
  '@/components/ui/Dialog.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogFooter.vue': moduleDefault(Passthrough),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(defineComponent({
    props: { open: Boolean, confirmLabel: String },
    emits: ['confirm', 'update:open'],
    setup: (props, { emit }) => () => props.open ? h('button', { onClick: () => emit('confirm') }, props.confirmLabel) : null,
  })),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/Progress.vue': moduleDefault(EmptyStub),
  '@/components/ui/Spinner.vue': moduleDefault(EmptyStub),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/data/ObjectBrowserPanel.vue': moduleDefault(BrowserStub),
  '@/components/data/add/UploadTab.vue': moduleDefault(defineComponent((_, { attrs }) => () => [h(UploadStub, attrs), h(UploadTab, attrs)])),
  '@/components/data/add/DatabasesTab.vue': moduleDefault(defineComponent({
    emits: ['choose'],
    setup: (_, { emit }) => () => h('button', { onClick: () => emit('choose', 'reads', 'node-2', 'group-9') }, 'Choose a database'),
  })),
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({ isLocalNode: (id: string) => id === 'node-1', isTarget: (id: string) => id !== 'device-1' }),
  },
  '@/composables/useBucketCount': { exactBuckets },
  '@/lib/workspaces': Workspaces,
  // The bucket field as its chosen name or one choice of a bucket on node-3.
  '@/components/compute/workflows/BucketField.vue': moduleDefault(defineComponent({
    props: { modelValue: String },
    emits: ['update:modelValue', 'choose'],
    setup: (props, { emit }) => () => props.modelValue
      ? h('span', `Upload bucket ${props.modelValue}`)
      : h('button', { onClick: () => { emit('update:modelValue', 'lab'); emit('choose', { bucket: 'lab', nodeId: 'node-3', groupId: 'group-1' }) } }, 'Choose lab on node-3'),
  })),
  '@/components/metadata/SubcratePickerDialog.vue': moduleDefault(EmptyStub),
  '@/composables/useAruna': {
    useAruna: () => ({
      apiBaseUrl: ref('https://api.example.test'),
      authToken: ref('token'),
      nodeInfo: ref({ node: { realm_id: 'realm-1', peer_id: 'node-1' } }),
      getGroup,
      getFileOrigin,
      getFilePartOf,
      getBucketDistribution,
      getPartTarget,
      searchBuckets: async () => ({
        hits: [...bucketNames.map((bucket) => ({ bucket, node_id: 'node-1' })), ...otherHits].map((hit) => ({ ...hit, group_id: 'group-1' })),
      }),
    }),
  },
  '@/composables/useS3': {
    useS3: () => ({
      activeContext: ref({ groupId: 'group-1' }),
      headObject,
      referenceForNode,
    }),
    s3ErrorMessage: (error: unknown) => String(error),
  },
  '@/composables/useUploadQueue': { useUploadQueue: () => ({ items, enqueue }) },
  '@/lib/contentIdentity': ContentIdentity,
  '@/lib/crate/dataIdentity': {
    objectLocation: (bucket: string, key: string) => `s3://${bucket}/${key}`,
    dataEntityIdentity: async (bucket: string, key: string, _options: unknown, versionId?: string | null) => {
      const location = `s3://${bucket}/${key}${versionId ? `?versionId=${versionId}` : ''}`
      return { id: resolvable ? `https://w3id.org/aruna/data/${BLAKE3}` : location, contentUrl: location }
    },
  },
  '@/lib/api': { ApiError, getStorageLocation },
  '@/lib/linkedPart': LinkedPart,
  '@/lib/crate/references': References,
  '@/lib/crate/editor': Editor,
  '@/lib/dataEntities': DataEntities,
  '@/lib/profiles/uri': Uri,
  '@/lib/utils': Utils,
})

const ROOT_TARGET = { entityId: './', property: 'hasPart' }

async function source(root: Parameters<typeof button>[0], label: string) {
  await click(button(root, `Source ${label}`))
}

function mount(updates: Editor.CrateDraft[], props: Record<string, unknown> = {}) {
  return mountApp(AddFilesDialog, {
    props: {
      open: true,
      draft: Editor.newDraft(),
      target: ROOT_TARGET,
      groupId: 'group-1',
      onUpdate: (next: Editor.CrateDraft) => updates.push(next),
      ...props,
    },
  })
}

// The editor drops the dialog once it closes, so a part that comes later is lost.
async function mountHosted(updates: Editor.CrateDraft[]) {
  const open = ref(true)
  const Host = defineComponent(() => () => open.value
    ? h(AddFilesDialog, {
        open: true,
        draft: Editor.newDraft(),
        target: ROOT_TARGET,
        groupId: 'group-1',
        onUpdate: (next: Editor.CrateDraft) => updates.push(next),
        'onUpdate:open': (value: boolean) => (open.value = value),
      })
    : null)
  return { ...(await mountApp(Host)), open }
}

beforeEach(() => {
  items.value = []
  counter = 0
  resolvable = true
  bucketNames = ['reads']
  browserNode = null
  otherHits = []
  headObject.mockReset().mockResolvedValue({ versionId: '01VERSION', metadata: {} })
  referenceForNode.mockClear()
  browserEveryNode.length = 0
  enqueue.mockClear()
  getGroup.mockReset().mockResolvedValue({ dataset_location: { bucket: 'reads', prefix: '' } })
  getStorageLocation.mockReset()
  getFileOrigin.mockReset().mockRejectedValue(new ApiError(404, 'not found'))
  getFilePartOf.mockReset().mockRejectedValue(new ApiError(404, 'not found'))
  getBucketDistribution.mockReset().mockRejectedValue(new ApiError(404, 'not found'))
  getPartTarget.mockReset().mockResolvedValue({ id: NESTED, bucket: 'reads', prefix: 'raw/nested/', node_id: 'node-1', held_here: true })
})

const NESTED = 'arn:aruna:realm-1:node-1:s3/reads/raw/nested/'

describe('AddFilesDialog', () => {
  it('shows only the pane of the chosen source', async () => {
    const mounted = await mount([])

    expect(content(mounted.root)).toContain('A folder is added as one part')
    expect(() => element(mounted.root, (node) => node.props['aria-label'] === 'External URL')).toThrow()
    await source(mounted.root, 'External URL')
    expect(element(mounted.root, (node) => node.props['aria-label'] === 'External URL')).toBeTruthy()
    expect(content(mounted.root)).not.toContain('A folder is added as one part')
    mounted.app.unmount()
  })

  it('names a picked object by its content and its place by contentUrl', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)

    await click(button(mounted.root, 'Pick objects'))
    await flush()

    const file = Editor.findEntity(updates[0], `https://w3id.org/aruna/data/${BLAKE3}`)
    expect(file).toMatchObject({
      types: ['File'],
      properties: {
        name: [{ value: 'one.csv' }],
        contentUrl: [
          { value: 's3://reads/raw/one.csv?versionId=01VERSION' },
          { value: 'https://w3id.org/aruna/data/arn:aruna:realm-1:node-1:s3/reads/raw/one.csv@01VERSION' },
        ],
        encodingFormat: [{ value: 'text/csv' }],
        contentSize: [{ value: '2048' }],
      },
    })
    // A picked prefix has no content of its own, so it keeps its location.
    expect(Editor.findEntity(updates[0], NESTED)?.types).toEqual(['Dataset'])
    expect([...Editor.partIds(updates[0])]).toEqual([
      `https://w3id.org/aruna/data/${BLAKE3}`,
      NESTED,
    ])
    mounted.app.unmount()
  })

  it('adds the origin of the picked version and names other datasets only when the user confirms', async () => {
    getFileOrigin.mockResolvedValue({ projection: [{ property: 'isBasedOn', id: 'https://example.org/src/one.csv' }, { property: 'CreateAction', run_id: 'run1' }] })
    getFilePartOf.mockResolvedValue({
      datasets: [
        { document_id: 'd9', graph_iri: 'https://w3id.org/aruna/d9', part_ids: [] },
        { document_id: 'd1', graph_iri: 'https://w3id.org/aruna/d1', part_ids: [] },
      ],
      more: false,
      complete: true,
    })
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates, { draft: { ...Editor.newDraft(), documentId: 'd1' } })

    await click(button(mounted.root, 'Pick objects'))
    await flush()

    // The origin is read for the same version that names the content.
    expect(getFileOrigin).toHaveBeenCalledWith('reads', { key: 'raw/one.csv', version_id: '01VERSION' })
    const file = Editor.findEntity(updates[0], `https://w3id.org/aruna/data/${BLAKE3}`)
    expect(file?.properties.isBasedOn).toEqual([{ kind: 'reference', value: 'https://example.org/src/one.csv' }])
    expect(Editor.findEntity(updates[0], '#run-run1')?.properties.result).toEqual([{ kind: 'reference', value: `https://w3id.org/aruna/data/${BLAKE3}` }])
    // Another dataset may be private, so it is not named without the user.
    expect(file?.properties.isPartOf).toBeUndefined()
    expect(content(mounted.root)).toContain('1 added file is part of other datasets.')

    await mounted.app.unmount()
    const confirmed: Editor.CrateDraft[] = []
    const again = await mount(confirmed, { draft: { ...updates[0], documentId: 'd1' } })
    await click(button(again.root, 'Pick objects'))
    await flush()
    await click(button(again.root, 'Name the other datasets'))
    // The dataset being edited is not named as one the file is part of.
    const named = Editor.findEntity(confirmed.at(-1)!, `https://w3id.org/aruna/data/${BLAKE3}`)
    expect(named?.properties.isPartOf).toEqual([{ kind: 'reference', value: 'https://w3id.org/aruna/d9' }])
    again.app.unmount()
  })

  it('writes the global id and the database identifiers of the picked version', async () => {
    const global = 'https://w3id.org/aruna/data/realm-1/01K8Y2B6D8F0H2K4M6P8R0T2V4'
    const url = 'https://www.ebi.ac.uk/biosamples/samples/SAMN1'
    getFileOrigin.mockResolvedValue({
      projection: [],
      global_id: global,
      identifiers: [{ name: 'BioSample', value: 'SAMN1', url, target: 'key' }],
    })
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)
    await click(button(mounted.root, 'Pick objects'))
    await flush()

    const file = Editor.findEntity(updates[0], `https://w3id.org/aruna/data/${BLAKE3}`)
    expect(file?.properties.contentUrl?.map((value) => value.value)).toEqual(['s3://reads/raw/one.csv?versionId=01VERSION', global])
    const link = file?.properties.identifier?.[0]?.value ?? ''
    expect(Editor.findEntity(updates[0], link)?.properties.url?.[0].value).toBe(url)
    mounted.app.unmount()
  })

  it('offers the node address of a copy source and names it only when the user confirms', async () => {
    const source = 'https://w3id.org/aruna/data/arn:aruna:realm-1:node-2:s3/lab/raw/one.csv@01K8Y2B6D8F0H2K4M6P8R0T2V4'
    getFileOrigin.mockResolvedValue({ projection: [{ property: 'isBasedOn', id: source }] })
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)

    await click(button(mounted.root, 'Pick objects'))
    await flush()

    const id = `https://w3id.org/aruna/data/${BLAKE3}`
    expect(Editor.findEntity(updates[0], id)?.properties.isBasedOn).toBeUndefined()
    expect(content(mounted.root)).toContain('1 added file was copied from files in other buckets.')

    await mounted.app.unmount()
    const confirmed: Editor.CrateDraft[] = []
    const again = await mount(confirmed, { draft: updates[0] })
    await click(button(again.root, 'Pick objects'))
    await flush()
    await click(button(again.root, 'Name the sources'))
    expect(Editor.findEntity(confirmed.at(-1)!, id)?.properties.isBasedOn).toEqual([{ kind: 'reference', value: source }])
    again.app.unmount()
  })

  it('says when the origin or the datasets of a file could not be read', async () => {
    getFileOrigin.mockRejectedValue(new ApiError(503, 'busy'))
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)

    await click(button(mounted.root, 'Pick objects'))
    await flush()

    expect(updates).toHaveLength(1)
    expect(content(mounted.root)).toContain('could not be read. They were added without them.')
    mounted.app.unmount()
  })

  it('adds files of a database on another node with that node in their ids', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)
    await source(mounted.root, 'From a database')

    await click(button(mounted.root, 'Choose a database'))
    expect(content(mounted.root)).toContain('Choose another database')
    const pickers = nodes(mounted.root).filter((node) => node.tag === 'button' && content(node).trim() === 'Pick objects')
    await click(pickers[pickers.length - 1])
    await flush()

    expect(getFileOrigin).not.toHaveBeenCalled()
    expect(Editor.findEntity(updates[0], 'arn:aruna:realm-1:node-2:s3/reads/raw/nested/')?.types).toEqual(['Dataset'])
    expect(content(mounted.root)).toContain('Files of a bucket on another node were added without their origin and datasets.')
    mounted.app.unmount()
  })

  it('lists the buckets of every node and keeps the node of a picked one', async () => {
    browserNode = 'node-2'
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)

    expect(browserEveryNode.at(-1)).toBe(true)
    await click(button(mounted.root, 'Pick objects'))
    await flush()

    expect(getFileOrigin).not.toHaveBeenCalled()
    expect(Editor.findEntity(updates[0], 'arn:aruna:realm-1:node-2:s3/reads/raw/nested/')?.types).toEqual(['Dataset'])
    mounted.app.unmount()
  })

  it('names a folder of a bucket stored on more nodes by its set', async () => {
    getBucketDistribution.mockResolvedValue({ set_id: '01SET' })
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)

    await click(button(mounted.root, 'Pick objects'))
    await flush()

    const id = LinkedPart.partId({ realmId: 'realm-1', nodeId: 'node-1', bucket: 'reads', prefix: 'raw/nested/', setId: '01SET' })
    expect(Editor.findEntity(updates[0], id)?.types).toEqual(['Dataset'])
    expect(Editor.findEntity(updates[0], id)?.properties.contentUrl).toMatchObject([{ value: 's3://reads/raw/nested/' }])
    mounted.app.unmount()
  })

  it('keeps the location as the name of a folder when the node cannot say what the bucket is', async () => {
    getBucketDistribution.mockRejectedValue(new ApiError(503, 'busy'))
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)

    await click(button(mounted.root, 'Pick objects'))
    await flush()

    expect(Editor.findEntity(updates[0], 's3://reads/raw/nested/')?.types).toEqual(['Dataset'])
    expect(content(mounted.root)).toContain('keep their location as their name')
    mounted.app.unmount()
  })

  it('names a folder by this node only when the node confirms the bucket is ordinary', async () => {
    getPartTarget.mockResolvedValue({ id: NESTED, bucket: 'reads', prefix: 'raw/nested/', node_id: 'node-1', held_here: false })
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)

    await click(button(mounted.root, 'Pick objects'))
    await flush()

    expect(getPartTarget).toHaveBeenCalledWith(NESTED)
    expect(Editor.findEntity(updates[0], NESTED)).toBeUndefined()
    expect(Editor.findEntity(updates[0], 's3://reads/raw/nested/')?.types).toEqual(['Dataset'])
    mounted.app.unmount()
  })

  it('falls back to the location when the node cannot name the content', async () => {
    const updates: Editor.CrateDraft[] = []
    resolvable = false
    const mounted = await mount(updates)

    await click(button(mounted.root, 'Pick objects'))
    await flush()

    expect(Editor.findEntity(updates[0], 's3://reads/raw/one.csv?versionId=01VERSION')?.types).toEqual(['File'])
    mounted.app.unmount()
  })

  it('adds the part to the entity that asked for it', async () => {
    const updates: Editor.CrateDraft[] = []
    const draft = References.addFilePart(Editor.newDraft(), {
      id: 's3://reads/raw/',
      name: 'raw',
      type: 'Dataset',
    })
    const mounted = await mount(updates, {
      draft,
      target: { entityId: 's3://reads/raw/', property: 'hasPart' },
    })

    await click(button(mounted.root, 'Pick objects'))
    await flush()

    expect(Editor.findEntity(updates[0], 's3://reads/raw/')?.properties.hasPart).toEqual([
      { kind: 'reference', value: `https://w3id.org/aruna/data/${BLAKE3}` },
      { kind: 'reference', value: NESTED },
    ])
    expect(Editor.findEntity(updates[0], './')?.properties.hasPart).toEqual([
      { kind: 'reference', value: 's3://reads/raw/' },
    ])
    mounted.app.unmount()
  })

  it('links something already in the dataset without copying it', async () => {
    const updates: Editor.CrateDraft[] = []
    const draft = Editor.addEntity(Editor.newDraft(), {
      type: 'File',
      id: 's3://reads/stray.csv',
      name: 'stray.csv',
    }).draft
    const mounted = await mount(updates, { draft })
    await source(mounted.root, 'Already in this dataset')

    await click(button(mounted.root, 'stray.csv'))

    expect(updates[0].entities).toHaveLength(2)
    expect(Editor.findEntity(updates[0], './')?.properties.hasPart).toEqual([
      { kind: 'reference', value: 's3://reads/stray.csv' },
    ])
    mounted.app.unmount()
  })

  it('does not offer people or organizations as files to attach', async () => {
    let draft = Editor.newDraft()
    for (const [type, id, name] of [
      ['Person', '#person', 'Ada Lovelace'],
      ['Organization', '#organization', 'Example Institute'],
      ['File', 's3://reads/file.csv', 'file.csv'],
      ['Dataset', 's3://reads/folder/', 'Folder'],
      ['https://schema.org/ImageObject', 's3://reads/image.png', 'image.png'],
      ['AudioObject', 's3://reads/audio.ogg', 'audio.ogg'],
      ['VideoObject', 's3://reads/video.mp4', 'video.mp4'],
    ]) {
      draft = Editor.addEntity(draft, { type, id, name }).draft
    }
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates, { draft })
    await source(mounted.root, 'Already in this dataset')
    expect(content(mounted.root)).not.toContain('Ada Lovelace')
    expect(content(mounted.root)).not.toContain('Example Institute')
    expect(content(mounted.root)).toContain('file.csv')
    expect(content(mounted.root)).toContain('Folder')
    expect(content(mounted.root)).toContain('image.png')
    expect(content(mounted.root)).toContain('audio.ogg')
    expect(content(mounted.root)).toContain('video.mp4')
    await click(button(mounted.root, 'file.csv'))
    expect(Editor.findEntity(updates[0], '#person')?.types).toEqual(['Person'])
    expect(Editor.findEntity(updates[0], './')?.properties.hasPart).toEqual([
      { kind: 'reference', value: 's3://reads/file.csv' },
    ])
    mounted.app.unmount()
  })

  it('records a file that lives outside this node by its address', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)
    await source(mounted.root, 'External URL')
    const url = element(mounted.root, (node) => node.props['aria-label'] === 'External URL')

    await typeValue(url, 'https://example.org/reads.fastq.gz')
    await click(button(mounted.root, 'Add file'))

    expect(Editor.findEntity(updates[0], 'https://example.org/reads.fastq.gz')).toMatchObject({
      types: ['File'],
      properties: { name: [{ value: 'https://example.org/reads.fastq.gz' }] },
    })
    mounted.app.unmount()
  })

  it('references an upload only once the node holds it', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)
    await source(mounted.root, 'Upload to a bucket')
    await flush()

    await click(button(mounted.root, 'Pick files'))
    expect(enqueue).toHaveBeenCalledWith(
      [{ name: 'two.json', size: 64 }],
      { bucket: 'reads', prefix: '', groupId: 'group-1' },
    )
    expect(updates).toHaveLength(0)

    const session = { nodeId: 'node-1', groupId: 'group-1', accessKeyId: 'k-1' }
    items.value = items.value.map((item) => ({ ...item, state: 'done', session }))
    await vi.waitFor(() => expect(updates).toHaveLength(1))

    expect(headObject).toHaveBeenCalledWith('reads', 'two.json', null, undefined, session)
    expect(Editor.findEntity(updates[0], `https://w3id.org/aruna/data/${BLAKE3}`)).toMatchObject({
      types: ['File'],
      properties: {
        contentUrl: [
          { value: 's3://reads/two.json?versionId=01VERSION' },
          { value: 'https://w3id.org/aruna/data/arn:aruna:realm-1:node-1:s3/reads/two.json@01VERSION' },
        ],
        encodingFormat: [{ value: 'application/json' }],
        contentSize: [{ value: '64' }],
      },
    })
    mounted.app.unmount()
  })

  it('adds picked files also when Done is pressed while the node still looks them up', async () => {
    let answer: (head: unknown) => void = () => {}
    headObject.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const updates: Editor.CrateDraft[] = []
    const mounted = await mountHosted(updates)

    await click(button(mounted.root, 'Pick objects'))
    await click(button(mounted.root, 'Done'))
    answer({ versionId: '01VERSION', metadata: {} })
    await vi.waitFor(() => expect(updates).toHaveLength(1))

    expect(mounted.open.value).toBe(true)
    await flush()
    await click(button(mounted.root, 'Done'))
    expect(mounted.open.value).toBe(false)
    mounted.app.unmount()
  })

  it('adds an upload also when the dialog is dismissed while it runs', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mountHosted(updates)
    await source(mounted.root, 'Upload to a bucket')
    await flush()
    await click(button(mounted.root, 'Pick files'))

    const dialog = element(mounted.root, (node) => typeof node.props['onUpdate:open'] === 'function')
    ;(dialog.props['onUpdate:open'] as (open: boolean) => void)(false)
    await flush()
    items.value = items.value.map((item) => ({ ...item, state: 'done' }))
    await vi.waitFor(() => expect(updates).toHaveLength(1))
    expect(mounted.open.value).toBe(true)
    mounted.app.unmount()
  })

  it('asks before it closes while a dropped folder is still walked', async () => {
    const mounted = await mountHosted([])
    await source(mounted.root, 'Upload to a bucket')
    await flush()
    const zone = element(mounted.root, (node) => typeof node.props.onDrop === 'function')
    ;(zone.props.onDrop as (event: unknown) => void)({ preventDefault: () => {} })
    await flush()

    await click(button(mounted.root, 'Done'))
    expect(mounted.open.value).toBe(true)
    expect(content(mounted.root)).toContain('Close anyway')
    walked([{ name: 'two.json', size: 64 }])
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1))
    mounted.app.unmount()
  })

  it('leaves files behind only when the user confirms it', async () => {
    const mounted = await mountHosted([])
    await source(mounted.root, 'Upload to a bucket')
    await flush()
    await click(button(mounted.root, 'Pick files'))
    expect(() => button(mounted.root, 'Close anyway')).toThrow()

    await click(button(mounted.root, 'Done'))
    expect(mounted.open.value).toBe(true)
    await click(button(mounted.root, 'Close anyway'))
    expect(mounted.open.value).toBe(false)
    mounted.app.unmount()
  })

  it('uploads to the storage location of the dataset', async () => {
    bucketNames = ['reads', 'lab']
    getStorageLocation.mockResolvedValue({ bucket: 'lab', prefix: 'p/d1/', default: false })
    const mounted = await mount([], { draft: { ...Editor.newDraft(), documentId: 'd1' } })
    await source(mounted.root, 'Upload to a bucket')
    await flush()

    await click(button(mounted.root, 'Pick files'))
    await flush()
    expect(getStorageLocation).toHaveBeenCalledWith('d1', { baseUrl: 'https://api.example.test', token: 'token' })
    // The session of this node is opened too, or the upload would wait for one for ever.
    expect(referenceForNode).toHaveBeenCalledWith(null, 'group-1')
    expect(enqueue).toHaveBeenCalledWith(
      [{ name: 'two.json', size: 64 }],
      { bucket: 'lab', prefix: 'p/d1/', groupId: 'group-1' },
    )
    mounted.app.unmount()
  })

  it('uploads for the group of the dataset, whatever group the data page shows', async () => {
    getGroup.mockResolvedValue({ dataset_location: { bucket: 'lab', prefix: 'projects/' } })
    const mounted = await mount([], { groupId: 'group-2' })
    await source(mounted.root, 'Upload to a bucket')
    await flush()
    await click(button(mounted.root, 'Choose lab on node-3'))
    await click(button(mounted.root, 'Pick files'))
    await flush()
    expect(enqueue).toHaveBeenCalledWith([{ name: 'two.json', size: 64 }], expect.objectContaining({ groupId: 'group-2' }))
    mounted.app.unmount()
  })

  it('uploads to the group default for a new dataset', async () => {
    bucketNames = ['reads', 'lab']
    getGroup.mockResolvedValue({ dataset_location: { bucket: 'lab', prefix: 'projects/' } })
    const mounted = await mount([])
    await source(mounted.root, 'Upload to a bucket')
    await flush()

    await click(button(mounted.root, 'Pick files'))
    expect(getGroup).toHaveBeenCalledWith('group-1')
    expect(enqueue).toHaveBeenCalledWith(
      [{ name: 'two.json', size: 64 }],
      { bucket: 'lab', prefix: 'projects/', groupId: 'group-1' },
    )
    mounted.app.unmount()
  })

  it('uploads to a storage location bucket on another node through that node', async () => {
    otherHits = [{ bucket: 'lab', node_id: 'node-2' }]
    getGroup.mockResolvedValue({ dataset_location: { bucket: 'lab', prefix: 'projects/' } })
    const mounted = await mount([])
    await source(mounted.root, 'Upload to a bucket')
    await flush()

    await click(button(mounted.root, 'Pick files'))
    await flush()
    expect(referenceForNode).toHaveBeenCalledWith('node-2', 'group-1')
    expect(enqueue).toHaveBeenCalledWith(
      [{ name: 'two.json', size: 64 }],
      { bucket: 'lab', prefix: 'projects/', groupId: 'group-1', nodeId: 'node-2' },
    )
    mounted.app.unmount()
  })

  it('offers no bucket of a device for uploads', async () => {
    otherHits = [{ bucket: 'lab', node_id: 'device-1' }]
    getGroup.mockResolvedValue({ dataset_location: { bucket: 'lab', prefix: 'projects/' } })
    const mounted = await mount([])
    await source(mounted.root, 'Upload to a bucket')
    await flush()

    expect(content(mounted.root)).toContain('The storage location bucket lab is not on any node you may read.')
    expect(() => button(mounted.root, 'Pick files')).toThrow()
    mounted.app.unmount()
  })

  it('picks no other bucket when the storage location bucket is not listed', async () => {
    bucketNames = ['reads']
    getGroup.mockResolvedValue({ dataset_location: { bucket: 'lab', prefix: 'projects/' } })
    const mounted = await mount([])
    await source(mounted.root, 'Upload to a bucket')
    await flush()

    expect(content(mounted.root)).toContain('The storage location bucket lab is not on any node you may read.')
    expect(() => button(mounted.root, 'Pick files')).toThrow()
    expect(enqueue).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('asks for a bucket when the storage location is unknown and uploads through the node of the choice', async () => {
    getGroup.mockRejectedValue(new Error('offline'))
    const mounted = await mount([])
    await source(mounted.root, 'Upload to a bucket')
    await flush()

    expect(content(mounted.root)).toContain('Choose a bucket to upload to.')
    expect(() => button(mounted.root, 'Pick files')).toThrow()
    await click(button(mounted.root, 'Choose lab on node-3'))
    await click(button(mounted.root, 'Pick files'))
    await flush()
    expect(referenceForNode).toHaveBeenCalledWith('node-3', 'group-1')
    expect(enqueue).toHaveBeenCalledWith([{ name: 'two.json', size: 64 }], expect.objectContaining({ bucket: 'lab', nodeId: 'node-3' }))
    mounted.app.unmount()
  })
})
