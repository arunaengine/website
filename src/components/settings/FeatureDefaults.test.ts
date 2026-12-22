import * as VueRuntime from 'vue'
import { defineComponent, h, ref, type Component } from 'vue'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp } from '@/test/clientRender'
import { ApiError, type FeaturePolicy } from '@/lib/api'
import * as Features from '@/lib/features'
import * as Policy from '@/lib/featurePolicy'

const getFeaturePolicy = vi.fn<() => Promise<FeaturePolicy>>()
const older = ref<Record<string, boolean>>({ compute: false })
const openReview = vi.fn()
const sessionEpoch = ref(1)
const views = ref([
  { id: 'n1', name: 'Giessen main', off: [] as string[] | null },
  { id: 'n2', name: 'Marburg storage', off: ['vault'] as string[] | null },
])

type Guard = (to: { name?: string; query: Record<string, string>; fullPath: string }) => boolean
const guards: { leave?: Guard; update?: Guard } = {}
const push = vi.fn()
const ConfirmStub = defineComponent({
  props: { open: Boolean, confirmLabel: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('button', { onClick: () => emit('confirm') }, props.confirmLabel) : null),
})

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, { onClick: attrs.onClick, class: attrs.class }, slots.default?.()) })
const Empty = defineComponent(() => () => null)
const SwitchStub = defineComponent({
  inheritAttrs: false,
  props: { checked: Boolean },
  emits: ['update:checked'],
  setup: (props, { attrs, emit }) => () =>
    h('button', { class: attrs.class, onClick: () => emit('update:checked', !props.checked) }, `${attrs['aria-label']}:${props.checked}`),
})
const NoticeStub = defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', [props.title, slots.default?.()]) })
const HeadingStub = defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', [props.title, slots.actions?.()]) })

let FeatureDefaults: Component

beforeAll(async () => {
  vi.doMock('@/lib/api', async () => ({
    ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')),
    getFeaturePolicy,
    setFeaturePolicy: vi.fn(),
    getPortalFeatures: vi.fn(async () => ({ features: older.value })),
    listGroupStatistics: vi.fn(async () => ({ groups: [{ group_id: 'G1', display_name: 'demo' }] })),
  }))
  vi.doMock('@/composables/aruna/state', () => ({ sessionEpoch, refreshContext: () => ({ epoch: sessionEpoch.value, client: {} }) }))
  vi.doMock('@/composables/aruna/effectiveFeatures', () => ({ reloadFeatures: vi.fn() }))
  vi.doMock('@/composables/useFeatureNodes', () => ({ policySaves: ref(0) }))
  vi.doMock('@/composables/useGroupSelection', () => ({ activeGroupId: ref('') }))
  const composable = await import('@/composables/useFeaturePolicy')
  const stub = (tag = 'div') => moduleDefault(Slotted(tag))
  FeatureDefaults = compileClientComponent(new URL('./FeatureDefaults.vue', import.meta.url), {
    vue: VueRuntime,
    'vue-router': {
      RouterLink: Slotted('a'),
      onBeforeRouteLeave: (guard: Guard) => (guards.leave = guard),
      onBeforeRouteUpdate: (guard: Guard) => (guards.update = guard),
      useRouter: () => ({ push }),
    },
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
    '@/components/settings/FeatureList.vue': moduleDefault(compileClientComponent(new URL('./FeatureList.vue', import.meta.url), { vue: VueRuntime, '@/lib/features': Features })),
    '@/components/ui/SectionHeading.vue': moduleDefault(HeadingStub),
    '@/components/ui/Spinner.vue': moduleDefault(Empty),
    '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
    '@/components/settings/FeatureConsequences.vue': moduleDefault(Empty),
    '@/components/settings/FeatureEditDialog.vue': moduleDefault(Empty),
    '@/components/settings/FeaturePolicySave.vue': moduleDefault(defineComponent((_, { expose }) => (expose({ openReview }), () => null))),
    '@/composables/useFeatureNodes': { useFeatureNodes: () => ({ views, silent: ref([]), retry: vi.fn() }) },
    '@/composables/useFeaturePolicy': composable,
    '@/composables/useGroupSelection': { activeGroupId: ref('') },
    '@/lib/featurePolicy': Policy,
    '@/lib/features': Features,
  })
})

beforeEach(() => {
  sessionEpoch.value++
  getFeaturePolicy.mockReset()
  older.value = { compute: false }
})

async function mounted(props: Record<string, unknown> = {}) {
  const { root } = await mountApp(FeatureDefaults, { props })
  await vi.waitFor(() => expect(getFeaturePolicy).toHaveBeenCalled())
  await flush()
  await flush()
  return root
}

