import * as VueRuntime from 'vue'
import { computed, defineComponent, h, inject, provide, reactive, type ComputedRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Access from '@/lib/applets/access'
import * as Outcome from '@/lib/applets/outcome'
import * as Rights from '@/lib/applets/rights'
import type { Applet } from '@/lib/api/applets'
import { fakeWorkspace } from '@/components/applets/testing'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Marker = (text: string) => defineComponent(() => () => h('section', text))
const TabsStub = defineComponent({
  props: { modelValue: String },
  setup(props, { slots }) {
    provide('tab', computed(() => props.modelValue))
    return () => h('div', slots.default?.())
  },
})
const TabsContentStub = defineComponent({
  props: { value: String },
  setup(props, { slots }) {
    const active = inject<ComputedRef<string>>('tab')
    return () => (active?.value === props.value ? h('div', slots.default?.()) : null)
  },
})
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String, error: String, typed: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': props.title, 'data-typed': props.typed }, [props.error ?? '', h('button', { 'data-confirm-go': '', onClick: () => emit('confirm') })]) : null),
})

const route = reactive({ params: { appletId: '01KAPPLET0000000000000001' }, query: {} as Record<string, string> })
const replace = vi.fn(async (to: { query: Record<string, string> }) => {
  route.query = to.query
})
const changeApplet = vi.fn()
const takeDown = vi.fn()
let workspace = fakeWorkspace()

const View = compileClientComponent(new URL('./AppletView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRoute: () => route, useRouter: () => ({ replace, push: vi.fn() }) },
  '@/components/dashboard/PageHeader.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [h('h1', props.title), slots.actions?.()]) })),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Plain('button')),
  '@/components/ui/DropdownMenuSeparator.vue': moduleDefault(Empty),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('div', props.title) })),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/Tabs.vue': moduleDefault(TabsStub),
  '@/components/ui/TabsContent.vue': moduleDefault(TabsContentStub),
  '@/components/ui/TabsList.vue': moduleDefault(Plain('nav')),
  '@/components/ui/TabsTrigger.vue': moduleDefault(defineComponent({ props: { value: String }, setup: (props) => () => h('button', { 'data-tab': props.value }) })),
  '@/components/applets/tabs': {
    WORKSPACE_TABS: [
      { value: 'overview', label: 'Overview', icon: Empty, component: Marker('overview tab') },
      { value: 'drafts', label: 'Drafts', icon: Empty, component: Marker('drafts tab'), shown: (ws: typeof workspace) => ws.access.value.write === true },
      { value: 'settings', label: 'Settings', icon: Empty, component: Marker('settings tab') },
    ],
  },
  '@/components/applets/record': { useApplet: () => workspace.record },
  '@/components/applets/workspace': { provideWorkspace: () => workspace },
  '@/composables/aruna/effectiveFeatures': { featureAnswer: () => null },
  '@/lib/api/applets': { changeApplet, takeDown },
  '@/lib/applets/access': Access,
  '@/lib/applets/rights': Rights,
  '@/lib/applets/outcome': Outcome,
  '@/lib/automations/refusals': { featureText: () => '' },
  '@/lib/utils': { copyToClipboard: vi.fn(async () => undefined) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/workbench/switched': { useSectionLink: () => null },
})

const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const has = (root: HostNode, key: string) => nodes(root).some((node) => node.props[key] !== undefined)
const button = (root: HostNode, text: string) => element(root, (node) => node.tag === 'button' && content(node).trim() === text)
const hasButton = (root: HostNode, text: string) => nodes(root).some((node) => node.tag === 'button' && content(node).trim() === text)

let previous: { unmount: () => void } | null = null
async function render(query: Record<string, string> = {}) {
  previous?.unmount()
  route.query = query
  const { app, root } = await mountApp(View)
  previous = app
  return root
}

beforeEach(() => {
  changeApplet.mockReset().mockImplementation(async (_id: string, what: string) => ({ ...workspace.applet.value, lifecycle: what === 'pause' ? 'paused' : 'live', serving: what === 'pause' ? 'paused' : 'live' }))
  takeDown.mockReset().mockImplementation(async () => ({ ...workspace.applet.value, lifecycle: 'taken_down', serving: 'gone' }) as Applet)
  replace.mockClear()
  route.params.appletId = '01KAPPLET0000000000000001'
  workspace = fakeWorkspace()
})

