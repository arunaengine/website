import * as VueRuntime from 'vue'
import { defineComponent, h, ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Access from '@/lib/applets/access'
import * as Rights from '@/lib/applets/rights'
import * as States from '@/lib/automations/states'
import type { Automation } from '@/lib/api/automations'
import { fakeWorkspace } from './testing'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Shown = defineComponent({ inheritAttrs: false, props: { open: Boolean }, setup: (props, { attrs, slots }) => () => (props.open ? h('div', attrs, slots.default?.()) : null) })
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': props.title }, h('button', { 'data-confirm-go': '', onClick: () => emit('confirm') })) : null),
})

const linkAutomations = vi.fn()
const flows = { items: shallowRef<Automation[]>([]), failed: ref<Array<{ name: string }>>([]), loaded: ref(true), loading: ref(false), reload: vi.fn() }
const wishes = shallowRef<{ automation?: string } | null>(null)
const automationsOff = ref(false)
let workspace = fakeWorkspace()

const Section = compileClientComponent(new URL('./LinkSection.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a') },
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/Dialog.vue': moduleDefault(Shown),
  '@/components/ui/DialogClose.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ setup: (_, { slots }) => () => h('header', slots.actions?.()) })),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('span', props.state) })),
  '@/components/compute/starts/hosted': { useHostedWorkflows: () => flows },
  '@/composables/aruna/effectiveFeatures': { featureAnswer: () => (automationsOff.value ? { features: { automations: { state: 'off', reason: 'group' } } } : null) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: () => 'Node A' }) },
  '@/lib/api/applets': { linkAutomations },
  '@/lib/applets/access': Access,
  '@/lib/applets/rights': Rights,
  '@/lib/automations/refusals': { featureText: () => 'Workflows that start by themselves are off for the group.' },
  '@/lib/automations/states': States,
  '@/lib/formatCount': { formatCount: String },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  './wishes': { useWishes: () => wishes },
  './workspace': { useWorkspace: () => workspace },
})

function flow(id: string, name: string, appletId: string | null = null, outside = false): Automation {
  return {
    automation_id: id,
    name,
    lifecycle: 'active',
    spec: { triggers: [{ kind: 'applet_submission', applet_id: appletId }], scope: { allow_outside_input: outside } },
  } as unknown as Automation
}

const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const has = (root: HostNode, key: string) => nodes(root).some((node) => node.props[key] !== undefined)

beforeEach(() => {
  linkAutomations.mockReset().mockImplementation(async (_id: string, ids: string[]) => ({ ...workspace.applet.value, automation_ids: ids }))
  flows.items.value = [flow('a1', 'Assemble'), flow('a2', 'Annotate', '01KAPPLET0000000000000001'), flow('a3', 'Other applet', 'someone-else')]
  flows.failed.value = []
  wishes.value = null
  automationsOff.value = false
})

describe('workflows an applet submission starts', () => {
  it('offers only workflows whose Applet trigger names this applet or none, and saves the choice', async () => {
    workspace = fakeWorkspace()
    const { root } = await mountApp(Section)
    await click(marked(root, 'data-applet-links-change'))
    const choices = nodes(root).filter((node) => node.props['data-applet-link-choice'] !== undefined).map((node) => node.props['data-applet-link-choice'])
    expect(choices).toEqual(['Assemble', 'Annotate'])

    ;(marked(root, 'data-applet-link-choice').props.onChange as (event: unknown) => void)({ target: { checked: true } })
    await flush()
    await click(marked(root, 'data-applet-links-save'))
    expect(linkAutomations.mock.calls[0]![1]).toEqual(['a1'])
    expect(content(root)).toContain('Assemble')
  })

  it('warns that a workflow without outside input skips guest submissions', async () => {
    workspace = fakeWorkspace({ applet: { automation_ids: ['a1', 'gone'] } })
    const { root } = await mountApp(Section)
    const links = nodes(root).filter((node) => node.props['data-applet-link'] !== undefined).map(content)

    expect(links[0]).toContain('submissions from guests and visitors without a group role are skipped')
    expect(links[1]).toContain('A deleted workflow')
  })

  it('names a link it could not read unknown, not deleted, while a node failed', async () => {
    flows.failed.value = [{ name: 'Node B' }]
    workspace = fakeWorkspace({ applet: { automation_ids: ['gone'] } })
    const { root } = await mountApp(Section)

    expect(content(root)).toContain('A workflow that could not be read')
    expect(content(root)).toContain('Workflows on Node B could not be read.')
  })

  it('links the wished workflow in one click', async () => {
    wishes.value = { automation: 'a2' }
    workspace = fakeWorkspace()
    const { root } = await mountApp(Section)
    await click(element(marked(root, 'data-applet-link-wish'), (node) => node.tag === 'button'))

    expect(linkAutomations.mock.calls[0]![1]).toEqual(['a2'])
    expect(has(root, 'data-applet-link-wish')).toBe(false)
  })

  it('with workflows off takes only a change that leaves no link', async () => {
    automationsOff.value = true
    workspace = fakeWorkspace({ features: { automations: false }, applet: { automation_ids: ['a1', 'a2'] } })
    const { root } = await mountApp(Section)

    expect(content(marked(root, 'data-applet-links-off'))).toContain('Links can only be removed all together meanwhile.')
    expect(has(root, 'data-applet-links-change')).toBe(false)
    expect(nodes(root).some((node) => String(node.props['aria-label'] ?? '').startsWith('Remove the link'))).toBe(false)
    await click(element(root, (node) => node.tag === 'button' && content(node).includes('Remove all')))
    await click(marked(root, 'data-confirm-go'))
    expect(linkAutomations.mock.calls[0]![1]).toEqual([])
  })
})
