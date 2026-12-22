import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue, type HostNode } from '@/test/clientRender'
import type { CatalogItem, CatalogKind, CatalogPart } from './catalog'

const { CATALOG_KINDS, CURATION_WORDS, launchRoute, orderItems } = await import('./catalog')

const route = { query: {} as Record<string, string>, hash: '' }
const router = { push: vi.fn(), replace: vi.fn() }
const groupId = ref<string | null>('g1')
const kind = ref('all')
const items = shallowRef<CatalogItem[]>([])
const parts = shallowRef<CatalogPart[]>([])
const kinds = ref<Record<CatalogKind, boolean>>({ workflow: true, tool: true, notebook: true, applet: true, template: true })
const reload = vi.fn()
const lastRuns = ref<Record<string, string | null | undefined>>({})
const pinned = ref<string[]>([])
const pins = {
  pins: pinned,
  ready: ref(true),
  status: ref({ state: 'saved', message: '' }),
  isPinned: (key: string) => pinned.value.includes(key),
  toggle: vi.fn((key: string) => void (pinned.value = pinned.value.includes(key) ? pinned.value.filter((entry) => entry !== key) : [...pinned.value, key])),
  refresh: vi.fn(),
  save: vi.fn(),
}
const savedRuns = ref([{ id: 'T1', name: 'Nightly trim' }])
const saved = { runs: savedRuns, failure: ref(null), exportFile: vi.fn(), importFile: vi.fn(), remove: vi.fn() }

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()),
})
const Empty = defineComponent(() => () => null)
const Shell = defineComponent({
  props: { state: String },
  setup: (props, { slots }) => () => h('div', { 'data-shell': props.state }, [slots.filters?.(), slots.tools?.(), slots.default?.(), slots.footer?.()]),
})
const Chips = defineComponent({
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('nav', (props.options as Array<{ value: string; label: string; count?: number }>).map((option) =>
    h('button', { 'data-chip': option.value, 'data-active': String(option.value === props.modelValue), onClick: () => emit('update:modelValue', option.value) }, option.count === undefined ? option.label : `${option.label} ${option.count}`))),
})
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const Link = defineComponent({
  inheritAttrs: false,
  props: { to: Object },
  setup: (props, { attrs, slots }) => () => h('a', { ...attrs, 'data-to': JSON.stringify(props.to) }, slots.default?.()),
})
const MenuItem = defineComponent({
  emits: ['select'],
  setup: (_, { attrs, emit, slots }) => () => h('button', { ...attrs, onClick: () => emit('select') }, slots.default?.()),
})
const Confirm = defineComponent({
  props: { open: Boolean, title: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('aside', { 'data-confirm': props.title }, [h('button', { onClick: () => emit('confirm') }, 'Confirm remove')]) : null),
})

const CatalogTab = compileClientComponent(new URL('./CatalogTab.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Link, useRoute: () => route, useRouter: () => router },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(Confirm),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(MenuItem),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Plain('div')),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('section', { 'data-empty': props.title }, [props.title, slots.default?.()]) })),
  '@/components/ui/FilterChips.vue': moduleDefault(Chips),
  '@/components/ui/IconButton.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { attrs }) => () => h('button', { ...attrs, 'aria-label': props.label }, props.label) })),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/ListShell.vue': moduleDefault(Shell),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/StatusPill.vue': moduleDefault(Empty),
  '@/components/compute/FilterMenu.vue': moduleDefault(Empty),
  '@/components/ui/FilterFold.vue': moduleDefault(Empty),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  '@/components/notebook/NotebookPicker.vue': moduleDefault(Empty),
  '@/composables/useGroupSelection': { activeGroupId: groupId },
  '@/composables/useRouteTab': { useRouteTab: () => kind },
  '@/composables/useSavedRuns': { useSavedRuns: () => saved },
  '@/lib/formatCount': { formatCount: (value: number) => String(value) },
  '@/lib/poll': { onWake: () => () => {} },
  '@/lib/utils': { errorMessage: (cause: unknown) => String(cause), formatDateTime: (at: string) => at, relativeTime: (at: string) => `since ${at}` },
  './CatalogDetails.vue': moduleDefault(Empty),
  './CatalogMenu.vue': moduleDefault(Empty),
  './CreateCards.vue': moduleDefault(Empty),
  './catalog': { CATALOG_KINDS, CURATION_WORDS, launchRoute, orderItems, useCatalog: () => ({ items, parts, kinds, groupName: ref('Reef lab'), reload }) },
  './lastRuns': { useLastRuns: () => ({ of: computed(() => (entry: CatalogItem) => lastRuns.value[entry.key]), reload: vi.fn() }) },
  './layouts': { useDeskLayouts: () => ({ ready: ref(false), current: ref(null), add: vi.fn() }) },
  './pins': { usePins: () => pins },
  './switched': { useOffWords: () => ref(null) },
})

