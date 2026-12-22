import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref, type Component } from 'vue'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import type { FeatureState } from '@/lib/api'
import * as Features from '@/lib/features'
import * as Policy from '@/lib/featurePolicy'

type Patch = { set_attributes?: Record<string, string>; remove_attributes?: string[] }

const userInfo = ref({ user: { user_id: 'u1', attributes: {} as Record<string, string> } })
const updateUserProfile = vi.fn(async (patch: Patch) => {
  const attributes = { ...userInfo.value.user.attributes, ...patch.set_attributes }
  for (const key of patch.remove_attributes ?? []) delete attributes[key]
  userInfo.value = { user: { user_id: 'u1', attributes } }
})
const older = ref<Record<string, boolean>>({})
const aruna = {
  apiBaseUrl: ref('https://api.test/api/v1'),
  authToken: ref('bearer-1'),
  isRealmAdmin: ref(false),
  sessionEpoch: ref(0),
  userInfo,
  myGroups: ref([{ id: 'G1', name: 'Plant genomics' }]),
  updateUserProfile,
}
// Two nodes answer for the group; null is a node that did not answer.
const answers = ref<(Record<string, FeatureState> | null)[]>([])
const nodeList = computed(() =>
  answers.value.map((features, index) => ({ id: `n${index}`, name: `Node ${index + 1}`, answer: features && { node_id: `n${index}`, group_id: 'G1', features }, load: features ? 'ready' : 'failed' })),
)
const featureNodes = {
  list: nodeList,
  silent: computed(() => nodeList.value.filter((node) => node.load === 'failed')),
  cells: (key: string) => nodeList.value.map((node) => node.answer?.features[key] ?? null),
  retry: vi.fn(),
}

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', { onClick: attrs.onClick }, slots.default?.()),
})
const IconButtonStub = defineComponent({
  inheritAttrs: false,
  props: { label: String },
  setup: (props, { attrs }) => () => h('button', { onClick: attrs.onClick }, props.label),
})
const SwitchStub = defineComponent({
  props: { checked: Boolean },
  emits: ['update:checked'],
  setup: (props, { attrs, emit }) => () =>
    h('button', { onClick: () => emit('update:checked', !props.checked) }, `${attrs['aria-label']}:${props.checked}`),
})
const Slotted = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const NoticeStub = defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', [props.title, slots.default?.()]) })

let FeatureSettings: Component

