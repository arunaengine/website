import * as VueRuntime from 'vue'
import { defineComponent, h, ref, type Component } from 'vue'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import type { FeaturePolicy, FeatureState } from '@/lib/api'
import * as Features from '@/lib/features'
import * as Policy from '@/lib/featurePolicy'

const getFeaturePolicy = vi.fn<() => Promise<FeaturePolicy>>()
const openReview = vi.fn()
const retry = vi.fn()
const sessionEpoch = ref(1)
const isRealmAdmin = ref(false)
const silent = ref<Array<{ name: string }>>([])

const NODES = [{ id: 'n1', name: 'Giessen main' }, { id: 'n2', name: 'Marburg storage' }]
// What each node answers for the group: every feature on as the realm sets it, unless named here.
const answers = ref<Record<string, Array<FeatureState | null>>>({})
function cells(key: string): Array<FeatureState | null> {
  return answers.value[key] ?? NODES.map(() => ({ state: 'on', reason: 'realm' }))
}
const nodeStub = {
  list: ref(NODES.map((node) => ({ ...node, answer: { node_id: node.id, group_id: 'G1', features: {} }, load: 'ready' }))),
  silent,
  loading: ref(false),
  cells,
  views: ref([{ id: 'n1', name: 'Giessen main', off: [] }, { id: 'n2', name: 'Marburg storage', off: ['shares'] }]),
  retry,
}

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, { onClick: attrs.onClick, disabled: attrs.disabled }, slots.default?.()) })
const Empty = defineComponent(() => () => null)
const SwitchStub = defineComponent({
  inheritAttrs: false,
  props: { checked: Boolean },
  emits: ['update:checked'],
  setup: (props, { attrs, emit }) => () => h('input', { 'aria-label': attrs['aria-label'], checked: props.checked, onClick: () => emit('update:checked', !props.checked) }),
})
const NoticeStub = defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', [props.title, slots.default?.()]) })
const HeadingStub = defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', [props.title, slots.actions?.()]) })
const ConfirmStub = defineComponent({
  props: { open: Boolean, confirmLabel: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('button', { onClick: () => emit('confirm') }, `Confirm ${props.confirmLabel}`) : null),
})

let GroupFeatures: Component
let discard: () => void

beforeAll(async () => {
  vi.doMock('@/lib/api', async () => ({
    ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')),
    getFeaturePolicy,
    setFeaturePolicy: vi.fn(),
    getPortalFeatures: vi.fn(async () => ({ features: {} })),
    listGroupStatistics: vi.fn(async () => ({ groups: [{ group_id: 'G1', display_name: 'Reef' }] })),
  }))
  vi.doMock('@/composables/aruna/state', () => ({ sessionEpoch, refreshContext: () => ({ epoch: sessionEpoch.value, client: {} }) }))
  vi.doMock('@/composables/aruna/effectiveFeatures', () => ({ reloadFeatures: vi.fn() }))
  vi.doMock('@/composables/useFeatureNodes', () => ({ policySaves: ref(0) }))
  vi.doMock('@/composables/useGroupSelection', () => ({ activeGroupId: ref('') }))
  const composable = await import('@/composables/useFeaturePolicy')
  discard = () => composable.useFeaturePolicy().discard()
  const stub = (tag = 'div') => moduleDefault(Slotted(tag))
  GroupFeatures = compileClientComponent(new URL('./GroupFeatures.vue', import.meta.url), {
    vue: VueRuntime,
    'vue-router': { RouterLink: Slotted('a') },
    '@lucide/vue': new Proxy({}, { get: () => Empty }),
    '@/components/ui/Button.vue': stub('button'),
    '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
    '@/components/ui/Dialog.vue': moduleDefault(Empty),
    '@/components/ui/DialogContent.vue': stub(),
    '@/components/ui/DialogDescription.vue': stub(),
    '@/components/ui/DialogHeader.vue': stub(),
    '@/components/ui/DialogTitle.vue': stub(),
    '@/components/ui/DropdownMenu.vue': stub(),
    '@/components/ui/DropdownMenuContent.vue': stub(),
    '@/components/ui/DropdownMenuItem.vue': stub('button'),
    '@/components/ui/DropdownMenuTrigger.vue': stub(),
    '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
    '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('h2', props.title) })),
    '@/components/settings/FeatureList.vue': moduleDefault(compileClientComponent(new URL('./FeatureList.vue', import.meta.url), { vue: VueRuntime, '@/lib/features': Features })),
    '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
    '@/components/ui/Spinner.vue': moduleDefault(Empty),
    '@/components/settings/FeaturePolicySave.vue': moduleDefault(defineComponent((_, { expose }) => (expose({ openReview }), () => null))),
    '@/composables/useAruna': { useAruna: () => ({ isRealmAdmin }) },
    '@/composables/aruna/effectiveFeatures': { reloadFeatures: vi.fn() },
    '@/composables/useFeatureNodes': { useFeatureNodes: () => nodeStub },
    '@/composables/useFeaturePolicy': composable,
    '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ hidden: () => false, olderMap: ref({}) }) },
    '@/lib/featurePolicy': Policy,
    '@/lib/features': Features,
  })
})

