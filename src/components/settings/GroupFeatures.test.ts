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
const SelectStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () =>
    h('select', { 'aria-label': attrs['aria-label'], value: props.modelValue, options: props.options, onChange: (value: string) => emit('update:modelValue', value) }),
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
    '@/components/ui/OptionToggle.vue': moduleDefault(Empty),
    '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
    '@/components/settings/FeatureList.vue': moduleDefault(compileClientComponent(new URL('./FeatureList.vue', import.meta.url), { vue: VueRuntime, '@/lib/features': Features })),
    '@/components/ui/SectionHeading.vue': moduleDefault(HeadingStub),
    '@/components/ui/Select.vue': moduleDefault(SelectStub),
    '@/components/ui/Spinner.vue': moduleDefault(Empty),
    '@/components/settings/FeaturePolicySave.vue': moduleDefault(defineComponent((_, { expose }) => (expose({ openReview }), () => null))),
    '@/composables/useAruna': { useAruna: () => ({ isRealmAdmin }) },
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
  return element(root, (node) => node.tag === 'select' && node.props['aria-label'] === `Setting of Reef for ${label}`)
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
    expect(content(row(root, 'Shared links'))).toContain('Inherit (on)')
    expect(content(row(root, 'Vault'))).toContain('Off')
    expect(content(row(root, 'Vault'))).not.toContain('As the realm')
    expect(nodes(root).some((node) => node.tag === 'select')).toBe(false)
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

  it('shows the own setting of the group beside the realm default', async () => {
    const root = await mounted()
    expect(button(root, 'Save').props.disabled).toBe(true)
    expect(setting(root, 'Vault').props.value).toBe('off')
    expect(setting(root, 'Shared links').props.value).toBe('realm')
    expect((setting(root, 'Shared links').props.options as Array<{ label: string }>).map((option) => option.label)).toEqual(['Inherit', 'On', 'Off'])
    expect(content(row(root, 'Applets'))).toContain('Off in the realm')
    expect(content(row(root, 'Shared links'))).not.toContain('Off in the realm')
    expect(content(row(root, 'Federation'))).toContain('Off for all groups')
    expect(content(row(root, 'Shared links'))).toContain('Off on Marburg storage')
  })

  it('marks a changed setting, saves it through the review and discards it', async () => {
    const root = await mounted()
    ;(setting(root, 'Shared links').props.onChange as (value: string) => void)('off')
    await flush()
    expect(setting(root, 'Shared links').props.value).toBe('off')
    expect(content(row(root, 'Shared links'))).toContain('Not saved')
    expect(content(root)).toContain('1 change not saved.')
    expect(button(root, 'Save').props.disabled).toBe(false)

    await click(button(root, 'Save'))
    expect(openReview).toHaveBeenCalledOnce()

    await click(button(root, 'Discard'))
    await click(button(root, 'Confirm Discard'))
    expect(setting(root, 'Shared links').props.value).toBe('realm')
    expect(content(root)).not.toContain('Not saved')
    expect(button(root, 'Save').props.disabled).toBe(true)
  })

  it('takes a group back to the realm setting', async () => {
    const root = await mounted()
    ;(setting(root, 'Vault').props.onChange as (value: string) => void)('realm')
    await flush()
    expect(setting(root, 'Vault').props.value).toBe('realm')
    expect(content(row(root, 'Vault'))).toContain('Not saved')
  })
})