describe('applet workspace page', () => {
  it('says a missing applet and an applet that could not be read', async () => {
    workspace.record.loadState.value = 'missing'
    expect(content(await render())).toContain('No such applet')

    workspace = fakeWorkspace()
    workspace.record.loadState.value = 'error'
    ;(workspace.record.error as { value: string | null }).value = 'The node did not answer.'
    const root = await render()
    expect(content(marked(root, 'data-applet-unread'))).toContain('The node did not answer.')
  })

  it('opens the tab of the address and keeps the first tab out of the address', async () => {
    const root = await render({ node: 'n1', tab: 'settings' })
    expect(content(root)).toContain('settings tab')

    const writer = await render({ tab: 'drafts' })
    expect(content(writer)).toContain('drafts tab')
    workspace = fakeWorkspace({ access: { write: false } })
    const reader = await render({ tab: 'drafts' })
    expect(content(reader)).toContain('overview tab')
    expect(nodes(reader).filter((node) => node.props['data-tab'] !== undefined).map((node) => node.props['data-tab'])).toEqual(['overview', 'settings'])
  })

  it('asks before pausing an applet that serves visitors and shows the failure in the question', async () => {
    const root = await render()
    await click(button(root, 'Pause'))
    expect(changeApplet).not.toHaveBeenCalled()

    workspace.failNext.value = 'The revision changed.'
    await click(marked(root, 'data-confirm-go'))
    expect(content(marked(root, 'data-confirm'))).toContain('The revision changed.')
    await click(marked(root, 'data-confirm-go'))
    expect(changeApplet).toHaveBeenCalledWith(workspace.applet.value.applet_id, 'pause', 3, expect.anything())
    expect(has(root, 'data-confirm')).toBe(false)
    expect(hasButton(root, 'Resume')).toBe(true)
  })

  it('takes an applet down only after its host is typed, and leaves nothing to pause after', async () => {
    const root = await render()
    await click(marked(root, 'data-applet-takedown'))
    expect(marked(root, 'data-confirm').props['data-typed']).toBe('submit-reads.apps.example.org')
    await click(marked(root, 'data-confirm-go'))

    expect(takeDown).toHaveBeenCalledTimes(1)
    expect(content(root)).toContain('This applet was taken down for good.')
    expect(has(root, 'data-applet-open')).toBe(false)
    expect(hasButton(root, 'Pause')).toBe(false)
    expect(has(root, 'data-applet-takedown')).toBe(false)
  })

  it('tells a reader they may only read and offers no change', async () => {
    workspace = fakeWorkspace({ access: { write: false } })
    const root = await render()

    expect(content(root)).toContain('You may read this applet, but not change it.')
    expect(hasButton(root, 'Pause')).toBe(false)
    expect(has(root, 'data-applet-takedown')).toBe(false)
    expect(has(root, 'data-applet-open')).toBe(true)
  })

  it('drops the lines and the open question of one applet when another applet opens', async () => {
    const root = await render()
    ;(workspace.said as { value: unknown }).value = { ok: true, text: 'Submit reads is live again.' }
    await click(button(root, 'Copy the address'))
    await click(marked(root, 'data-applet-takedown'))
    workspace.failNext.value = 'The revision changed.'
    await click(marked(root, 'data-confirm-go'))
    expect(content(root)).toContain('The address is copied.')
    expect(content(marked(root, 'data-confirm'))).toContain('The revision changed.')

    route.params.appletId = '01KAPPLET0000000000000002'
    await flush()
    expect(workspace.said.value).toBeNull()
    expect(has(root, 'data-applet-said')).toBe(false)
    expect(content(root)).not.toContain('The address is copied.')
    expect(has(root, 'data-confirm')).toBe(false)
  })

  it('says a node that hosts no applets now', async () => {
    workspace = fakeWorkspace({ settings: { hosting: null } })
    expect(content(await render())).toContain('Its node hosts no applets now, so it serves nothing.')
  })
})