beforeEach(() => {
  sessionEpoch.value++
  discard()
  vi.clearAllMocks()
  isRealmAdmin.value = false
  silent.value = []
  answers.value = {}
})

async function mounted() {
  const { root } = await mountApp(GroupFeatures, { props: { groupId: 'G1', groupName: 'Reef' } })
  if (isRealmAdmin.value) await vi.waitFor(() => expect(getFeaturePolicy).toHaveBeenCalled())
  await flush()
  await flush()
  return root
}

function row(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.tag === 'li' && nodes(node).some((child) => child.tag === 'button' && content(child).trim() === label))
}

function setting(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.tag === 'input' && node.props['aria-label'] === `${label} on for Reef`)
}

describe('the features of a group for a member', () => {
  it('names the group setting, its inheritance and the nodes that turn a feature off', async () => {
    answers.value = {
      shares: [{ state: 'on', reason: 'realm' }, { state: 'off', reason: 'node' }],
      vault: [{ state: 'off', reason: 'group' }, { state: 'off', reason: 'group' }],
    }
    const root = await mounted()
    expect(getFeaturePolicy).not.toHaveBeenCalled()
    expect(content(row(root, 'Shared links'))).toContain('Off on Marburg storage')
    expect(content(row(root, 'Shared links'))).not.toContain('Set here')
    expect(content(row(root, 'Vault'))).toContain('Off')
    expect(content(row(root, 'Vault'))).toContain('Set here')
    expect(nodes(root).some((node) => node.tag === 'input')).toBe(false)
    expect(() => button(root, 'Save')).toThrow()
  })

  it('names a node that did not answer and asks it again', async () => {
    silent.value = [{ name: 'Marburg storage' }]
    const root = await mounted()
    expect(content(root)).toContain('Marburg storage did not answer.')
    await click(button(root, 'Ask again'))
    expect(retry).toHaveBeenCalledOnce()
  })
})

describe('the features of a group for a realm admin', () => {
  beforeEach(() => {
    isRealmAdmin.value = true
    getFeaturePolicy.mockResolvedValue({
      features: {
        vault: { mode: 'scoped', default: true, groups: { G1: false } },
        federation: { mode: 'forced_off' },
      },
    })
  })

  it('shows what holds now and marks only a setting of the group', async () => {
    const root = await mounted()
    expect(button(root, 'Save').props.disabled).toBe(true)
    expect(setting(root, 'Vault').props.checked).toBe(false)
    expect(content(row(root, 'Vault'))).toContain('Set here')
    expect(setting(root, 'Shared links').props.checked).toBe(true)
    expect(content(row(root, 'Shared links'))).not.toContain('Set here')
    expect(setting(root, 'Applets').props.checked).toBe(false)
    expect(content(row(root, 'Federation'))).toContain('Off for all groups')
    expect(content(row(root, 'Shared links'))).toContain('Off on Marburg storage')
  })

  it('marks a changed setting, saves it through the review and discards it', async () => {
    const root = await mounted()
    await click(setting(root, 'Shared links'))
    expect(setting(root, 'Shared links').props.checked).toBe(false)
    expect(content(row(root, 'Shared links'))).toContain('Set here')
    expect(content(row(root, 'Shared links'))).toContain('Not saved')
    expect(content(root)).toContain('1 change not saved.')
    expect(button(root, 'Save').props.disabled).toBe(false)

    await click(button(root, 'Save'))
    expect(openReview).toHaveBeenCalledOnce()

    await click(button(root, 'Discard'))
    await click(button(root, 'Confirm Discard'))
    expect(setting(root, 'Shared links').props.checked).toBe(true)
    expect(content(root)).not.toContain('Not saved')
    expect(button(root, 'Save').props.disabled).toBe(true)
  })

  it('shows a feature on whose needed one is off for the realm and on for the group', async () => {
    getFeaturePolicy.mockResolvedValue({ features: { runs: { mode: 'scoped', default: false, groups: { G1: true } } } })
    const root = await mounted()
    expect(setting(root, 'Workflows').props.checked).toBe(true)
    expect(content(row(root, 'Workflows'))).not.toContain('Off, needs')
  })

  it('takes a group back to the realm setting', async () => {
    const root = await mounted()
    await click(button(row(root, 'Vault'), 'Use realm value'))
    expect(setting(root, 'Vault').props.checked).toBe(true)
    expect(content(row(root, 'Vault'))).not.toContain('Set here')
    expect(content(row(root, 'Vault'))).toContain('Not saved')
  })

  it('leaves no setting after switching back and keeps the realm value on request', async () => {
    const root = await mounted()
    await click(setting(root, 'Shared links'))
    await click(setting(root, 'Shared links'))
    expect(content(row(root, 'Shared links'))).not.toContain('Set here')
    await click(button(row(root, 'Shared links'), 'Set for this group'))
    expect(setting(root, 'Shared links').props.checked).toBe(true)
    expect(content(row(root, 'Shared links'))).toContain('Set here')
  })
})
