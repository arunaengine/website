import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Access from '@/lib/applets/access'
import * as Outcome from '@/lib/applets/outcome'
import * as Rights from '@/lib/applets/rights'
import * as States from '@/lib/applets/states'
import * as Utils from '@/lib/utils'
import type { CustomDomain } from '@/lib/api/applets'
import { fakeWorkspace, HOSTING } from './testing'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Shown = defineComponent({ inheritAttrs: false, props: { open: Boolean }, setup: (props, { attrs, slots }) => () => (props.open ? h('div', attrs, slots.default?.()) : null) })
const InputStub = defineComponent({ inheritAttrs: false, props: { modelValue: String }, setup: (props, { attrs }) => () => h('input', { ...attrs, value: props.modelValue }) })
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String, error: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': props.title }, [props.error ?? '', h('button', { 'data-confirm-go': '', onClick: () => emit('confirm') })]) : null),
})

const addDomain = vi.fn()
const verifyDomain = vi.fn()
const removeDomain = vi.fn()
let workspace = fakeWorkspace()

const Domains = compileClientComponent(new URL('./AppletDomains.vue', import.meta.url), {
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
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String, description: String }, setup: (props) => () => h('div', `${props.title}. ${props.description}`) })),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ setup: (_, { slots }) => () => h('header', slots.actions?.()) })),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('span', props.state) })),
  '@/lib/api/applets': { addDomain, verifyDomain, removeDomain },
  '@/lib/applets/access': Access,
  '@/lib/applets/outcome': Outcome,
  '@/lib/applets/rights': Rights,
  '@/lib/applets/states': States,
  '@/lib/utils': Utils,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  './workspace': { useWorkspace: () => workspace },
})

const domain = (host: string, state: CustomDomain['state']): CustomDomain => ({ host, state, txt_value: `aruna-verify=${host}`, checked_at: '2026-11-20T08:00:00Z' })
const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const has = (root: HostNode, key: string) => nodes(root).some((node) => node.props[key] !== undefined)

beforeEach(() => {
  addDomain.mockReset().mockImplementation(async (_id: string, host: string) => domain(host, 'pending'))
  verifyDomain.mockReset()
  removeDomain.mockReset().mockResolvedValue(undefined)
})

describe('custom domains of an applet', () => {
  it('shows the records to set for a domain that does not serve yet, and none for an active one', async () => {
    workspace = fakeWorkspace({ applet: { domains: [domain('reads.lab.example.org', 'pending'), domain('live.lab.example.org', 'active')] } })
    const { root } = await mountApp(Domains)
    const pending = marked(root, 'data-applet-domain')

    expect(content(pending)).toContain('_aruna-verify.reads.lab.example.org')
    expect(content(pending)).toContain('aruna-verify=reads.lab.example.org')
    expect(content(pending)).toContain('submit-reads.apps.example.org')
    const active = element(root, (node) => node.props['data-applet-domain'] === 'live.lab.example.org')
    expect(content(active)).not.toContain('_aruna-verify')
    expect(content(active)).toContain('It serves now.')
  })

  it('adds a domain in lower case, shows its records and closes once a check passes', async () => {
    workspace = fakeWorkspace()
    const { root } = await mountApp(Domains)
    await click(marked(root, 'data-applet-domain-add'))
    ;(marked(root, 'data-applet-domain-input').props['onUpdate:modelValue'] as (value: string) => void)(' Reads.Lab.Example.org ')
    await flush()
    await click(marked(root, 'data-applet-domain-save'))

    expect(addDomain).toHaveBeenCalledWith(workspace.applet.value.applet_id, 'reads.lab.example.org', expect.anything())
    expect(content(element(root, (node) => node.props['data-applet-record'] === 'TXT record name'))).toBe('_aruna-verify.reads.lab.example.org')

    verifyDomain.mockResolvedValueOnce(domain('reads.lab.example.org', 'pending'))
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Check now'))
    expect(content(marked(root, 'data-applet-added-check'))).toContain('The check did not pass.')

    verifyDomain.mockResolvedValueOnce(domain('reads.lab.example.org', 'active'))
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Check now'))
    expect(has(root, 'data-applet-record')).toBe(false)
  })

  it('keeps the removal open with the reason when the node refuses it', async () => {
    workspace = fakeWorkspace({ applet: { domains: [domain('reads.lab.example.org', 'suspended')] } })
    const { root } = await mountApp(Domains)
    await click(element(root, (node) => node.props['aria-label'] === 'Remove reads.lab.example.org'))
    workspace.failNext.value = 'The node did not answer.'
    await click(marked(root, 'data-confirm-go'))
    expect(content(marked(root, 'data-confirm'))).toContain('The node did not answer.')

    await click(marked(root, 'data-confirm-go'))
    expect(removeDomain).toHaveBeenCalledWith(workspace.applet.value.applet_id, 'reads.lab.example.org', expect.anything())
    expect(has(root, 'data-confirm')).toBe(false)
  })

  it('says a node that serves no custom domains and offers no adding there or to a reader', async () => {
    workspace = fakeWorkspace({ settings: { hosting: { ...HOSTING, custom_domains: false } }, applet: { domains: [domain('reads.lab.example.org', 'active')] } })
    const off = await mountApp(Domains)
    expect(content(off.root)).toContain('This node does not serve custom domains now')
    expect(has(off.root, 'data-applet-domain-add')).toBe(false)

    workspace = fakeWorkspace({ access: { write: false }, applet: { domains: [domain('reads.lab.example.org', 'active')] } })
    const reader = await mountApp(Domains)
    expect(has(reader.root, 'data-applet-domain-add')).toBe(false)
    expect(has(reader.root, 'data-applet-domain-verify')).toBe(false)
  })
})
