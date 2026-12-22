import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, typeValue, type HostNode } from '@/test/clientRender'
import * as Rules from '@/lib/approvals/rules'
import type { ApprovalKind, ApprovalRow, PartState } from '@/lib/approvals/rules'
import * as Utils from '@/lib/utils'

const route = reactive<{ query: Record<string, string> }>({ query: {} })
const replace = vi.fn(async (to: { query?: Record<string, string> } | unknown) => {
  if (to && typeof to === 'object' && 'query' in to) route.query = (to as { query: Record<string, string> }).query
})

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const InputStub = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('input', { 'aria-label': 'Find a request', value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const ChipsStub = defineComponent({
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('div', (props.options as Array<{ value: string; label: string; count: number }>).map((option) =>
    h('button', { onClick: () => emit('update:modelValue', option.value) }, `${option.label} ${option.count}`))),
})
const NoticeStub = defineComponent((_, { slots }) => () => h('p', { role: 'note' }, slots.default?.()))
const EmptyStateStub = defineComponent({ props: { title: String, description: String }, setup: (props) => () => h('p', `${props.title}. ${props.description}`) })
const PagerStub = defineComponent({ props: { total: Number }, setup: (props) => () => h('nav', `pager of ${props.total}`) })
const SkeletonStub = defineComponent(() => () => h('p', 'loading'))
const opened: Array<{ name: string; props: Record<string, unknown> }> = []
const review = (name: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs }) => () => {
    opened.push({ name, props: attrs })
    return h('aside', `${name} ${attrs.open ? 'open' : 'closed'}`)
  },
})

const GroupApprovals = compileClientComponent(new URL('./GroupApprovals.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Passthrough, useRoute: () => route, useRouter: () => ({ replace }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/EmptyState.vue': moduleDefault(EmptyStateStub),
  '@/components/ui/FilterChips.vue': moduleDefault(ChipsStub),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/ListPager.vue': moduleDefault(PagerStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { info: String }, setup: (props) => () => h('h2', props.info) })),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(SkeletonStub),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  '@/components/compute/starts/access': { useStartAccess: () => ({ access: () => ({ admin: false, write: false }), features: () => ({}) }) },
  '@/components/plugins/PluginReview.vue': moduleDefault(review('plugin review')),
  '@/components/applets/versions/ReviewDialog.vue': moduleDefault(review('applet review')),
  '@/components/applets/access': { useAppletAccess: () => ({ access: () => ({ write: false }) }) },
  '@/components/plugins/usePlugins': { usePersonName: () => (id: string) => `Person ${id}` },
  '@/lib/approvals/rules': Rules,
  '@/lib/automations/rights': { mayDecide: () => false },
  '@/lib/plugins/rules': { groupPath: (realm: string, group: string) => `${realm}/${group}` },
  '@/lib/utils': Utils,
  './ReviewEntry.vue': moduleDefault(Empty),
  '@/composables/aruna/effectiveFeatures': { featureAnswer: () => null },
})

function pluginRow(index: number, name = `Plugin ${index}`): ApprovalRow {
  return { key: `plugin:i${index}`, kind: 'plugin', subject: 'plugin', install: { id: `i${index}` } as never, name, what: 'Version 2 asks for 1 new right.', by: { person: `u${index}` }, at: null, decides: true }
}

function appletRow(index: number): ApprovalRow {
  return { key: `applet:a${index}`, kind: 'applet', subject: 'applet', applet: { applet_id: `a${index}`, host_node: 'n1' } as never, name: `Viewer ${index}`, what: 'Asks for read access.', by: null, at: null, decides: false }
}

function approvals(rows: ApprovalRow[], states: Partial<Record<ApprovalKind, PartState>> = {}, failed: string[] = []) {
  const part = (kind: ApprovalKind) => ({ state: states[kind] ?? 'ready', failed: states[kind] === 'unknown' ? failed : [], offBy: null })
  return {
    parts: ref({ workflow: part('workflow'), plugin: part('plugin'), applet: part('applet') }),
    rows: ref(rows),
    settle: vi.fn(),
    reload: vi.fn(),
  }
}

