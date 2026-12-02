import * as VueRuntime from 'vue'
import { defineComponent, h, ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as PortalEvents from '@/composables/usePortalEvents'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Access from '@/lib/applets/access'
import * as Outcome from '@/lib/applets/outcome'
import * as Rights from '@/lib/applets/rights'
import * as States from '@/lib/applets/states'
import * as Utils from '@/lib/utils'
import { sampleApplet } from '@/lib/applets/testing'
import type { Applet } from '@/lib/api/applets'
import { HOSTING } from './testing'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const ShellStub = defineComponent({
  props: { state: String, error: String },
  setup: (props, { slots }) => () =>
    h('div', { 'data-shell': props.state }, props.state === 'ready' ? [slots.filters?.(), slots.default?.(), slots.footer?.()] : props.state === 'error' ? props.error : props.state === 'empty' ? slots['empty-actions']?.() : undefined),
})
const InputStub = defineComponent({ inheritAttrs: false, props: { modelValue: String }, setup: (props, { attrs }) => () => h('input', { ...attrs, value: props.modelValue }) })
const ChipsStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String, options: { type: Array, default: () => [] } },
  setup: (props, { attrs }) => () => h('div', { ...attrs, 'data-counts': (props.options as Array<{ label: string; count?: number }>).map((option) => `${option.label}:${option.count ?? '?'}`).join('|') }),
})
const ActionsStub = defineComponent({
  props: { applet: { type: Object, required: true } },
  emits: ['change'],
  setup: (props, { emit }) => () => h('button', { 'data-pause': (props.applet as Applet).name, onClick: () => emit('change', 'pause') }),
})
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String, error: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': props.title }, [props.error ?? '', h('button', { 'data-confirm-go': '', onClick: () => emit('confirm') })]) : null),
})

const hosted = {
  items: shallowRef<Applet[]>([]),
  failed: ref<Array<{ name: string }>>([]),
  loaded: ref(true),
  loading: ref(false),
  acting: ref(''),
  reload: vi.fn(async () => undefined),
  change: vi.fn(async (_applet: Applet, _what: string) => ({ ok: true, text: 'Paused.' })),
}
const hosts = shallowRef<Array<{ nodeId: string | null; settings: unknown }>>([])
const writes = ref(true)

const Panel = compileClientComponent(new URL('./AppletsPanel.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a') },
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', { 'data-empty': '' }, [props.title, slots.default?.()]) })),
  '@/components/ui/FilterChips.vue': moduleDefault(ChipsStub),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/ListShell.vue': moduleDefault(ShellStub),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ setup: (_, { slots }) => () => h('header', slots.actions?.()) })),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('span', props.state) })),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  '@/components/compute/starts/names': { useStartNames: () => ({ names: {}, want: async () => undefined }) },
  '@/components/applets/versions/ReviewDialog.vue': moduleDefault(Empty),
  '@/composables/useGroupSelection': { activeGroupId: ref('01KGROUP00000000000000001') },
  '@/composables/usePortalEvents': PortalEvents,
  '@/lib/approvals/rules': { DECIDES: { applet: () => ({ approve: false, reject: false }) }, endLine: () => null },
  '@/lib/applets/access': Access,
  '@/lib/applets/states': States,
  '@/lib/applets/outcome': Outcome,
  '@/lib/formatCount': { formatCount: String },
  '@/lib/utils': Utils,
  '@/lib/applets/rights': Rights,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  './AppletActions.vue': moduleDefault(ActionsStub),
  './access': { useAppletAccess: () => ({ access: () => ({ read: true, write: writes.value, admin: false }), features: () => ({ applets: true, automations: true }) }) },
  './hosted': { useHostedApplets: () => hosted },
  './builder/hosting': { useHosting: () => ({ hosts }) },
})

const rows = (root: HostNode) => nodes(root).filter((node) => node.props['data-applet-row'] !== undefined).map((node) => node.props['data-applet-row'])
const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const has = (root: HostNode, key: string) => nodes(root).some((node) => node.props[key] !== undefined)