beforeAll(async () => {
  vi.doMock('@/composables/useAruna', () => ({ useAruna: () => aruna }))
  vi.doMock('@/composables/useGlobalErrors', () => ({ reportGlobalError: vi.fn() }))
  vi.doMock('@/composables/useGroupSelection', () => ({ activeGroupId: ref('G1') }))
  vi.doMock('@/lib/api', async () => ({ ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')), getPortalFeatures: vi.fn(async () => ({ features: older.value })) }))
  vi.doMock('@/composables/aruna/effectiveFeatures', () => ({
    featureAnswer: () => null,
    featureInEffect: () => 'unknown',
    featureLoad: () => 'idle',
    loadFeatures: vi.fn(),
    reloadFeatures: vi.fn(),
  }))
  const composable = await import('@/composables/usePortalFeatures')
  FeatureSettings = compileClientComponent(new URL('./FeatureSettings.vue', import.meta.url), {
    vue: VueRuntime,
    '@/components/settings/FeatureList.vue': moduleDefault(compileClientComponent(new URL('./FeatureList.vue', import.meta.url), { vue: VueRuntime, '@/lib/features': Features })),
    '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
    '@/components/ui/Button.vue': moduleDefault(ButtonStub),
    '@/components/ui/IconButton.vue': moduleDefault(IconButtonStub),
    '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
    '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent(() => () => null)),
    '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
    '@/components/ui/Dialog.vue': moduleDefault(Slotted),
    '@/components/ui/DialogContent.vue': moduleDefault(Slotted),
    '@/components/ui/DialogDescription.vue': moduleDefault(Slotted),
    '@/components/ui/DialogHeader.vue': moduleDefault(Slotted),
    '@/components/ui/DialogTitle.vue': moduleDefault(Slotted),
    '@/composables/useAruna': { useAruna: () => aruna },
    '@/composables/useFeatureNodes': { useFeatureNodes: () => featureNodes },
    '@/composables/useGroupSelection': { activeGroupId: ref('G1') },
    '@/composables/usePortalFeatures': composable,
    '@/lib/featurePolicy': Policy,
    '@/lib/features': Features,
  })
})

const ON = { state: 'on', reason: 'default' } as const

beforeEach(() => {
  userInfo.value = { user: { user_id: 'u1', attributes: {} } }
  updateUserProfile.mockClear()
  aruna.isRealmAdmin.value = false
  answers.value = [
    { watches: ON, profiles: { state: 'on', reason: 'group' }, federation: { state: 'off', reason: 'realm' } },
    { watches: ON, profiles: { state: 'on', reason: 'group' }, federation: { state: 'off', reason: 'realm' } },
  ]
})

describe('settings features section', () => {
  it('offers no switch for a feature that is off for the group and says why', async () => {
    const { root } = await mountApp(FeatureSettings)
    expect(content(root)).toContain('Off in the realm')
    expect(content(root)).not.toContain('Federation:')
    await click(button(root, 'Why Federation is off'))
    expect(content(root)).toContain('The realm has Federation off for groups without a setting of their own.')
    expect(content(root)).toContain('On for Plant genomics')
  })

  it('hides a feature and shows it again by removing the choice', async () => {
    const { root } = await mountApp(FeatureSettings)
    await click(button(root, 'Watches:true'))
    expect(updateUserProfile).toHaveBeenCalledWith({ set_attributes: { 'ui.feature.watches': 'off' } })
    expect(content(root)).toContain('Watches:false')

    await click(button(root, 'Use realm default'))
    expect(updateUserProfile).toHaveBeenLastCalledWith({ remove_attributes: ['ui.feature.watches'] })
    await vi.waitFor(() => expect(content(root)).toContain('Watches:true'))
  })

  it('keeps an unanswered node unknown and the switch usable', async () => {
    answers.value = [answers.value[0]!, null]
    const { root } = await mountApp(FeatureSettings)
    expect(content(root)).toContain('Node 2: not known right now.')
    expect(content(root)).toContain('Watches:true')
    expect(content(root)).not.toContain('Not known for 1 node')
    await click(button(root, 'Ask again'))
    expect(featureNodes.retry).toHaveBeenCalled()
  })

  it('keeps a feature an older switch hides from members off, and a stored own on shows it', async () => {
    older.value = { watches: false }
    aruna.sessionEpoch.value++
    const { root } = await mountApp(FeatureSettings)
    await vi.waitFor(() => expect(content(root)).toContain('Off by an older portal switch'))
    expect(content(root)).not.toContain('Watches:')
    await click(button(root, 'Why Watches are off'))
    expect(content(root)).toContain('A realm admin hid Watches from members with an older portal switch.')

    userInfo.value = { user: { user_id: 'u1', attributes: { 'ui.feature.watches': 'on' } } }
    await flush()
    await click(button(root, 'Watches:true'))
    expect(updateUserProfile).toHaveBeenLastCalledWith({ set_attributes: { 'ui.feature.watches': 'off' } })
    await click(button(root, 'Use realm default'))
    expect(updateUserProfile).toHaveBeenLastCalledWith({ set_attributes: { 'ui.feature.watches': 'on' } })
    await vi.waitFor(() => expect(content(root)).toContain('Watches:true'))

    aruna.isRealmAdmin.value = true
    userInfo.value = { user: { user_id: 'u1', attributes: {} } }
    await flush()
    expect(content(root)).toContain('Watches:true')
    older.value = {}
    aruna.sessionEpoch.value++
  })

  it('keeps the newest choice while an older save finishes', async () => {
    const finish: Array<() => void> = []
    const apply = updateUserProfile.getMockImplementation()!
    updateUserProfile.mockImplementation((patch: Patch) => new Promise<void>((resolve) => finish.push(() => void apply(patch).then(resolve))))
    try {
      const { root } = await mountApp(FeatureSettings)
      await click(button(root, 'Watches:true'))
      await click(button(root, 'Watches:false'))
      expect(content(root)).toContain('Watches:true')

      finish.shift()!()
      await flush()
      expect(content(root)).toContain('Watches:true')

      await vi.waitFor(() => expect(finish).toHaveLength(1))
      finish.shift()!()
      await vi.waitFor(() => expect(updateUserProfile).toHaveBeenCalledTimes(2))
      await flush()
      expect(userInfo.value.user.attributes['ui.feature.watches']).toBeUndefined()
      expect(updateUserProfile.mock.calls.map(([patch]) => patch)).toEqual([
        { set_attributes: { 'ui.feature.watches': 'off' } },
        { remove_attributes: ['ui.feature.watches'] },
      ])
    } finally {
      updateUserProfile.mockImplementation(apply)
    }
  })

  it('drops a queued choice once the session changed', async () => {
    const finish: Array<() => void> = []
    const apply = updateUserProfile.getMockImplementation()!
    updateUserProfile.mockImplementation((patch: Patch) => new Promise<void>((resolve) => finish.push(() => void apply(patch).then(resolve))))
    try {
      const { root } = await mountApp(FeatureSettings)
      await click(button(root, 'Watches:'))
      await click(button(root, 'Watches:'))
      expect(updateUserProfile).toHaveBeenCalledTimes(1)

      aruna.sessionEpoch.value += 1
      finish.shift()!()
      await flush()
      await flush()

      expect(updateUserProfile).toHaveBeenCalledTimes(1)
    } finally {
      updateUserProfile.mockImplementation(apply)
    }
  })
})
