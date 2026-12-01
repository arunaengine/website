import * as VueRuntime from 'vue'
import { defineComponent, h, ref, type Component } from 'vue'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import type { FeaturePolicy } from '@/lib/api'
import * as Features from '@/lib/features'
import * as Policy from '@/lib/featurePolicy'

const DEMO = '01JABCDEF0123456789ABCDEFG'
const getFeaturePolicy = vi.fn<() => Promise<FeaturePolicy>>()
const sessionEpoch = ref(1)

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, { onClick: attrs.onClick }, slots.default?.()) })
// The dialog root hands its close request (X, Escape, overlay) up like radix does.
let dismiss: (() => void) | null = null
const DialogStub = defineComponent({
  props: { open: Boolean },
  emits: ['update:open'],
  setup: (_, { emit, slots }) => {
    dismiss = () => emit('update:open', false)
    return () => h('div', slots.default?.())
  },
})
const ConfirmStub = defineComponent({
  props: { open: Boolean },
  emits: ['keep', 'discard'],
  setup: (props, { emit }) => () => props.open
    ? h('div', [h('button', { onClick: () => emit('keep') }, 'Keep editing'), h('button', { onClick: () => emit('discard') }, 'Discard')])
    : null,
})
const Empty = defineComponent(() => () => null)
const NoticeStub = defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', [props.title, slots.default?.()]) })
const ToggleStub = defineComponent({
  props: { modelValue: String, options: Array, ariaLabel: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () =>
    h('div', (props.options as { value: string; label: string }[]).map((option) =>
      h('button', { onClick: () => emit('update:modelValue', option.value) }, `${props.ariaLabel} ${option.label}${props.modelValue === option.value ? ' (picked)' : ''}`))),
})

let Dialog: Component
let usePolicy: typeof import('@/composables/useFeaturePolicy').useFeaturePolicy

beforeAll(async () => {
  vi.doMock('@/lib/api', async () => ({
    ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')),
    getFeaturePolicy,
    setFeaturePolicy: vi.fn(),
    getPortalFeatures: vi.fn(async () => ({ features: {} })),
    listGroupStatistics: vi.fn(async () => ({ groups: [{ group_id: DEMO, display_name: 'demo' }] })),
  }))
  vi.doMock('@/composables/aruna/state', () => ({ sessionEpoch, refreshContext: () => ({ epoch: sessionEpoch.value, client: {} }) }))
  vi.doMock('@/composables/aruna/effectiveFeatures', () => ({ invalidateFeatures: vi.fn(), loadFeatures: vi.fn() }))
  vi.doMock('@/composables/useFeatureNodes', () => ({ policySaves: ref(0) }))
  vi.doMock('@/composables/useGroupSelection', () => ({ activeGroupId: ref('') }))
  const composable = await import('@/composables/useFeaturePolicy')
  usePolicy = composable.useFeaturePolicy
  const stub = (tag = 'div') => moduleDefault(Slotted(tag))
  Dialog = compileClientComponent(new URL('./FeatureEditDialog.vue', import.meta.url), {
    vue: VueRuntime,
    '@lucide/vue': new Proxy({}, { get: () => Empty }),
    '@/components/ui/Button.vue': stub('button'),
    '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
    '@/components/ui/DiscardDraftConfirm.vue': moduleDefault(ConfirmStub),
    '@/components/ui/DialogContent.vue': stub(),
    '@/components/ui/DialogDescription.vue': stub(),
    '@/components/ui/DialogFooter.vue': stub(),
    '@/components/ui/DialogHeader.vue': stub(),
    '@/components/ui/DialogTitle.vue': stub(),
    '@/components/ui/ListPager.vue': moduleDefault(Empty),
    '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
    '@/components/ui/OptionToggle.vue': moduleDefault(ToggleStub),
    '@/components/ui/Select.vue': moduleDefault(Empty),
    '@/components/settings/FeatureConsequences.vue': moduleDefault(Empty),
    '@/composables/useFeaturePolicy': composable,
    '@/lib/featurePolicy': Policy,
    '@/lib/features': Features,
  })
})

beforeEach(() => {
  sessionEpoch.value++
  getFeaturePolicy.mockReset()
})

const DEMO_OFF: FeaturePolicy = {
  features: { workflows: { mode: 'scoped', default: true, groups: { [DEMO]: false } }, automations: { mode: 'scoped', default: true, groups: {} } },
}

async function opened(featureKey: string, onEdit = vi.fn(), stored = DEMO_OFF, onClose = vi.fn()) {
  getFeaturePolicy.mockResolvedValueOnce(stored)
  const policy = usePolicy()
  await policy.load()
  const { root } = await mountApp(Dialog, { props: { open: true, featureKey, nodes: [], onEdit, 'onUpdate:open': onClose } })
  await flush()
  return { root, policy }
}

describe('feature dialog by group', () => {
  it('names a group a needed feature holds off and opens that feature', async () => {
    const onEdit = vi.fn()
    const { root } = await opened('automations', onEdit)
    expect(content(root)).toContain('demo: Off. It needs Workflows, which is off here.')
    await click(button(root, 'Edit Workflows'))
    expect(onEdit).toHaveBeenCalledWith('workflows')
  })

  it('asks before a needed feature replaces unsaved changes', async () => {
    const onEdit = vi.fn()
    const features = { ...DEMO_OFF.features, automations: { mode: 'scoped' as const, default: true, groups: { other: true } } }
    const { root } = await opened('automations', onEdit, { features })
    await click(button(root, 'Setting for A group not listed here Off'))
    await click(button(root, 'Edit Workflows'))
    expect(onEdit).not.toHaveBeenCalled()
    expect(content(root)).toContain('Discard the changes to Automatic workflow starts?')
    await click(button(root, 'Keep editing'))
    expect(content(root)).not.toContain('Discard the changes')
    expect(content(root)).toContain('Setting for A group not listed here Off (picked)')
    await click(button(root, 'Edit Workflows'))
    await click(button(root, 'Discard and edit Workflows'))
    expect(onEdit).toHaveBeenCalledWith('workflows')
  })

  it('warns when put-aside group settings come back and clears them in one step', async () => {
    const { root, policy } = await opened('workflows')
    await click(button(root, 'Realm setting Off for all groups'))
    expect(content(root)).toContain('Clear all group overrides')
    await click(button(root, 'Realm setting On'))
    expect(content(root)).toContain('1 group override is back in effect.')
    await click(button(root, 'Turn on for all groups'))
    expect(content(root)).not.toContain('back in effect')
    expect(content(root)).not.toContain('Setting for demo')
    await click(button(root, 'Apply'))
    expect(Policy.settingOf(policy.current.value, 'workflows')).toEqual({ mode: 'scoped', default: true, groups: {} })
  })

  it('forgets the group settings with the built-in default', async () => {
    const { root } = await opened('workflows')
    expect(content(root)).toContain('Setting for demo')
    await click(button(root, 'Use the built-in default'))
    expect(content(root)).not.toContain('Setting for demo')
    await click(button(root, 'Realm setting On'))
    expect(content(root)).not.toContain('Setting for demo')
    expect(content(root)).not.toContain('Clear all group overrides')
  })
})

describe('closing the feature dialog', () => {
  it('closes at once while nothing changed', async () => {
    const onClose = vi.fn()
    const { root } = await opened('workflows', vi.fn(), DEMO_OFF, onClose)
    await click(button(root, 'Cancel'))
    expect(onClose).toHaveBeenCalledWith(false)
    dismiss?.()
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it.each(['Cancel', 'the close button or the overlay'])('asks before %s drops unsaved changes', async (way) => {
    const onClose = vi.fn()
    const { root, policy } = await opened('workflows', vi.fn(), DEMO_OFF, onClose)
    await click(button(root, 'Realm setting Off for all groups'))
    const close = async () => {
      if (way === 'Cancel') await click(button(root, 'Cancel'))
      else {
        dismiss?.()
        await flush()
      }
    }
    await close()
    expect(onClose).not.toHaveBeenCalled()
    await click(button(root, 'Keep editing'))
    expect(content(root)).toContain('Realm setting Off for all groups (picked)')
    expect(onClose).not.toHaveBeenCalled()
    await close()
    await click(button(root, 'Discard'))
    expect(onClose).toHaveBeenCalledWith(false)
    expect(Policy.settingOf(policy.current.value, 'workflows')).toEqual(DEMO_OFF.features.workflows)
  })
})