describe('realm feature switches', () => {
  it('offers every key with its built-in default and the older Runs switch', async () => {
    getFeaturePolicy.mockResolvedValue({ features: { federation: { mode: 'forced_off' } } })
    const root = await mounted()
    for (const info of Features.FEATURES) expect(content(root)).toContain(`${info.label} on for the realm:`)
    expect(content(root)).toContain('Applets on for the realm:false')
    expect(content(root)).toContain('Vault on for the realm:true')
    expect(content(root)).toContain('Runs on for the realm:false')
    expect(content(root)).toContain('Older portal switch')
    expect(content(root)).toContain('Off by an older portal switch.')
    expect(content(root)).toContain('Off for all groups. Group settings do not apply.')
    expect(content(root)).toContain('Off on 1 of 2 nodes')
  })

  it('holds a dependent off with its parent and marks what is not saved', async () => {
    getFeaturePolicy.mockResolvedValue({ features: { runs: { mode: 'scoped', default: true, groups: {} }, automations: { mode: 'scoped', default: true, groups: {} } } })
    const root = await mounted()
    await click(button(root, 'Workflows on for the realm:true'))
    expect(content(root)).toContain('Not saved')
    expect(content(root)).toContain('Off, needs Workflows')
    expect(content(root)).toContain('Changes with Workflows')
    const held = element(root, (node) => node.tag === 'button' && content(node) === 'Automatic workflow starts on for the realm:true')
    expect(String(held.props.class)).toContain('opacity-50')
  })

  it('asks before leaving with unsaved changes and discards them on Discard and leave', async () => {
    getFeaturePolicy.mockResolvedValue({ features: { runs: { mode: 'scoped', default: true, groups: {} } } })
    push.mockReset()
    const root = await mounted()
    expect(guards.leave?.({ name: 'datasets', query: {}, fullPath: '/app/datasets' })).toBe(true)
    await click(button(root, 'Runs on for the realm:true'))
    expect(content(root)).toContain('Not saved')
    // The group's Features tab shows the same draft, so going there keeps it without asking.
    expect(guards.leave?.({ name: 'group', query: { tab: 'features' }, fullPath: '/app/groups/G1?tab=features' })).toBe(true)
    expect(guards.update?.({ name: 'admin', query: { tab: 'realm' }, fullPath: '/app/admin' })).toBe(false)
    await flush()
    expect(content(root)).toContain('Discard and leave')
    await click(button(root, 'Discard and leave'))
    expect(push).toHaveBeenCalledWith('/app/admin')
    expect(content(root)).not.toContain('Not saved')
  })

  it('names the group that differs and applies a feature to all groups again', async () => {
    older.value = {}
    getFeaturePolicy.mockResolvedValue({ features: { workflows: { mode: 'scoped', default: true, groups: { G1: false } }, automations: { mode: 'scoped', default: true, groups: {} } } })
    const root = await mounted()
    expect(content(root)).toContain('Off for demo (needs Workflows)')
    expect(content(root)).toContain('Edit Workflows')
    expect(content(root).match(/Apply to all groups/g)).toHaveLength(1)
    await click(button(root, 'Apply to all groups'))
    expect(content(root)).not.toContain('Off for demo')
    expect(content(root)).toContain('Not saved')
  })

  it('says where an older switch hides a feature from members and takes it over into the policy', async () => {
    older.value = { watches: false, profiles: false }
    getFeaturePolicy.mockResolvedValue({ features: { profiles: { mode: 'scoped', default: true, groups: {} } } })
    const root = await mounted()
    expect(content(root).match(/Hidden from members by an older portal switch\./g)).toHaveLength(1)
    expect(content(root)).toContain('Watches on for the realm:true')
    await click(button(root, 'Take over the older switch'))
    expect(content(root)).toContain('Watches on for the realm:false')
    expect(content(root)).toContain('Not saved')
    expect(openReview).toHaveBeenCalled()
    expect(content(root)).not.toContain('Hidden from members by an older portal switch.')
  })

  it('shows the policy as words to a person who may only read it', async () => {
    getFeaturePolicy.mockResolvedValue({ features: { shares: { mode: 'scoped', default: true, groups: { G1: false } } } })
    const root = await mounted({ readOnly: true })
    expect(content(root)).toContain('On, 1 group exception')
    expect(content(root)).not.toContain('on for the realm:')
    expect(content(root)).not.toContain('Save')
  })

  it('never shows switches for a policy it could not read', async () => {
    getFeaturePolicy.mockRejectedValue(new ApiError(503, 'Unavailable'))
    const root = await mounted()
    expect(content(root)).toContain('The feature policy could not be read.')
    expect(content(root)).toContain('Nothing here means that features are on or off.')
    expect(content(root)).not.toContain('on for the realm:')
  })
})