async function shown(list: ReturnType<typeof approvals>) {
  return mountApp(GroupApprovals, { props: { approvals: list, groupId: 'g1', groupName: 'Reef', realmId: 'r1', groupAdmin: true } })
}

function rowNames(root: HostNode): string[] {
  return nodes(root).filter((node) => node.tag === 'tr' && node.props['data-approval-row']).map((node) => String(node.props['data-approval-row']))
}

beforeEach(() => {
  vi.clearAllMocks()
  route.query = {}
  opened.length = 0
})

describe('the approvals of a group', () => {
  it('says who decides and that nothing waits once every kind answered', async () => {
    const { root, app } = await shown(approvals([], { plugin: 'refused' }))
    const text = content(root)
    expect(text).toContain('A group admin of Reef decides workflows, runs that wait at a step and plugin updates.')
    expect(text).toContain('Plugin updates show only to a group admin.')
    expect(text).toContain('Nothing waits for approval. Workflows and applet versions that wait in Reef show here.')
    app.unmount()
  })

  it('finds a request by its words and by its kind, and clears the filters', async () => {
    const { root, app } = await shown(approvals([pluginRow(1, 'Fastq checker'), pluginRow(2, 'Plate reader'), appletRow(3)]))
    expect(rowNames(root)).toEqual(['Fastq checker', 'Plate reader', 'Viewer 3'])
    await typeValue(nodes(root).find((node) => node.tag === 'input')!, 'plate')
    expect(rowNames(root)).toEqual(['Plate reader'])
    await typeValue(nodes(root).find((node) => node.tag === 'input')!, 'nothing like it')
    expect(content(root)).toContain('Nothing matches.')
    await click(button(root, 'Clear filters'))
    await click(button(root, 'Applet versions 1'))
    expect(rowNames(root)).toEqual(['Viewer 3'])
    app.unmount()
  })

  it('pages more than ten requests', async () => {
    const { root, app } = await shown(approvals(Array.from({ length: 12 }, (_, index) => pluginRow(index + 1))))
    expect(rowNames(root)).toHaveLength(10)
    expect(content(root)).toContain('pager of 12')
    app.unmount()
  })

  it('names a kind that is not known and reads again on Retry', async () => {
    const list = approvals([], { applet: 'unknown' }, ['node-2'])
    const { root, app } = await shown(list)
    const text = content(root)
    expect(text).toContain('Applet versions that wait for approval are not known here. node-2 did not answer.')
    expect(text).not.toContain('Nothing waits for approval')
    await click(button(root, 'Retry'))
    expect(list.reload).toHaveBeenCalledOnce()
    app.unmount()
  })

  it('opens the review the address names and says the outcome after it', async () => {
    route.query = { open: 'plugin:i2', tab: 'approvals' }
    const list = approvals([pluginRow(1), pluginRow(2, 'Plate reader')])
    const { root, app } = await shown(list)
    await flush()
    expect(replace).toHaveBeenCalledWith({ query: { tab: 'approvals' } })
    expect(content(root)).toContain('plugin review open')
    const last = opened.at(-1)!
    expect(last.props['install-id']).toBe('i2')
    ;(last.props.onDecided as (outcome: string, install: unknown) => void)('approve', { id: 'i2' })
    await flush()
    expect(content(root)).toContain('Approved Plate reader.')
    expect(list.settle).toHaveBeenCalledWith({ id: 'i2' })
    app.unmount()
  })

  it('says when the request the address names no longer waits', async () => {
    route.query = { open: 'plugin:gone' }
    const { root, app } = await shown(approvals([pluginRow(1)]))
    await flush()
    expect(content(root)).toContain('This request no longer waits for approval.')
    app.unmount()
  })
})
