import { truncateMiddle } from '@/lib/utils'
import { readFileSync } from 'node:fs'
import { compile } from '@vue/compiler-dom'
import { compileScript, parse } from '@vue/compiler-sfc'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import * as VueRuntime from 'vue'
import { createRenderer, defineComponent, h, nextTick, ref, type App, type Component, type Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isLeafFile } from '@/lib/dataEntities'
import * as Databases from '@/lib/databases'
import * as Shortcut from '@/lib/shortcut'

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup(_, { attrs, slots }) {
    return () => h('button', attrs, slots.default?.())
  },
})
const SpinnerStub = defineComponent((_, { attrs }) => () => h('span', attrs, 'Searching…'))
const SelectStub = defineComponent({
  props: { modelValue: String, options: { type: Array, default: () => [] } },
  setup(props, { attrs }) {
    return () => h('select', attrs, (props.options as Array<{ value: string; label: string }>).map((option) =>
      h('option', { value: option.value }, option.label),
    ))
  },
})
// The real Popover portals its content and only mounts it while open; the stub
// keeps both slots on screen so the settings control stays queryable.
const PopoverStub = defineComponent((_, { slots }) => () => h('div', {}, [slots.default?.(), slots.content?.()]))
const IconStub = defineComponent(() => () => h('svg'))
const icons = new Proxy({}, { get: () => IconStub })
const moduleDefault = (component: Component) => ({ __esModule: true, default: component })

const narrow = ref(true)
let databaseRows: Databases.DatabaseRow[] = []
const databaseHits = (query: string) => Databases.searchRows(databaseRows, query)
const databaseState = ref('ready')
const databaseReload = vi.fn()
const authToken = ref<string | null>('token-a')
const objectSearchMode = ref('distributed_best_effort')
const mediaQuery = vi.fn(() => narrow)
const routerPush = vi.fn()
const route = VueRuntime.reactive({ fullPath: '/' })
let configuredObjectMode: Ref<string> | undefined
let configuredActive: Ref<boolean> | undefined
const search = {
  documents: ref<Array<Record<string, unknown>>>([]),
  buckets: ref<Array<Record<string, unknown>>>([]),
  groups: ref<Array<Record<string, unknown>>>([]),
  users: ref<Array<Record<string, unknown>>>([]),
  objects: ref<Array<Record<string, unknown>>>([]),
  objectCoverage: ref<Record<string, unknown> | null>(null),
  objectError: ref<string | null>(null),
  objectSearched: ref(false),
  pending: ref(false),
  searched: ref(false),
  error: ref<string | null>(null),
  complete: ref(true),
  objectCursor: ref<string | null>(null),
  loadingSection: ref<string | null>(null),
  loadMore: vi.fn(),
  retry: vi.fn(),
  cancel: vi.fn(),
}

function compileClientComponent(url: URL, modules: Record<string, unknown>) {
  const source = readFileSync(url, 'utf8')
  const { descriptor } = parse(source, { filename: url.pathname })
  if (!descriptor.template) throw new Error(`Missing template in ${url.pathname}`)
  const script = compileScript(descriptor, { id: url.pathname, inlineTemplate: false })
  const scriptJavascript = transpileModule(script.content, {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  }).outputText
  const cjs = { exports: {} as Record<string, unknown> }
  const localRequire = (id: string) => {
    if (!(id in modules)) throw new Error(`Missing test module ${id} for ${url.pathname}`)
    return modules[id]
  }
  new Function('require', 'exports', 'module', scriptJavascript)(localRequire, cjs.exports, cjs)
  const component = cjs.exports.default as Component
  const { code } = compile(descriptor.template.content, {
    mode: 'function',
    prefixIdentifiers: true,
    bindingMetadata: script.bindings,
  })
  const renderJavascript = transpileModule(code, {
    compilerOptions: { module: ModuleKind.None, target: ScriptTarget.ES2022 },
  }).outputText
  Object.assign(component, { render: new Function('Vue', renderJavascript)(VueRuntime) })
  return { component, exports: cjs.exports }
}

const OBJECT_SEARCH_MODE_LABELS = {
  local: 'Local',
  distributed_best_effort: 'Distributed best-effort',
  distributed_strict: 'Distributed strict',
}

const coverageIcon = compileClientComponent(
  new URL('../search/CoverageIcon.vue', import.meta.url),
  { vue: VueRuntime, '@lucide/vue': icons },
).component