const item = (key: string, kindOf: CatalogKind, name: string, extra: Record<string, unknown> = {}) =>
  ({ key, kind: kindOf, name, about: `${name} about`, from: 'Reef lab', curation: null, launch: null, ...extra }) as unknown as CatalogItem
const part = (kindOf: CatalogKind, state: CatalogPart['state'] = 'ready', missing: string[] = []): CatalogPart => ({ kind: kindOf, state, missing, error: null })
const names = (root: HostNode) => nodes(root).filter((node) => node.tag === 'tr' && node.props['data-catalog-row'] !== undefined).map((node) => String(node.props['data-catalog-row']))
const chipText = (root: HostNode, value: string) => content(element(root, (node) => node.props['data-chip'] === value))

beforeEach(() => {
  groupId.value = 'g1'
  kind.value = 'all'
  pinned.value = []
  lastRuns.value = {}
  items.value = [
    item('workflow:W1', 'workflow', 'Trim reads', { launch: { to: { name: 'workflow-launch', params: { workflowId: 'W1' } } } }),
    item('tool:T1@1', 'tool', 'Align', { curation: 'curated', from: 'Tool library' }),
    item('applet:A1', 'applet', 'Coral counter', { launch: { href: 'https://coral.apps.example.org/' }, applet: { applet_id: 'A1', host_node: 'n2' } }),
    item('template:T1', 'template', 'Nightly trim', { saved: { id: 'T1', name: 'Nightly trim' }, builtIn: null, from: 'Saved on this computer' }),
  ]
  parts.value = [part('workflow'), part('tool'), part('applet'), part('notebook'), part('template')]
  saved.remove.mockClear()
  pins.toggle.mockClear()
})

