import * as Utils from '@/lib/utils'
import { readFileSync } from 'node:fs'
import { compile } from '@vue/compiler-dom'
import { compileScript, parse } from '@vue/compiler-sfc'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import * as VueRuntime from 'vue'
import { createRenderer, defineComponent, h, nextTick, ref, type App, type Component } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, NO_MANAGEMENT_NODE_MESSAGE, apiErrorMessage, type RealmPlacementStrategy } from '@/lib/api'
import { placementMutationErrorMessage } from '@/composables/usePlacement'
import * as Placement from '@/lib/placement'
import * as PlacementPolicies from '@/lib/placementPolicies'
import type { RealmPlacementConfigResponse } from '@/lib/placement'

const familyId = '01J00000000000000000000000'
const otherId = '01J00000000000000000000001'

function strategy(strategyId: string, name: string): RealmPlacementStrategy {
  return {
    strategy_id: strategyId,
    name,
    replica_count: 3,
    distinct_locations: true,
    affinity: [],
    shard_count: 64,
  }
}

function placementConfig(defaultStrategyId: string): RealmPlacementConfigResponse {
  return {
    strategies: [strategy(familyId, 'Family records'), strategy(otherId, 'General records')],
    default_strategy_id: defaultStrategyId,
    job_family_strategy_id: familyId,
    bindings: [],
    overrides: [],
    transitions: { active: 0, incomplete_buckets: 0, stalled_buckets: 0, overdue: 0 },
  }
}

let response = placementConfig(familyId)
const busy = ref(false)
const revision = ref(0)
const getRealmPlacement = vi.fn(async () => structuredClone(response))
const mutateRealmPlacement = vi.fn()

const PassThroughStub = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent((_, { attrs, slots }) => () =>
  h('button', attrs, slots.default?.()),
)
const BadgeStub = defineComponent((_, { attrs, slots }) => () => h('span', attrs, slots.default?.()))
const InputStub = defineComponent({
  inheritAttrs: false,
  props: {
    modelValue: [String, Number],
    disabled: Boolean,
  },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () =>
      h('input', {
        ...attrs,
        value: props.modelValue,
        disabled: props.disabled,
        onInput: (event: { target: { value: string } }) =>
          emit('update:modelValue', event.target.value),
      })
  },
})
const SelectStub = defineComponent({
  props: {
    modelValue: String,
    options: { type: Array, default: () => [] },
    disabled: Boolean,
  },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('select', { value: props.modelValue, disabled: props.disabled, onChange: (value: string) => emit('update:modelValue', value) }),
})
const EmptyStateStub = defineComponent({
  props: { title: String, description: String },
  setup: (props) => () => h('div', `${props.title ?? ''}${props.description ?? ''}`),
})
const ErrorPanelStub = defineComponent({
  props: { message: String },
  setup: (props) => () => h('div', props.message),
})
const ConfirmDialogStub = defineComponent({
  props: { open: Boolean, confirmLabel: String },
  emits: ['confirm', 'update:open'],
  setup: (props, { emit }) => () => (props.open ? h('button', { onClick: () => emit('confirm') }, `Confirm ${props.confirmLabel}`) : null),
})
const RouterLinkStub = defineComponent((_, { slots }) => () => h('a', slots.default?.()))
const icons = new Proxy({}, { get: () => PassThroughStub })
const moduleDefault = (component: Component) => ({ __esModule: true, default: component })

function compileClientComponent(url: URL, modules: Record<string, unknown>): Component {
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
  return component
}

const StrategyEditor = compileClientComponent(new URL('./StrategyEditor.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(BadgeStub),
  '@/components/ui/InfoHint.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props) => () => h('i', props.label) })),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/OptionToggle.vue': moduleDefault(PassThroughStub),
  '@/components/ui/Switch.vue': moduleDefault(PassThroughStub),
  '@/lib/placement': Placement,
  '@lucide/vue': icons,
})