const compiled = compileClientComponent(new URL('./SearchOverlay.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/search/CoverageIcon.vue': moduleDefault(coverageIcon),
  'vue-router': { useRouter: () => ({ push: routerPush }), useRoute: () => route },
  '@vueuse/core': { useMediaQuery: mediaQuery },
  '@lucide/vue': icons,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  '@/components/groups/GroupMark.vue': moduleDefault({ render: () => null }),
  '@/components/ui/Badge.vue': moduleDefault(defineComponent((_, { attrs, slots }) => () => h('span', attrs, slots.default?.()))),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Popover.vue': moduleDefault(PopoverStub),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/Spinner.vue': moduleDefault(SpinnerStub),
  '@/composables/useAruna': { useAruna: () => ({ authToken, myGroups: ref([{ id: 'group-a', name: 'Plant lab' }]), discoverableGroups: ref([]) }) },
  '@/composables/useRealm': { useRealm: () => ({ realm: ref({ shortName: 'Demo' }) }) },
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({
      displayName: (nodeId: string) => nodeId === 'node-b' ? 'Storage node B' : nodeId,
      isLocalNode: (nodeId: string) => nodeId === 'node-a',
      localNodeId: ref('node-a'),
    }),
  },
  '@/lib/dataEntities': { isLeafFile },
  '@/lib/databases': Databases,
  '@/lib/shortcut': Shortcut,
  '@/composables/useDatabases': {
    useDatabases: () => ({
      search: (query: string) => databaseHits(query),
      ensure: () => undefined,
      reload: databaseReload,
      state: databaseState,
      complete: ref(true),
      locate: (row: Databases.DatabaseRow) => Databases.placeOf(row, 'node-a'),
    }),
  },
  '@/lib/utils': { spaced: (parts: unknown[]) => parts.filter(Boolean).join('\u2003'),
    relativeTime: (value: string) => `relative ${value}`,
    truncateMiddle,
  },
  '@/composables/useSearchSettings': { useSearchSettings: () => ({ objectSearchMode }) },
  '@/composables/useUnifiedSearch': {
    OBJECT_SEARCH_MODE_LABELS,
    useUnifiedSearch: (_query: unknown, config: { objectMode?: Ref<string>; active?: Ref<boolean> }) => {
      configuredObjectMode = config.objectMode
      configuredActive = config.active
      return search
    },
  },
})
const SearchOverlay = compiled.component
const TOP_BAR_SEARCH_COLLAPSE_PX = compiled.exports.TOP_BAR_SEARCH_COLLAPSE_PX as number

type HostKind = 'root' | 'element' | 'text' | 'comment'

interface HostNode {
  kind: HostKind
  tag: string
  text: string
  value: unknown
  props: Record<string, unknown>
  style: { display: string }
  children: HostNode[]
  parent: HostNode | null
  listeners: Map<string, Set<(event: unknown) => void>>
  addEventListener: (type: string, listener: (event: unknown) => void) => void
  removeEventListener: (type: string, listener: (event: unknown) => void) => void
  focus: () => void
  contains: (candidate: unknown) => boolean
  querySelectorAll: (selector: string) => HostNode[]
}

let activeElement: HostNode | null = null

function descendants(node: HostNode): HostNode[] {
  return node.children.flatMap((child) => [child, ...descendants(child)])
}

function isFocusable(node: HostNode) {
  if (node.kind !== 'element' || node.props.disabled || node.props.tabindex === '-1') return false
  return node.tag === 'button' || node.tag === 'input' || node.tag === 'select' || node.tag === 'textarea'
    || (node.tag === 'a' && Boolean(node.props.href))
    || node.props.tabindex !== undefined
}

function hostNode(kind: HostKind, tag = '', text = ''): HostNode {
  const node: HostNode = {
    kind,
    tag,
    text,
    value: '',
    props: {},
    style: { display: '' },
    children: [],
    parent: null,
    listeners: new Map(),
    addEventListener(type, listener) {
      const listeners = node.listeners.get(type) ?? new Set()
      listeners.add(listener)
      node.listeners.set(type, listeners)
    },
    removeEventListener(type, listener) {
      node.listeners.get(type)?.delete(listener)
    },
    focus: () => {
      activeElement = node
    },
    contains: (candidate) => candidate === node || descendants(node).includes(candidate as HostNode),
    querySelectorAll: () => descendants(node).filter(isFocusable),
  }
  return node
}

function insert(child: HostNode, parent: HostNode, anchor: HostNode | null = null) {
  if (child.parent) {
    const oldIndex = child.parent.children.indexOf(child)
    if (oldIndex >= 0) child.parent.children.splice(oldIndex, 1)
  }
  child.parent = parent
  const index = anchor ? parent.children.indexOf(anchor) : -1
  if (index >= 0) parent.children.splice(index, 0, child)
  else parent.children.push(child)
}