describe('the Catalog tab', () => {
  it('lists pinned items first and counts each kind only while it is known', async () => {
    pinned.value = ['applet:A1']
    parts.value = [part('workflow'), part('tool'), part('applet'), part('notebook', 'partial', ['Giessen 3']), part('template')]
    const mounted = await mountApp(CatalogTab)
    expect(names(mounted.root)).toEqual(['Coral counter', 'Trim reads', 'Align', 'Nightly trim'])
    expect(chipText(mounted.root, 'workflow')).toBe('Workflows 1')
    expect(chipText(mounted.root, 'notebook')).toBe('Notebooks')
    expect(chipText(mounted.root, 'all')).toBe('All')
    expect(content(element(mounted.root, (node) => node.props['data-catalog-missing'] !== undefined))).toContain('Giessen 3 did not answer, so notebooks there are not known.')
    mounted.app.unmount()
  })

  it('finds by text and kind, and offers to clear filters that match nothing', async () => {
    const mounted = await mountApp(CatalogTab)
    await typeValue(element(mounted.root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Find in the Catalog'), 'trim')
    expect(names(mounted.root)).toEqual(['Trim reads', 'Nightly trim'])
    await click(element(mounted.root, (node) => node.props['data-chip'] === 'template'))
    expect(kind.value).toBe('template')
    expect(names(mounted.root)).toEqual(['Nightly trim'])

    await typeValue(element(mounted.root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Find in the Catalog'), 'no such thing')
    expect(content(element(mounted.root, (node) => node.props['data-empty'] !== undefined))).toContain('No matches')
    await click(button(element(mounted.root, (node) => node.props['data-empty'] !== undefined), 'Clear filters'))
    expect(kind.value).toBe('all')
    expect(names(mounted.root)).toHaveLength(4)
    mounted.app.unmount()
  })

  it('says a part is not known rather than empty while its node did not answer', async () => {
    items.value = []
    parts.value = [part('workflow', 'failed', ['Giessen 2']), part('tool')]
    const mounted = await mountApp(CatalogTab)
    expect(content(mounted.root)).toContain('Catalog status unknown')
    expect(content(mounted.root)).not.toContain('No items')
    mounted.app.unmount()
  })

  it('runs a workflow on its launch page, opens an applet in a new tab and pins an item', async () => {
    const mounted = await mountApp(CatalogTab)
    const acts = nodes(mounted.root).filter((node) => node.props['data-catalog-act'] !== undefined)
    expect(acts.map((node) => [content(node).trim(), node.props['aria-label']])).toEqual([['Run', 'Run Trim reads'], ['Open', 'Open Coral counter in a new tab']])
    expect(JSON.parse(String(acts[0]!.props['data-to']))).toEqual({ name: 'workflow-launch', params: { workflowId: 'W1' } })
    expect(acts[1]!.props).toMatchObject({ href: 'https://coral.apps.example.org/', target: '_blank', rel: 'noopener' })

    await click(button(mounted.root, 'Pin Align'))
    expect(pins.toggle).toHaveBeenCalledWith('tool:T1@1')
    expect(names(mounted.root)[0]).toBe('Align')
    expect(() => button(mounted.root, 'Unpin Align')).not.toThrow()
    mounted.app.unmount()
  })

  it('says when a workflow last ran, and unknown where a node did not answer', async () => {
    items.value = [...items.value, item('workflow:W2', 'workflow', 'Merge'), item('workflow:W3', 'workflow', 'Sort')]
    const mounted = await mountApp(CatalogTab)
    const column = () => nodes(mounted.root).filter((node) => node.props['data-last-run'] !== undefined).map(content)
    expect(column()).toEqual([])
    lastRuns.value = { 'workflow:W1': '2026-12-20', 'workflow:W2': null, 'workflow:W3': 'never' }
    await flush()
    // Merge, Sort, Trim reads, then the tool, the applet and the template, which keep no runs.
    expect(column()).toEqual(['Unknown', 'Never', 'since 2026-12-20', '', '', ''])
    mounted.app.unmount()
  })

  it('shows the kinds only on a page that mixes them', async () => {
    const mounted = await mountApp(CatalogTab)
    const heads = () => nodes(mounted.root).filter((node) => node.tag === 'th').map(content)
    expect(heads()).toContain('Kind')
    await click(element(mounted.root, (node) => node.props['data-chip'] === 'tool'))
    expect(heads()).not.toContain('Kind')
    expect(heads()).toContain('Description')
    mounted.app.unmount()
  })

  it('removes a run template only after the confirmation', async () => {
    const mounted = await mountApp(CatalogTab)
    const row = element(mounted.root, (node) => node.props['data-catalog-row'] === 'Nightly trim')
    await click(button(row, 'Remove'))
    expect(saved.remove).not.toHaveBeenCalled()
    await click(button(element(mounted.root, (node) => node.props['data-confirm'] === 'Remove Nightly trim'), 'Confirm remove'))
    expect(saved.remove).toHaveBeenCalledWith('T1')
    expect(content(mounted.root)).toContain('Removed Nightly trim.')
    await flush()
    mounted.app.unmount()
  })
})