beforeEach(() => {
  hosted.items.value = [
    sampleApplet({ applet_id: 'a2', name: 'Zeta reads', host: 'zeta.apps.example.org' }),
    sampleApplet({ applet_id: 'a1', name: 'alpha chart', host: 'alpha.apps.example.org', serving: 'paused', lifecycle: 'paused' }),
    sampleApplet({ applet_id: 'a3', name: 'Old form', lifecycle: 'taken_down', serving: 'gone' }),
  ]
  hosted.failed.value = []
  hosted.change.mockClear()
  hosts.value = [{ nodeId: null, settings: { hosting: HOSTING, building: null, feature_on: true } }]
  writes.value = true
})

describe('applets of a group', () => {
  it('lists the applets in use by name and counts them against all', async () => {
    const { root } = await mountApp(Panel)

    expect(rows(root)).toEqual(['alpha chart', 'Zeta reads'])
    expect(content(marked(root, 'data-applets-count'))).toBe('2 of 3 applets')
    expect(String(marked(root, 'data-applets-chips').props['data-counts'])).toContain('In use:2')
    expect(has(root, 'data-applets-new')).toBe(true)
  })

  it('finds an applet by a host it serves at', async () => {
    const { root } = await mountApp(Panel)
    ;(marked(root, 'data-applets-search').props['onUpdate:modelValue'] as (value: string) => void)('zeta.apps')
    await flush()

    expect(rows(root)).toEqual(['Zeta reads'])
  })

  it('names a node that did not answer and claims no count', async () => {
    hosted.failed.value = [{ name: 'Node B' }]
    const { root } = await mountApp(Panel)

    expect(content(marked(root, 'data-applets-unread'))).toContain('Applets on Node B could not be read.')
    expect(content(marked(root, 'data-applets-count'))).toBe('2 of an unknown number of applets')
    expect(String(marked(root, 'data-applets-chips').props['data-counts'])).toContain('In use:?')
  })

  it('says the error when no node answered with an applet', async () => {
    hosted.items.value = []
    hosted.failed.value = [{ name: 'Node B' }]
    const { root } = await mountApp(Panel)

    expect(content(marked(root, 'data-shell'))).toBe('Applets on Node B could not be read. They are not known right now.')
  })

  it('asks before pausing an applet that serves visitors and keeps the reason of a failure', async () => {
    const { root } = await mountApp(Panel)
    await click(element(root, (node) => node.props['data-pause'] === 'Zeta reads'))
    expect(hosted.change).not.toHaveBeenCalled()
    expect(marked(root, 'data-confirm').props['data-confirm']).toBe('Pause Zeta reads?')

    hosted.change.mockResolvedValueOnce({ ok: false, text: 'The node did not answer.' })
    await click(marked(root, 'data-confirm-go'))
    expect(content(marked(root, 'data-confirm'))).toContain('The node did not answer.')

    await click(marked(root, 'data-confirm-go'))
    expect(hosted.change).toHaveBeenCalledTimes(2)
    expect(has(root, 'data-confirm')).toBe(false)
    expect(content(marked(root, 'data-applets-said'))).toBe('Paused.')
  })

  it('pauses an applet that serves nobody at once', async () => {
    hosted.items.value = [sampleApplet({ name: 'Preview only', serving: 'preview' })]
    const { root } = await mountApp(Panel)
    await click(element(root, (node) => node.props['data-pause'] === 'Preview only'))

    expect(hosted.change).toHaveBeenCalledTimes(1)
    expect(has(root, 'data-confirm')).toBe(false)
  })

  it('offers no new applet without a hosting node or the right to write', async () => {
    hosts.value = []
    expect(has((await mountApp(Panel)).root, 'data-applets-new')).toBe(false)
    hosts.value = [{ nodeId: null, settings: { hosting: HOSTING, building: null, feature_on: true } }]
    writes.value = false
    expect(has((await mountApp(Panel)).root, 'data-applets-new')).toBe(false)
  })
})