const PlacementAdminPanel = compileClientComponent(
  new URL('./PlacementAdminPanel.vue', import.meta.url),
  {
    vue: VueRuntime,
    'vue-router': { RouterLink: RouterLinkStub },
    '@/components/storage/NodeAttributesSection.vue': moduleDefault(PassThroughStub),
    '@/components/groups/GroupMark.vue': { __esModule: true, default: { render: () => null } },
    '@/components/placement/StrategyEditor.vue': moduleDefault(StrategyEditor),
    '@/components/ui/Badge.vue': moduleDefault(BadgeStub),
    '@/components/ui/Button.vue': moduleDefault(ButtonStub),
    '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (p, { slots }) => () => h('div', [p.title, slots.actions?.()]) })),
    '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmDialogStub),
    '@/components/ui/DropdownMenu.vue': moduleDefault(PassThroughStub),
    '@/components/ui/DropdownMenuContent.vue': moduleDefault(PassThroughStub),
    '@/components/ui/DropdownMenuItem.vue': moduleDefault(ButtonStub),
    '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(PassThroughStub),
    '@/components/ui/IconTile.vue': moduleDefault(defineComponent(() => () => null)),
    '@/components/ui/EmptyState.vue': moduleDefault(EmptyStateStub),
    '@/components/ui/ErrorPanel.vue': moduleDefault(ErrorPanelStub),
    '@/components/ui/Input.vue': moduleDefault(InputStub),
    '@/components/ui/SearchableSelect.vue': moduleDefault(SelectStub),
    '@/components/ui/Select.vue': moduleDefault(SelectStub),
    '@/components/ui/Skeleton.vue': moduleDefault(PassThroughStub),
    '@/composables/useAruna': {
      useAruna: () => ({
        bootstrapped: ref(true),
        currentUser: ref({ user_id: 'admin' }),
        isRealmAdmin: ref(true),
        // The routes are relayed, so the panel serves any node kind.
        isManagementNode: ref(false),
        realmInfo: ref({ nodes: [] }),
        myGroups: ref([]),
        discoverableGroups: ref([]),
      }),
    },
    '@/lib/utils': Utils,
    '@/lib/api': { ApiError, apiErrorMessage },
    '@/composables/usePlacement': {
      isPlacementUnsupported: () => false,
      placementMutationErrorMessage,
      usePlacement: () => ({
        placementAdminEnabled: ref(true),
        busy,
        getRealmPlacement,
        mutateRealmPlacement,
      }),
    },
    '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => (id === 'n1' ? 'Giessen main' : id) }) },
    '@/lib/placement': Placement,
    '@/lib/placementPolicies': PlacementPolicies,
    '@lucide/vue': icons,
  },
)

type HostKind = 'root' | 'element' | 'text' | 'comment'
interface HostNode {
  kind: HostKind
  tag: string
  text: string
  props: Record<string, unknown>
  children: HostNode[]
  parent: HostNode | null
}

function hostNode(kind: HostKind, tag = '', text = ''): HostNode {
  return { kind, tag, text, props: {}, children: [], parent: null }
}

function insert(child: HostNode, parent: HostNode, anchor: HostNode | null = null) {
  child.parent = parent
  const index = anchor ? parent.children.indexOf(anchor) : -1
  if (index >= 0) parent.children.splice(index, 0, child)
  else parent.children.push(child)
}

const renderer = createRenderer<HostNode, HostNode>({
  patchProp(node, key, _previous, value) {
    node.props[key] = value
  },
  insert,
  remove(node) {
    if (!node.parent) return
    const index = node.parent.children.indexOf(node)
    if (index >= 0) node.parent.children.splice(index, 1)
    node.parent = null
  },
  createElement: (tag) => hostNode('element', tag),
  createText: (text) => hostNode('text', '', text),
  createComment: (text) => hostNode('comment', '', text),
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
  insertStaticContent(content, parent, anchor) {
    const node = hostNode('text', '', content)
    insert(node, parent, anchor)
    return [node, node]
  },
})

function nodes(root: HostNode): HostNode[] {
  return [root, ...root.children.flatMap(nodes)]
}

function content(node: HostNode): string {
  return `${node.text}${node.children.map(content).join('')}`
}

function button(root: HostNode, label: string): HostNode {
  const match = nodes(root).find(
    (node) => node.kind === 'element' && node.tag === 'button' && content(node).trim() === label,
  )
  if (!match) throw new Error(`Expected ${label} button to be rendered`)
  return match
}

async function press(node: HostNode) {
  await (node.props.onClick as () => unknown)()
  for (let i = 0; i < 4; i += 1) {
    await Promise.resolve()
    await nextTick()
  }
}

async function mountPanel(defaultStrategyId: string) {
  response = placementConfig(defaultStrategyId)
  busy.value = false
  mutateRealmPlacement.mockReset()
  const root = hostNode('root')
  const app: App<HostNode> = renderer.createApp(defineComponent(() => () => h(PlacementAdminPanel, { revision: revision.value })))
  const errors: unknown[] = []
  app.config.errorHandler = (error) => errors.push(error)
  app.mount(root)
  for (let i = 0; i < 4; i += 1) {
    await Promise.resolve()
    await nextTick()
  }
  return { app, root, errors }
}