const teleportBody = hostNode('root', 'body')
const renderer = createRenderer<HostNode, HostNode>({
  patchProp(node, key, _previous, value) {
    node.props[key] = value
    if (key === 'value') node.value = value
    if (key === 'style' && value && typeof value === 'object') Object.assign(node.style, value)
  },
  insert,
  remove(node) {
    if (!node.parent) return
    const index = node.parent.children.indexOf(node)
    if (index >= 0) node.parent.children.splice(index, 1)
    node.parent = null
  },
  createElement(tag) {
    return hostNode('element', tag)
  },
  createText(text) {
    return hostNode('text', '', text)
  },
  createComment(text) {
    return hostNode('comment', '', text)
  },
  setText(node, text) {
    node.text = text
  },
  setElementText(node, text) {
    node.text = text
    node.children = []
  },
  parentNode: (node) => node.parent,
  nextSibling(node) {
    if (!node.parent) return null
    const index = node.parent.children.indexOf(node)
    return node.parent.children[index + 1] ?? null
  },
  querySelector: (selector) => (selector === 'body' ? teleportBody : null),
  insertStaticContent(content, parent, anchor) {
    const node = hostNode('text', '', content)
    insert(node, parent, anchor)
    return [node, node]
  },
})

function content(node: HostNode): string {
  return `${node.text}${node.children.map(content).join('')}`
}

function allNodes(root: HostNode): HostNode[] {
  return [root, ...descendants(root), ...descendants(teleportBody)]
}

function findElement(root: HostNode, predicate: (node: HostNode) => boolean): HostNode | undefined {
  return allNodes(root).find((node) => node.kind === 'element' && predicate(node))
}

function indexOf(root: HostNode, predicate: (node: HostNode) => boolean): number {
  return allNodes(root).findIndex(predicate)
}

function element(root: HostNode, predicate: (node: HostNode) => boolean): HostNode {
  const match = findElement(root, predicate)
  if (!match) throw new Error('Expected element was not rendered')
  return match
}

function callHandler(handler: unknown, event: unknown) {
  if (typeof handler === 'function') return handler(event)
  if (Array.isArray(handler)) return Promise.all(handler.map((entry) => entry(event)))
}

async function flush() {
  await Promise.resolve()
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

async function click(node: HostNode) {
  await callHandler(node.props.onClick, { currentTarget: node, target: node })
  await flush()
}

async function inputValue(node: HostNode, value: string) {
  node.value = value
  await callHandler(node.props.onInput, { target: node })
  await callHandler(node.props['onUpdate:modelValue'], value)
  await flush()
}

async function keydown(node: HostNode, key: string, shiftKey = false) {
  let stopped = false
  const event = {
    key,
    shiftKey,
    preventDefault: vi.fn(),
    stopPropagation: () => {
      stopped = true
    },
  }
  let current: HostNode | null = node
  while (current && !stopped) {
    await callHandler(current.props.onKeydown, event)
    current = current.parent
  }
  await flush()
  return event
}

async function focusout(node: HostNode, relatedTarget: unknown) {
  let current: HostNode | null = node
  while (current) {
    await callHandler(current.props.onFocusout, { relatedTarget })
    current = current.parent
  }
  await flush()
}

interface Mounted {
  app: App<HostNode>
  root: HostNode
  errors: unknown[]
  dispatchPopstate: () => void
  dispatchKeydown: (event: Partial<KeyboardEvent>) => void
  history: { pushed: number; backed: number }
}

async function mount(): Promise<Mounted> {
  const listeners = new Set<() => void>()
  const history = {
    state: { route: 'current' } as unknown,
    pushed: 0,
    backed: 0,
    pushState(state: unknown) {
      history.state = state
      history.pushed++
    },
    back() {
      history.backed++
      for (const listener of listeners) listener()
    },
  }
  const keyListeners = new Set<(event: unknown) => void>()
  const testWindow = {
    history,
    addEventListener(type: string, listener: () => void) {
      if (type === 'popstate') listeners.add(listener)
      if (type === 'keydown') keyListeners.add(listener)
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === 'popstate') listeners.delete(listener)
      if (type === 'keydown') keyListeners.delete(listener)
    },
  }
  vi.stubGlobal('window', testWindow)
  vi.stubGlobal('document', {
    get activeElement() {
      return activeElement
    },
  })

  const root = hostNode('root')
  const app: App<HostNode> = renderer.createApp(SearchOverlay)
  const errors: unknown[] = []
  app.config.errorHandler = (error) => errors.push(error)
  app.mount(root)
  await flush()
  return {
    app,
    root,
    errors,
    dispatchPopstate: () => {
      for (const listener of listeners) listener()
    },
    dispatchKeydown: (event: Partial<KeyboardEvent>) => {
      for (const listener of keyListeners) listener({ preventDefault() {}, ...event })
    },
    history,
  }
}

