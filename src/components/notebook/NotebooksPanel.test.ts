import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'

const Plain = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('span', attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
const Button = defineComponent({ setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const Link = defineComponent({ props: { to: Object }, setup: (props, { slots }) => () => h('a', { to: props.to }, slots.default?.()) })
const Heading = defineComponent({ setup: (_, { slots }) => () => h('header', slots.actions?.()) })
const Shell = defineComponent({
  props: { state: String, error: String, emptyTitle: String },
  emits: ['retry'],
  setup: (props, { slots, emit }) => () => h('div', { 'data-shell': props.state }, props.state === 'ready'
    ? [slots.default?.(), slots.footer?.()]
    : props.state === 'empty' ? [props.emptyTitle, slots['empty-actions']?.()]
      : props.state === 'error' ? [props.error, h('button', { onClick: () => emit('retry') }, 'Retry')] : []),
})
const Pager = defineComponent({
  props: { page: Number, pageCount: Number },
  emits: ['update:page'],
  setup: (props, { emit }) => () => h('nav', { 'data-pages': props.pageCount, onClick: () => emit('update:page', (props.page ?? 1) + 1) }),
})
const pickers: Array<Record<string, unknown>> = []
const Picker = defineComponent({
  props: { open: Boolean, mode: String, finder: Object },
  emits: ['update:open', 'chosen'],
  setup: (props, { emit }) => () => {
    pickers.push({ ...props })
    return h('dialog', { 'data-picker': props.mode ?? 'open', 'data-open': props.open, onChosen: (value: unknown) => emit('chosen', value) })
  },
})
const naming = { props: null as Record<string, unknown> | null }
const NewDialog = defineComponent({
  props: { open: Boolean, bucket: String, prefix: String, nodeId: String, groupId: String },
  setup: (props) => () => {
    naming.props = { ...props }
    return null
  },
})

const notebook = (bucket: string, key: string, nodeId: string | null = null) => ({ bucket, key, nodeId, size: 2048, lastModified: new Date('2026-11-30T10:00:00Z') })
const finder = {
  load: vi.fn(async () => {}),
  notebooks: ref<ReturnType<typeof notebook>[]>([]),
  state: ref('ready'),
  error: ref<string | null>(null),
  partial: ref<string[]>([]),
  failed: ref<string[]>([]),
  unlisted: ref<string[]>([]),
}
const writable = ref<string[]>(['g1'])

const Panel = compileClientComponent(new URL('./NotebooksPanel.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Link },
  '@/components/ui/Button.vue': moduleDefault(Button),
  '@/components/ui/ListShell.vue': moduleDefault(Shell),
  '@/components/ui/Pagination.vue': moduleDefault(Pager),
  '@/components/ui/SectionHeading.vue': moduleDefault(Heading),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  '@/components/notebook/NewNotebookDialog.vue': moduleDefault(NewDialog),
  '@/components/notebook/NotebookPicker.vue': moduleDefault(Picker),
  '@/composables/useNotebookFinder': { useNotebookFinder: () => finder },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => `Node ${id}` }) },
  '@/composables/useGroupSelection': { activeGroupId: ref('g1') },
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ writable }) },
  '@/lib/notebook/finder': await import('@/lib/notebook/finder'),
  '@/lib/utils': await import('@/lib/utils'),
  '@lucide/vue': new Proxy({}, { get: () => Plain }),
})

const links = (root: HostNode) => nodes(root).filter((node) => node.tag === 'a')
const picker = (root: HostNode, mode: string) => element(root, (node) => node.props['data-picker'] === mode)

beforeEach(() => {
  finder.load.mockClear()
  finder.notebooks.value = []
  finder.state.value = 'ready'
  finder.error.value = null
  finder.partial.value = []
  finder.failed.value = []
  finder.unlisted.value = []
  writable.value = ['g1']
  pickers.length = 0
  naming.props = null
})