describe('record placement on a node that is not a management node', () => {
  it('renders the rule form', async () => {
    // The backend relays the placement routes, so the panel no longer asks
    // which kind of node serves it.
    const mounted = await mountPanel(familyId)

    expect(content(mounted.root)).toContain('Placement rules')
    expect(button(mounted.root, 'Save')).toBeDefined()
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('reports an unreachable management node', async () => {
    getRealmPlacement.mockRejectedValueOnce(
      new ApiError(503, 'No management node is reachable', 'no_management_node'),
    )
    const mounted = await mountPanel(familyId)

    expect(content(mounted.root)).toContain(NO_MANAGEMENT_NODE_MESSAGE)
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })
})

describe('assigned rules', () => {
  it('names every rule of the realm, also those only the API edits', async () => {
    getRealmPlacement.mockResolvedValueOnce({
      ...placementConfig(familyId),
      bindings: [
        { scope: { kind: 'class', document_class: 'metadata' }, strategy_id: otherId },
        { scope: { kind: 'metadata_path_prefix', prefix: 'lab/soil' }, strategy_id: otherId },
      ],
      overrides: [{ subject: 'abc123', pinned: ['n1'], excluded: [], strategy_id: null }],
    })
    const mounted = await mountPanel(familyId)

    const text = content(mounted.root)
    expect(text).toMatch(/Dataset records.*?Rule: General records/)
    expect(text).toContain('Datasets in lab/soil')
    expect(text).toContain('Record abc123Pinned: Giessen main')
    expect(text).not.toContain('No assigned rules')
    expect(nodes(mounted.root).filter((node) => node.props['data-other-rule'] !== undefined)).toHaveLength(3)
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })
})

describe('a rule without a record binding', () => {
  // Aruna refuses the assignment until the rule has its record binding.
  function likeAruna() {
    let bound = false
    mutateRealmPlacement.mockImplementation(async (request: { mutation: string }) => {
      if (request.mutation === 'provision_metadata_binding') bound = true
      else if (!bound) throw new ApiError(400, `metadata policy strategy ${otherId} has no binding for Realm`)
      return placementConfig(otherId)
    })
  }

  it('becomes the realm default', async () => {
    const mounted = await mountPanel(familyId)
    likeAruna()
    await press(nodes(mounted.root).find((node) => node.tag === 'button' && content(node).includes('General records'))!)
    await press(button(mounted.root, 'Set as realm default'))
    expect(mutateRealmPlacement.mock.calls.map(([request]) => request)).toEqual([
      { mutation: 'provision_metadata_binding', strategy_id: otherId },
      { mutation: 'set_default_strategy', strategy_id: otherId },
    ])
    expect(content(mounted.root)).toContain('This rule is now the realm default.')
    mounted.app.unmount()
  })

  it('is given to a group', async () => {
    const mounted = await mountPanel(familyId)
    likeAruna()
    for (const [label, value] of [['Group', 'G1'], ['Rule of the group', otherId]]) {
      const select = nodes(mounted.root).find((node) => node.tag === 'select' && node.props['aria-label'] === label)!
      ;(select.props.onChange as (value: string) => void)(value)
    }
    await nextTick()
    await press(button(mounted.root, 'Assign'))
    expect(mutateRealmPlacement.mock.calls.map(([request]) => request)).toEqual([
      { mutation: 'provision_metadata_binding', strategy_id: otherId },
      { mutation: 'set_binding', binding: { scope: { kind: 'group', group_id: 'G1' }, strategy_id: otherId } },
    ])
    expect(content(mounted.root)).not.toContain('has no binding')
    mounted.app.unmount()
  })
})

describe('record placement run family controls', () => {
  it('badges the run family rule and explains its immutable role', async () => {
    const mounted = await mountPanel(familyId)

    expect(content(mounted.root)).toContain('Run family')
    expect(content(mounted.root)).toContain(
      'Places run family records. It cannot be removed, and its shard count is frozen.',
    )
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('offers no removal for the run family rule and asks before another one goes', async () => {
    const family = await mountPanel(familyId)
    expect(() => button(family.root, 'Remove rule')).toThrow()
    family.app.unmount()

    const other = await mountPanel(otherId)
    mutateRealmPlacement.mockResolvedValueOnce(placementConfig(familyId))
    await press(button(other.root, 'Remove rule'))
    expect(mutateRealmPlacement).not.toHaveBeenCalled()
    await press(button(other.root, 'Confirm Remove rule'))
    expect(mutateRealmPlacement).toHaveBeenCalledWith({ mutation: 'remove_strategy', strategy_id: otherId })
    expect(content(other.root)).toContain('Record placement rule removed.')
    expect(other.errors).toEqual([])
    other.app.unmount()
  })

  it('leaves a new rule without saving it', async () => {
    const mounted = await mountPanel(familyId)
    await press(button(mounted.root, 'New rule'))
    await press(button(mounted.root, 'Cancel'))
    expect(() => button(mounted.root, 'Reset')).toThrow()
    expect(mutateRealmPlacement).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('gives a new rule an id that the node takes', async () => {
    const mounted = await mountPanel(familyId)
    await press(button(mounted.root, 'New rule'))
    mutateRealmPlacement.mockResolvedValueOnce(placementConfig(familyId))
    await press(button(mounted.root, 'Save'))
    expect(mutateRealmPlacement).toHaveBeenCalledWith({
      mutation: 'upsert_strategy',
      strategy: expect.objectContaining({ strategy_id: expect.stringMatching(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/) }),
    })
    mounted.app.unmount()
  })

  it('keeps the edits of an open rule when another one is started or a group is assigned', async () => {
    const bound = { ...placementConfig(familyId), bindings: [{ scope: { kind: 'group' as const, group_id: 'G1' }, strategy_id: otherId }] }
    getRealmPlacement.mockResolvedValueOnce(bound)
    const mounted = await mountPanel(familyId)
    const name = () => nodes(mounted.root).find((node) => node.tag === 'input' && node.props.value === 'Edited records')
    const field = nodes(mounted.root).find((node) => node.tag === 'input' && node.props.value === 'Family records')!
    ;(field.props.onInput as (event: unknown) => void)({ target: { value: 'Edited records' } })
    await nextTick()
    await press(button(mounted.root, 'New rule'))
    expect(content(mounted.root)).toContain('Save or reset this rule first.')
    expect(name()).toBeDefined()

    mutateRealmPlacement.mockResolvedValueOnce(placementConfig(familyId))
    await press(button(mounted.root, 'Remove'))
    expect(mutateRealmPlacement).toHaveBeenCalledWith({ mutation: 'remove_binding', scope: { kind: 'group', group_id: 'G1' } })
    expect(name()).toBeDefined()
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('shows a rule as another administrator saved it after a refresh', async () => {
    const mounted = await mountPanel(familyId)
    const names = () => nodes(mounted.root).filter((node) => node.tag === 'input').map((node) => node.props.value)
    expect(names()).toContain('Family records')
    const changed = placementConfig(familyId)
    getRealmPlacement.mockResolvedValueOnce({ ...changed, strategies: changed.strategies.map((strategy) => (strategy.strategy_id === familyId ? { ...strategy, name: 'Renamed records' } : strategy)) })
    revision.value += 1
    for (let i = 0; i < 4; i += 1) await nextTick()
    expect(names()).toContain('Renamed records')

    // What is typed while the next refresh runs stays, unless that refresh brings no such rule any more.
    const typeDuringRefresh = async (stored: RealmPlacementConfigResponse) => {
      let answer = (_config: RealmPlacementConfigResponse) => {}
      getRealmPlacement.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      revision.value += 1
      await nextTick()
      const field = nodes(mounted.root).find((node) => node.tag === 'input' && ['Renamed records', 'Family records'].includes(String(node.props.value)))!
      ;(field.props.onInput as (event: unknown) => void)({ target: { value: 'Typed meanwhile' } })
      answer(stored)
      for (let i = 0; i < 4; i += 1) await nextTick()
    }
    await typeDuringRefresh(structuredClone(changed))
    expect(names()).toContain('Typed meanwhile')
    await press(button(mounted.root, 'Reset'))
    await typeDuringRefresh({ ...placementConfig(otherId), strategies: [strategy(otherId, 'General records')] })
    expect(names()).not.toContain('Typed meanwhile')
    await press(button(mounted.root, 'New rule'))
    await press(button(mounted.root, 'Cancel'))
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('locks the shard count while the run family rule is edited', async () => {
    const mounted = await mountPanel(familyId)
    const shardCount = nodes(mounted.root).find(
      (node) => node.kind === 'element' && node.tag === 'input' && node.props.max === '4096',
    )

    expect(shardCount?.props.disabled).toBe(true)
    expect(content(mounted.root)).toContain('Frozen for the run family.')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('maps the protected and referenced strategy conflicts to specific messages', () => {
    expect(
      placementMutationErrorMessage(
        new ApiError(409, `placement strategy ${familyId} is the immutable job-family strategy`),
      ),
    ).toContain('shard count is frozen')
    expect(
      placementMutationErrorMessage(
        new ApiError(409, `placement strategy ${otherId} is currently referenced`),
      ),
    ).toContain('Remove or update its references first')
  })
})
