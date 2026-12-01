import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Access from '@/lib/applets/access'
import * as Asking from '@/lib/applets/asking'
import * as Rights from '@/lib/applets/rights'
import { fakeWorkspace } from './testing'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Shown = defineComponent({ inheritAttrs: false, props: { open: Boolean }, setup: (props, { attrs, slots }) => () => (props.open ? h('div', attrs, slots.default?.()) : null) })
const InputStub = defineComponent({ inheritAttrs: false, props: { modelValue: String }, setup: (props, { attrs }) => () => h('input', { ...attrs, value: props.modelValue }) })
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String, error: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': props.title }, [props.error ?? '', h('button', { 'data-confirm-go': '', onClick: () => emit('confirm') })]) : null),
})

const setEmbedding = vi.fn()
const requestApproval = vi.fn()
let workspace = fakeWorkspace()

const Section = compileClientComponent(new URL('./EmbedSection.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/Dialog.vue': moduleDefault(Shown),
  '@/components/ui/DialogClose.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ setup: (_, { slots }) => () => h('header', slots.actions?.()) })),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('span', props.state) })),
  '@/components/ui/Switch.vue': moduleDefault(Plain('button')),
  '@/lib/api/applets': { setEmbedding, requestApproval },
  '@/lib/applets/access': Access,
  '@/lib/applets/asking': Asking,
  '@/lib/applets/rights': Rights,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  './workspace': { useWorkspace: () => workspace },
})

const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const typeSite = async (root: HostNode, value: string) => {
  ;(marked(root, 'data-applet-site-input').props['onUpdate:modelValue'] as (text: string) => void)(value)
  await flush()
}

beforeEach(() => {
  setEmbedding.mockReset().mockImplementation(async (_id: string, embedding: unknown) => ({ ...workspace.applet.value, embedding, revision: workspace.applet.value.revision + 1 }))
  requestApproval.mockReset().mockResolvedValue(null)
})

describe('applet frames on other sites', () => {
  it('lists approved and waiting sites and gives approved ones the snippet', async () => {
    const pending = { version: 1, access: 'public' as const, grants: workspace.applet.value.grants, origins: ['https://wiki.example.org', 'https://new.example.org'], requested_by: 'u1', requested_at: '2026-11-20T08:00:00Z' }
    workspace = fakeWorkspace({ applet: { embedding: { enabled: true, origins: ['https://wiki.example.org'] }, pending } })
    const { root } = await mountApp(Section)

    expect(nodes(root).filter((node) => node.props['data-applet-site'] !== undefined).map(content)).toEqual([expect.stringContaining('https://wiki.example.org')])
    expect(content(marked(root, 'data-applet-site-waiting'))).toContain('https://new.example.org')
    expect(content(marked(root, 'data-applet-site-waiting'))).toContain('Waiting for approval')
    expect(content(root)).toContain('<iframe src="https://submit-reads.apps.example.org/"')
  })

  it('asks for approval of a new site once, with the default port dropped', async () => {
    workspace = fakeWorkspace({ applet: { embedding: { enabled: true, origins: ['https://wiki.example.org'] } } })
    const { root } = await mountApp(Section)
    await click(marked(root, 'data-applet-site-add'))

    await typeSite(root, 'https://wiki.example.org/page')
    expect(content(root)).toContain('Use https:// and the host only, without a path.')
    expect(marked(root, 'data-applet-site-save').props.disabled).toBe(true)

    await typeSite(root, 'https://Other.example.org:443')
    await click(marked(root, 'data-applet-site-save'))
    expect(requestApproval).toHaveBeenCalledTimes(1)
    expect(requestApproval.mock.calls[0]![1]).toMatchObject({ version: 1, origins: ['https://wiki.example.org', 'https://other.example.org'] })
    expect(nodes(root).some((node) => node.props['data-applet-site-input'] !== undefined)).toBe(false)
  })

  it('asks for no duplicate when the site is approved already', async () => {
    workspace = fakeWorkspace({ applet: { embedding: { enabled: true, origins: ['https://wiki.example.org'] } } })
    const { root } = await mountApp(Section)
    await click(marked(root, 'data-applet-site-add'))
    await typeSite(root, 'https://wiki.example.org:443/')
    await click(marked(root, 'data-applet-site-save'))

    expect(requestApproval.mock.calls[0]![1].origins).toEqual(['https://wiki.example.org'])
  })

  it('removes a site at once and keeps the dialog open with the reason when it fails', async () => {
    workspace = fakeWorkspace({ applet: { embedding: { enabled: true, origins: ['https://wiki.example.org', 'https://old.example.org'] } } })
    const { root } = await mountApp(Section)
    await click(element(root, (node) => node.props['aria-label'] === 'Remove https://old.example.org'))
    workspace.failNext.value = 'The revision changed.'
    await click(marked(root, 'data-confirm-go'))
    expect(content(marked(root, 'data-confirm'))).toContain('The revision changed.')

    await click(marked(root, 'data-confirm-go'))
    expect(setEmbedding).toHaveBeenCalledWith(workspace.applet.value.applet_id, { enabled: true, origins: ['https://wiki.example.org'] }, 3, expect.anything())
    expect(nodes(root).some((node) => node.props['data-confirm'] !== undefined)).toBe(false)
  })

  it('offers no switch to turn it on where the node refuses frames, and no changes to a reader', async () => {
    workspace = fakeWorkspace({ settings: { hosting: { ...(await import('./testing')).HOSTING, embedding: false } } })
    const refused = await mountApp(Section)
    expect(content(refused.root)).toContain('This node does not let other sites frame applets.')
    expect(nodes(refused.root).some((node) => node.props['data-applet-embed-switch'] !== undefined)).toBe(false)
    expect(nodes(refused.root).some((node) => node.props['data-applet-site-add'] !== undefined)).toBe(false)

    workspace = fakeWorkspace({ access: { write: false }, applet: { embedding: { enabled: true, origins: ['https://wiki.example.org'] } } })
    const reader = await mountApp(Section)
    expect(nodes(reader.root).some((node) => String(node.props['aria-label'] ?? '').startsWith('Remove'))).toBe(false)
    expect(nodes(reader.root).some((node) => node.props['data-applet-embed-switch'] !== undefined)).toBe(false)
  })
})