describe('the Notebooks tab', () => {
  it('opens each notebook on the node that holds it, in the active group', async () => {
    finder.notebooks.value = [notebook('lab', 'analysis/counts.ipynb', 'n3'), notebook('lab', 'top.ipynb')]
    const mounted = await mountApp(Panel)
    await flush()

    expect(finder.load).toHaveBeenCalledTimes(1)
    expect(links(mounted.root).map((link) => [content(link), link.props.to])).toEqual([
      ['counts.ipynb', { name: 'notebook', params: { bucketId: 'lab', key: 'analysis/counts.ipynb' }, query: { group: 'g1', node: 'n3' } }],
      ['top.ipynb', { name: 'notebook', params: { bucketId: 'lab', key: 'top.ipynb' }, query: { group: 'g1', node: undefined } }],
    ])
    expect(content(mounted.root)).toContain('analysis/')
    expect(content(mounted.root)).toContain('2 notebooks')
    mounted.app.unmount()
  })

  it('pages more than ten notebooks and names the range shown', async () => {
    finder.notebooks.value = Array.from({ length: 12 }, (_, index) => notebook('lab', `n${String(index).padStart(2, '0')}.ipynb`))
    const mounted = await mountApp(Panel)
    await flush()
    expect(links(mounted.root)).toHaveLength(10)
    expect(content(mounted.root)).toContain('1-10 of 12')

    await click(element(mounted.root, (node) => node.tag === 'nav'))
    expect(links(mounted.root).map(content)).toEqual(['n10.ipynb', 'n11.ipynb'])
    expect(content(mounted.root)).toContain('11-12 of 12')
    // A list that shrinks moves back to its last page.
    finder.notebooks.value = finder.notebooks.value.slice(0, 3)
    await flush()
    expect(links(mounted.root)).toHaveLength(3)
    mounted.app.unmount()
  })

  it('reads the notebooks again on a refresh and from Retry after a failure', async () => {
    finder.state.value = 'error'
    finder.error.value = 'The node did not answer.'
    const revision = ref(1)
    const mounted = await mountApp(defineComponent(() => () => h(Panel, { refreshRevision: revision.value })))
    await flush()
    expect(content(mounted.root)).toContain('The node did not answer.')
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node) === 'Retry'))
    expect(finder.load).toHaveBeenCalledTimes(2)
    revision.value = 2
    await flush()
    expect(finder.load).toHaveBeenCalledTimes(3)
    mounted.app.unmount()
  })

  it('says which buckets and nodes it could not search, and never shows them as empty', async () => {
    finder.partial.value = ['big-bucket']
    finder.failed.value = ['locked']
    finder.unlisted.value = ['n4']
    finder.notebooks.value = [notebook('lab', 'a.ipynb')]
    const mounted = await mountApp(Panel)
    await flush()
    const text = content(mounted.root)
    expect(text).toContain('Searched only in part: big-bucket')
    expect(text).toContain('Could not be searched: locked')
    expect(text).toContain('Did not answer, so their notebooks are missing: Node n4')
    mounted.app.unmount()
  })

  it('offers New notebook only to a person who may write, and names it after a folder is chosen', async () => {
    writable.value = []
    finder.state.value = 'ready'
    const reader = await mountApp(Panel, { props: { startNew: true } })
    await flush()
    expect(content(reader.root)).toContain('No notebooks yet')
    expect(nodes(reader.root).some((node) => node.tag === 'button' && content(node).includes('New notebook'))).toBe(false)
    expect(picker(reader.root, 'new').props['data-open']).toBe(false)
    reader.app.unmount()

    writable.value = ['g1']
    const started: unknown[] = []
    const writer = await mountApp(Panel, { props: { startNew: true, onStarted: () => started.push(true) } })
    await flush()
    expect(picker(writer.root, 'new').props['data-open']).toBe(true)
    expect(started).toHaveLength(1)
    ;(picker(writer.root, 'new').props.onChosen as (value: unknown) => void)({ bucket: 'lab', prefix: 'drafts/', nodeId: 'n3' })
    await flush()
    expect(naming.props).toMatchObject({ open: true, bucket: 'lab', prefix: 'drafts/', nodeId: 'n3', groupId: 'g1' })
    writer.app.unmount()
  })
})