function resetSearch() {
  search.documents.value = []
  search.buckets.value = []
  search.groups.value = []
  search.users.value = []
  search.objects.value = []
  search.objectCoverage.value = null
  search.objectError.value = null
  search.objectSearched.value = false
  search.pending.value = false
  search.searched.value = false
  search.error.value = null
  search.complete.value = true
  search.objectCursor.value = null
  search.loadingSection.value = null
  search.loadMore.mockReset()
  search.retry.mockReset()
  search.cancel.mockReset()
  configuredObjectMode = undefined
}

beforeEach(() => {
  teleportBody.children = []
  activeElement = null
  narrow.value = true
  authToken.value = 'token-a'
  objectSearchMode.value = 'distributed_best_effort'
  mediaQuery.mockClear()
  routerPush.mockReset()
  route.fullPath = '/'
  resetSearch()
})

describe('narrow TopBar search panel', () => {
  it('renders the compact trigger below the measured breakpoint and keeps the narrow input padding responsive', async () => {
    const mounted = await mount()

    expect(TOP_BAR_SEARCH_COLLAPSE_PX).toBe(1024)
    expect(mediaQuery).toHaveBeenCalledWith(`(max-width: ${TOP_BAR_SEARCH_COLLAPSE_PX - 0.02}px)`)
    expect(findElement(mounted.root, (node) => node.props['aria-label'] === 'Open global search')).toBeDefined()
    expect(findElement(mounted.root, (node) => node.tag === 'input')).toBeUndefined()

    narrow.value = false
    await flush()
    const input = element(mounted.root, (node) => node.tag === 'input')
    expect(input.props.class).toContain('pr-8')
    // Room for the shortcut badge, so the placeholder never runs under it.
    expect(input.props.class).toContain('sm:pr-24')
    expect(findElement(mounted.root, (node) => node.props['aria-label'] === 'Open global search')).toBeUndefined()
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('anchors the tour on the trigger and on the field', async () => {
    const mounted = await mount()
    expect(element(mounted.root, (node) => node.props['data-tour'] === 'top-search').tag).toBe('button')

    narrow.value = false
    await flush()

    expect(findElement(mounted.root, (node) => node.props['data-tour'] === 'top-search')).toBeDefined()
    mounted.app.unmount()
  })

  it('focuses the panel input when opened', async () => {
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))

    const input = element(mounted.root, (node) => node.tag === 'input')
    expect(activeElement).toBe(input)
    expect(mounted.history.pushed).toBe(1)
    expect(element(mounted.root, (node) => node.props.role === 'dialog')).toBeDefined()
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('opens the collapsed panel and focuses its input on Ctrl K', async () => {
    const mounted = await mount()
    mounted.dispatchKeydown({ key: 'k', ctrlKey: true, metaKey: true })
    await flush()

    expect(element(mounted.root, (node) => node.props.role === 'dialog')).toBeDefined()
    expect(activeElement).toBe(element(mounted.root, (node) => node.tag === 'input'))
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('closes on Escape and restores focus to the trigger', async () => {
    const mounted = await mount()
    const trigger = element(mounted.root, (node) => node.props['aria-label'] === 'Open global search')
    await click(trigger)
    await keydown(element(mounted.root, (node) => node.tag === 'input'), 'Escape')

    expect(findElement(mounted.root, (node) => node.props.role === 'dialog')).toBeUndefined()
    expect(activeElement).toBe(trigger)
    expect(mounted.history.backed).toBe(1)
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('closes from the close button and restores focus to the trigger', async () => {
    const mounted = await mount()
    const trigger = element(mounted.root, (node) => node.props['aria-label'] === 'Open global search')
    await click(trigger)
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Close global search'))

    expect(findElement(mounted.root, (node) => node.props.role === 'dialog')).toBeUndefined()
    expect(activeElement).toBe(trigger)
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('closes on popstate before the page can leave', async () => {
    const mounted = await mount()
    const trigger = element(mounted.root, (node) => node.props['aria-label'] === 'Open global search')
    await click(trigger)
    mounted.dispatchPopstate()
    await flush()

    expect(findElement(mounted.root, (node) => node.props.role === 'dialog')).toBeUndefined()
    expect(activeElement).toBe(trigger)
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('traps Tab within the open panel', async () => {
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    const input = element(mounted.root, (node) => node.tag === 'input')
    const close = element(mounted.root, (node) => node.props['aria-label'] === 'Close global search')

    await keydown(input, 'Tab', true)
    expect(activeElement).toBe(close)
    await keydown(close, 'Tab')
    expect(activeElement).toBe(input)
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('keeps results open while focus moves into a portaled Select listbox', async () => {
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    const input = element(mounted.root, (node) => node.tag === 'input')
    await inputValue(input, 'sample')

    await focusout(input, {
      closest: (selector: string) => selector.includes('[role="listbox"]') ? {} : null,
    })
    expect(findElement(mounted.root, (node) => node.props.id === 'quick-search-results')).toBeDefined()

    await focusout(input, { closest: () => null })
    expect(findElement(mounted.root, (node) => node.props.id === 'quick-search-results')).toBeUndefined()
    mounted.app.unmount()
  })

  it('stops the search when its results close and runs a cut search again on reopening', async () => {
    narrow.value = false
    const mounted = await mount()
    const input = element(mounted.root, (node) => node.tag === 'input')
    await callHandler(input.props.onFocus, {})
    await inputValue(input, 'sample')
    search.pending.value = true

    await keydown(input, 'Escape')
    expect(search.cancel).toHaveBeenCalledOnce()

    search.pending.value = false
    await callHandler(input.props.onFocus, {})
    await flush()
    expect(search.retry).toHaveBeenCalledOnce()
    mounted.app.unmount()
  })

  it('lets the search schedule only while its results show', async () => {
    narrow.value = false
    const mounted = await mount()
    const input = element(mounted.root, (node) => node.tag === 'input')
    await callHandler(input.props.onFocus, {})
    await inputValue(input, 'sample')
    expect(configuredActive?.value).toBe(true)

    await keydown(input, 'Escape')
    expect(configuredActive?.value).toBe(false)
    mounted.app.unmount()
  })

  it('stops the search when the route changes', async () => {
    narrow.value = false
    const mounted = await mount()
    const input = element(mounted.root, (node) => node.tag === 'input')
    await callHandler(input.props.onFocus, {})
    await inputValue(input, 'sample')

    route.fullPath = '/buckets'
    await flush()
    expect(search.cancel).toHaveBeenCalledOnce()
    mounted.app.unmount()
  })

  it('offers object inventory mode only for authenticated search', async () => {
    // The setting sits behind the cogwheel, so it needs no typed query.
    authToken.value = null
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    expect(findElement(mounted.root, (node) => node.props['aria-label'] === 'Search settings')).toBeUndefined()
    expect(findElement(mounted.root, (node) => node.props['aria-label'] === 'Where files are searched')).toBeUndefined()

    authToken.value = 'token-a'
    await flush()
    expect(findElement(mounted.root, (node) => node.props['aria-label'] === 'Search settings')).toBeDefined()
    expect(findElement(mounted.root, (node) => node.props['aria-label'] === 'Where files are searched')).toBeDefined()
    mounted.app.unmount()
  })

  it('writes the picked mode to the shared setting', async () => {
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    const select = element(mounted.root, (node) => node.props['aria-label'] === 'Where files are searched')
    await inputValue(select, 'local')

    expect(objectSearchMode.value).toBe('local')
    expect(configuredObjectMode).toBe(objectSearchMode)
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('marks a degraded answer with a warning icon and no status word', async () => {
    search.documents.value = [{
      document_id: 'doc-1',
      document_path: 'datasets/one',
      title: 'One',
      snippet: 'A dataset',
    }]
    search.searched.value = true
    search.complete.value = false
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    await inputValue(element(mounted.root, (node) => node.tag === 'input'), 'sample')

    const dialog = element(mounted.root, (node) => node.props.role === 'dialog')
    expect(element(mounted.root, (node) => node.props['aria-label'] === 'Search coverage: partial')).toBeDefined()
    expect(content(dialog)).not.toContain('Partial')
    expect(content(dialog)).not.toContain('Complete')
    expect(content(dialog)).toContain('Retry')
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'Retry'))
    expect(search.retry).toHaveBeenCalledOnce()
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('names the group of a dataset and tells two datasets of one title apart', async () => {
    const hit = (id: string, path: string) => ({ document_id: id, document_path: path, group_id: 'group-a', graph_iri: id, subject_iri: id, title: 'bakta-rs' })
    search.documents.value = [hit('doc-1', 'runs/bakta-rs'), hit('doc-2', 'archive/bakta-rs'), hit('01K8W1B3D5F7H9KMQ1S3V5X7Z1', 'archive/bakta-rs')]
    search.searched.value = true
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    await inputValue(element(mounted.root, (node) => node.tag === 'input'), 'bakta')

    const options = allNodes(mounted.root).filter((node) => node.props.role === 'option').map(content)
    expect(options[0]).toContain('Group: Plant labPath: runs/bakta-rs')
    expect(options[1]).toContain('Group: Plant labID: doc-2')
    expect(options[2]).toMatch(/Group: Plant labID: \S+/)
    expect(options[1]).not.toBe(options[2])
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('shortens a generated identifier in a title and keeps its words', async () => {
    const hit = (id: string, title: string) => ({ document_id: id, document_path: `runs/${id}`, group_id: 'group-a', graph_iri: id, subject_iri: id, title })
    search.documents.value = [hit('doc-1', 'Soil core dzfq0qowlulbca4undox33z3ec3ml54cicj80dok'), hit('doc-2', 'Pneumonoultramicroscopicsilicovolcanoconiosis atlas')]
    search.searched.value = true
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    await inputValue(element(mounted.root, (node) => node.tag === 'input'), 'core')

    const options = allNodes(mounted.root).filter((node) => node.props.role === 'option').map(content)
    expect(options[0]).toContain('Soil core dzfq0qow…j80dok')
    expect(options[1]).toContain('Pneumonoultramicroscopicsilicovolcanoconiosis atlas')
    mounted.app.unmount()
  })

  it('lists typed results under their kinds and puts coverage in the footer', async () => {
    search.documents.value = [{
      document_id: 'doc-1',
      document_path: 'datasets/one',
      graph_iri: 'graph-1',
      subject_iri: 'graph-1',
      title: 'One',
      snippet: 'A dataset',
    }]
    search.objects.value = [{
      kind: 'object',
      mode: 'distributed_best_effort',
      issuer_node_id: 'node-b',
      group_id: 'group-a',
      bucket: 'raw-data',
      key: 'reads/sample.fastq',
    }]
    search.objectCoverage.value = {
      scope: 'realm',
      mode: 'distributed_best_effort',
      index_freshness: { source: 'live_heads', as_of: '2026-08-19T09:00:00Z' },
      nodes_queried: 3,
      nodes_failed: 1,
      failed_partitions: ['node-c'],
      omitted_partitions: 0,
      complete: false,
      truncated: false,
      partitions: [],
    }
    search.objectSearched.value = true
    search.complete.value = false
    search.groups.value = [{ group_id: 'group-a', display_name: 'Group A' }]
    search.users.value = [{ user_id: 'user-a', name: 'Person A' }]
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    await inputValue(element(mounted.root, (node) => node.tag === 'input'), 'sample')

    const icon = indexOf(mounted.root, (node) => node.props['aria-label'] === 'Search coverage: partial')
    const hit = indexOf(mounted.root, (node) => node.text.includes('reads/sample.fastq'))
    expect(icon).toBeGreaterThanOrEqual(0)
    expect(icon).toBeGreaterThan(hit)
    expect(allNodes(mounted.root).filter((node) => node.props.role === 'group')).toEqual([])
    const options = allNodes(mounted.root).filter((node) => node.props.role === 'option')
    expect(options.map((node) => node.props.id)).toEqual([
      'qs-d:graph-1:graph-1',
      'qs-o:node-b:raw-data:reads/sample.fastq',
      'qs-g:group-a',
      'qs-u:user-a',
    ])
    expect(content(options[0])).toContain('Dataset')
    expect(content(options[1])).toContain('Object')
    expect(content(options[2])).toContain('Group')
    expect(content(options[3])).toContain('User')
    const text = content(element(mounted.root, (node) => node.props.role === 'dialog'))
    // Each kind stands once above its results; a kind without a result has no heading.
    const headings = allNodes(mounted.root).filter((node) => node.tag === 'p' && String(node.props.class).includes('type-label')).map(content)
    expect(headings).toEqual(['Datasets', 'Objects', 'Groups', 'Users'])
    const all = element(mounted.root, (node) => node.props['aria-label'] === 'All dataset results')
    expect(content(all)).toBe('View all')
    expect(typeof all.props.onClick).toBe('function')
    expect(text).not.toContain('Partial file search')
    expect(text).toContain('1 dataset, 1 object, 1 group, 1 user')
    expect(text).toContain('Distributed best-effortNode: Storage node BGroup: Plant labBucket: raw-data')
    expect(text).not.toContain('Object, Distributed best-effort')
    await click(options[2])
    expect(routerPush).toHaveBeenCalledWith({ name: 'group', params: { id: 'group-a' }, query: undefined })
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('lists the databases a person may use under their own tag', async () => {
    databaseRows = [{
      datasetId: 'd1', bucket: 'spire-db', ownerGroup: 'group-a', title: 'SPIRE microbiome', public: false,
      target: { kind: 'ordinary', node_id: 'node-b', bucket: 'spire-db' },
      places: [{ bucket: 'spire-db', nodeId: 'node-b' }], description: null, metadata: { database: true, dataset: 'd1' },
    }]
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    await inputValue(element(mounted.root, (node) => node.tag === 'input'), 'microbiome')

    const option = allNodes(mounted.root).find((node) => node.props.id === 'qs-db:node-b/spire-db')
    expect(option && content(option)).toContain('Database')
    expect(option && content(option)).toContain('SPIRE microbiome')
    databaseRows = []
    mounted.app.unmount()
  })

  it('summarizes the answer and drops empty kinds', async () => {
    // No subject_types: an older node's hits keep the dataset label.
    search.documents.value = [
      { document_id: 'doc-1', document_path: 'datasets/one', graph_iri: 'g-1', subject_iri: 'g-1', title: 'One' },
      { document_id: 'doc-2', document_path: 'datasets/two', graph_iri: 'g-2', subject_iri: 'g-2', title: 'Two' },
      { document_id: 'doc-3', document_path: 'datasets/three', graph_iri: 'g-3', subject_iri: 'g-3', title: 'Three' },
    ]
    search.groups.value = [{ group_id: 'group-a', display_name: 'Group A' }]
    search.objectSearched.value = true
    search.searched.value = true
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    await inputValue(element(mounted.root, (node) => node.tag === 'input'), 'sample')

    const text = content(element(mounted.root, (node) => node.props.role === 'dialog'))
    expect(text).toContain('3 datasets, 1 group')
    expect(text).not.toContain('0 object')
    expect(text).not.toContain('No visible live object')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('labels file entity hits and counts them apart', async () => {
    // One crate answers with three subjects: its root and two file entities.
    search.documents.value = [
      {
        document_id: 'doc-1',
        document_path: 'datasets/reef',
        graph_iri: 'graph-1',
        subject_iri: 'graph-1',
        title: 'Coral Reef Survey 2026',
        subject_types: ['http://schema.org/Dataset'],
      },
      {
        document_id: 'doc-1',
        document_path: 'datasets/reef',
        graph_iri: 'graph-1',
        subject_iri: './reef_survey_2026.csv',
        title: 'reef_survey_2026.csv',
        subject_types: ['http://schema.org/MediaObject'],
      },
      {
        document_id: 'doc-1',
        document_path: 'datasets/reef',
        graph_iri: 'graph-1',
        subject_iri: './coi_sequences.fasta',
        title: 'coi_sequences.fasta',
        subject_types: ['https://schema.org/File'],
      },
    ]
    search.searched.value = true
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    await inputValue(element(mounted.root, (node) => node.tag === 'input'), 'reef')

    const options = allNodes(mounted.root).filter((node) => node.props.role === 'option')
    expect(options.map((node) => node.props.id)).toEqual([
      'qs-d:graph-1:graph-1',
      'qs-d:graph-1:./reef_survey_2026.csv',
      'qs-d:graph-1:./coi_sequences.fasta',
    ])
    expect(content(options[0])).toContain('Dataset')
    expect(content(options[1])).toContain('File')
    expect(content(options[2])).toContain('File')
    expect(content(element(mounted.root, (node) => node.props.role === 'dialog')))
      .toContain('1 dataset, 2 files')

    // A file hit still opens the dataset that carries it.
    await click(options[1])
    expect(routerPush).toHaveBeenCalledWith({
      name: 'dataset',
      params: { id: 'doc-1' },
      query: undefined,
    })
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('names an object hit by its group, lists a repeated hit once and says no popup is open while empty', async () => {
    const object = { kind: 'object', mode: 'distributed_best_effort', issuer_node_id: 'node-b', group_id: 'group-a', bucket: 'raw-data', key: 'reads/one.fastq' }
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    const input = element(mounted.root, (node) => node.tag === 'input')
    expect(input.props['aria-expanded']).toBe(false)
    search.objects.value = [object, { ...object }]
    search.searched.value = true
    await inputValue(input, 'one')

    const options = allNodes(mounted.root).filter((node) => node.props.role === 'option')
    expect(options).toHaveLength(1)
    expect(content(options[0])).toContain('Group: Plant lab')
    expect(element(mounted.root, (node) => node.tag === 'input').props['aria-expanded']).toBe(true)
    mounted.app.unmount()
  })

  it('lists bucket hits per node and opens the bucket', async () => {
    search.buckets.value = [
      { arn: 'arn-a', bucket: 'test', node_id: 'node-a', group_id: 'group-t', group_name: 'test', created_at: '' },
      { arn: 'arn-b', bucket: 'test', node_id: 'node-b', group_id: 'group-t', group_name: 'test', created_at: '' },
    ]
    search.searched.value = true
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    await inputValue(element(mounted.root, (node) => node.tag === 'input'), 'test')

    const options = allNodes(mounted.root).filter((node) => node.props.role === 'option')
    expect(options.map((node) => node.props.id)).toEqual(['qs-b:node-a:test', 'qs-b:node-b:test'])
    expect(content(options[1])).toContain('Bucket')
    expect(content(options[1])).toContain('Node: Storage node BGroup: test')
    expect(content(element(mounted.root, (node) => node.props.role === 'dialog'))).toContain('2 buckets')

    await click(options[1])
    expect(routerPush).toHaveBeenCalledWith({
      name: 'bucket',
      params: { bucketId: 'test' },
      query: { group: 'group-t', node: 'node-b' },
    })
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    await inputValue(element(mounted.root, (node) => node.tag === 'input'), 'test')
    await click(allNodes(mounted.root).filter((node) => node.props.role === 'option')[0])
    expect(routerPush).toHaveBeenLastCalledWith({
      name: 'bucket',
      params: { bucketId: 'test' },
      query: { group: 'group-t' },
    })
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('says nothing of a complete search and opens the full search page', async () => {
    search.objects.value = [{
      kind: 'object',
      mode: 'distributed_best_effort',
      issuer_node_id: 'node-b',
      group_id: 'group-a',
      bucket: 'raw-data',
      key: 'reads/sample.fastq',
    }]
    search.objectCoverage.value = {
      scope: 'realm',
      mode: 'distributed_best_effort',
      index_freshness: { source: 'live_heads', as_of: '2026-08-19T09:00:00Z' },
      nodes_queried: 3,
      nodes_failed: 0,
      failed_partitions: [],
      omitted_partitions: 0,
      complete: true,
      truncated: false,
      partitions: [],
    }
    search.objectSearched.value = true
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    await inputValue(element(mounted.root, (node) => node.tag === 'input'), 'sample')

    const dialog = element(mounted.root, (node) => node.props.role === 'dialog')
    expect(content(dialog)).not.toContain('Complete')
    expect(content(dialog)).not.toContain('Nodes queried')
    expect(content(dialog)).not.toContain('Freshness source')
    expect(content(dialog)).toContain('All dataset results')

    expect(allNodes(dialog).some((node) => node.props['aria-label'] === 'Search coverage: complete')).toBe(false)
    await click(element(dialog, (node) => node.tag === 'button' && content(node).includes('All dataset results')))
    expect(routerPush).toHaveBeenCalledWith({ name: 'datasets', query: { q: 'sample' } })
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('presents a strict object failure without fallback results', async () => {
    search.documents.value = [{
      document_id: 'doc-1',
      document_path: 'datasets/one',
      title: 'One',
    }]
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    await inputValue(element(mounted.root, (node) => node.tag === 'input'), 'sample')
    objectSearchMode.value = 'distributed_strict'
    search.objectSearched.value = true
    search.objectError.value = 'Strict coverage unavailable'
    search.complete.value = false
    await flush()

    const text = content(element(mounted.root, (node) => node.props.role === 'dialog'))
    expect(text).toContain('Distributed strict unavailable')
    expect(text).toContain('Strict mode did not fall back to best-effort')
    expect(text).not.toContain('reads/sample.fastq')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('reports partial coverage when the databases could not be read, and reads them again on retry', async () => {
    databaseState.value = 'failed'
    const mounted = await mount()
    await click(element(mounted.root, (node) => node.props['aria-label'] === 'Open global search'))
    await inputValue(element(mounted.root, (node) => node.tag === 'input'), 'sample')

    expect(allNodes(mounted.root).some((node) => node.props['aria-label'] === 'Search coverage: partial')).toBe(true)
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'Retry'))
    expect(databaseReload).toHaveBeenCalled()
    databaseState.value = 'ready'
    mounted.app.unmount()
  })
})
