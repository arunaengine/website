import { defineComponent, h, reactive, ref, shallowRef } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Rows from '../files/rows'
import * as FormatCount from '@/lib/formatCount'
import * as Utils from '@/lib/utils'
import { click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'

const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
// The pager shows its page and moves to the next one.
const Pager = defineComponent({
  props: { page: Number, total: Number },
  emits: ['update:page'],
  setup: (props, { emit }) => () => h('nav', { 'data-pager': props.total }, [`Page ${props.page}`, h('button', { onClick: () => emit('update:page', (props.page ?? 1) + 1) }, 'Next page')]),
})

// Twelve linked folders of one bucket; opening one lists two files below it.
const links = ref(Array.from({ length: 12 }, (_, index) => ({ nodeId: 'n2', groupId: 'g1', bucket: 'raw', key: `run${String(index).padStart(2, '0')}/`, collection: null })))
const branches = shallowRef(new Map<string, unknown>())
const read = vi.fn(async (id: string, at: { prefix: string }) => {
  branches.value = new Map(branches.value).set(id, { state: 'ready', folders: [], files: [{ key: `${at.prefix}a.fastq`, size: 1 }, { key: `${at.prefix}b.fastq`, size: 2 }], cursor: null, reading: false })
})

const subtitle = ref<string | null>(null)
const fallback = ref<string | null>(null)
const header = ref<Array<{ label: string }>>([])
const buckets = ref<Array<{ bucket: string; node_id: string; group_id: string }>>([])
const add = vi.fn(() => ({ added: 1, already: 0 }))

vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
const FilesWindow = compileClientComponent(new URL('./FilesWindow.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/preview/PreviewPane.vue': moduleDefault(Empty),
  'vue-router': { RouterLink: Slotted('a') },
  '@/components/ui/IconTile.vue': moduleDefault(Empty),
  '@/composables/useAllBuckets': { useAllBuckets: () => ({ hits: buckets, loading: ref(false), error: ref(null) }) },
  '../measure': { naturalHeight: () => null },
  '@/components/ui/EmptyHint.vue': moduleDefault(Slotted('div')),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  ...Object.fromEntries(['Dialog', 'DialogContent', 'DialogFooter', 'DialogHeader', 'DialogTitle', 'DropdownMenu', 'DropdownMenuContent', 'DropdownMenuItem', 'DropdownMenuTrigger', 'Notice', 'Spinner', 'Input', 'IconButton']
    .map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Slotted('div'))])),
  '@/components/ui/ListPager.vue': moduleDefault(Pager),
  '@/composables/useAruna': { useAruna: () => ({ userInfo: ref(null) }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => `Node ${id}` }) },
  '@/composables/useS3': { s3ErrorMessage: String, useS3: () => ({ canWrite: () => false }) },
  '@/lib/groupAdmin': { ownRolesWrite: () => false },
  '@/lib/formatCount': FormatCount,
  '@/lib/poll': { onWake: () => () => {} },
  '@/lib/utils': Utils,
  '../files/AddDialog.vue': moduleDefault(Empty),
  '../files/UploadDialog.vue': moduleDefault(Empty),
  '../files/reads': {
    useBranches: () => ({ branches, read, reset: vi.fn() }),
    useFolder: () => ({ listing: ref(null), state: ref({ state: 'idle' }), load: vi.fn(), starts: ref('') }),
    useLinkStates: () => ({ states: ref(new Map()), reload: vi.fn() }),
  },
  '../files/rows': Rows,
  '../frame': {
    useDeskWindow: () => ({ spec: ref({ settings: {} }), setSettings: vi.fn(), groupId: ref('g1'), subtitle, fallback, icon: ref(null), header, menu: ref([]), natural: ref(null), focused: ref(false) }),
  },
  '../myfiles': {
    linkId: (link: { nodeId: string; bucket: string; key: string }) => `${link.nodeId}|${link.bucket}|${link.key}`,
    useMyFiles: () => ({ add, links, collections: ref([]), ready: ref(true), unreadable: ref(false), status: reactive({ state: 'saved' }), refresh: vi.fn() }),
  },
  '../selection': { useDeskSelection: () => ({ set: vi.fn(), files: ref([]) }) },
})

const rowNames = (root: HostNode) => nodes(root).filter((node) => node.tag === 'tr' && node.props['data-files-row']).map((node) => node.props['data-files-row'])
const expander = (root: HostNode, label: string) => nodes(root).find((node) => node.props['aria-label'] === label)!

describe('My files in the Desk', () => {
  it('offers the buckets of the group before anything is linked', async () => {
    const kept = links.value
    links.value = []
    buckets.value = [{ bucket: 'reef-raw', node_id: 'n2', group_id: 'g1' }]
    const { root } = await mountApp(FilesWindow)
    await flush()
    expect(content(root)).toContain('reef-raw')
    expect(content(root)).toContain('Node n2')
    expect(header.value.map((action) => action.label)).toEqual(['Add files'])
    await click(nodes(root).find((node) => node.props.label === 'Pin reef-raw to My files')!)
    expect(add).toHaveBeenCalledWith([{ nodeId: 'n2', groupId: 'g1', bucket: 'reef-raw', key: '' }], null)
    links.value = kept
    buckets.value = []
  })

  it('opens a folder in place with its chevron, closes it again and pages the rows', async () => {
    const { root } = await mountApp(FilesWindow)
    await flush()
    expect(rowNames(root)).toHaveLength(10)
    expect(content(root)).toContain('Page 1')

    await click(expander(root, 'Expand run00/'))
    await flush()
    expect(read).toHaveBeenCalledWith('n2|raw|run00/', { nodeId: 'n2', bucket: 'raw', prefix: 'run00/' })
    expect(expander(root, 'Collapse run00/').props['aria-expanded']).toBe(true)
    expect(rowNames(root).slice(0, 3)).toEqual(['run00/', 'a.fastq', 'b.fastq'])
    expect(nodes(root).find((node) => node.props['data-files-row'] === 'a.fastq')!.props['data-files-depth']).toBe(1)

    await click(expander(root, 'Collapse run00/'))
    await flush()
    expect(rowNames(root)).not.toContain('a.fastq')

    await click(nodes(root).find((node) => node.tag === 'button' && content(node) === 'Next page')!)
    await flush()
    expect(rowNames(root)).toEqual(['run10/', 'run11/'])
  })

  it('keeps every row of a page with an opened folder in a list that scrolls, and counts them all', async () => {
    const { root } = await mountApp(FilesWindow)
    await flush()
    expect(subtitle.value).toBe('My files, 12 items')

    await click(expander(root, 'Expand run01/'))
    await flush()
    expect(rowNames(root)).toHaveLength(10)
    expect(subtitle.value).toBe('My files, 14 items')
    const list = nodes(root).find((node) => node.props['data-files-list'] !== undefined)!
    expect(String(list.props.class)).toContain('overflow-y-auto')
    expect(nodes(list).filter((node) => node.tag === 'tr' && node.props['data-files-row'])).toHaveLength(10)
  })
})
