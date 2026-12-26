import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuditPage, AuditRecord } from '@/lib/api'
import * as PagedList from '@/composables/usePagedList'
import * as Utils from '@/lib/utils'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'

const route = reactive<{ query: Record<string, string> }>({ query: {} })
const replace = vi.fn((to: { query: Record<string, string> }) => {
  route.query = to.query
  return Promise.resolve()
})
const listGroupAudit = vi.fn<(groupId: string, query: Record<string, unknown>) => Promise<AuditPage>>()
const resolveUsers = vi.fn(() => Promise.resolve([]))

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const ListShellStub = defineComponent({
  props: { state: String, emptyTitle: String, error: String },
  setup: (props, { slots }) => () =>
    h('div', { 'data-state': props.state }, props.state === 'ready' ? [slots.filters?.(), slots.default?.(), slots.footer?.()] : [props.emptyTitle ?? '', props.error ?? '']),
})
// A field that hands a chosen or typed value back, by its accessible name.
const FieldStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, 'data-options': (props.options as Array<{ label: string }> | undefined)?.map((option) => option.label).join('|'), onInput: (value: string) => emit('update:modelValue', value) }),
})
const LinkStub = defineComponent({
  props: { to: Object },
  setup: (props, { slots }) => () => h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()),
})

const trail = compileClientComponent(new URL('./GroupAuditTrail.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: LinkStub, useRoute: () => route, useRouter: () => ({ replace }) },
  '@lucide/vue': new Proxy({}, { get: () => Slotted('i') }),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })),
  '@/components/ui/Input.vue': moduleDefault(FieldStub),
  '@/components/ui/Select.vue': moduleDefault(FieldStub),
  '@/components/ui/ListPager.vue': moduleDefault(Slotted('nav')),
  '@/components/ui/ListShell.vue': moduleDefault(ListShellStub),
  '@/components/ui/NodeLabel.vue': moduleDefault(defineComponent({ props: { nodeId: String }, setup: (p) => () => h('span', p.nodeId) })),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/composables/useAruna': { useAruna: () => ({ listGroupAudit, sessionEpoch: ref(1) }) },
  '@/composables/usePagedList': PagedList,
  '@/composables/useUserDirectory': {
    useUserDirectory: () => ({ resolveUsers, cachedUser: (id: string) => (id === 'u-1' ? { user_id: 'u-1', name: 'Ada' } : null) }),
  },
  '@/lib/utils': Utils,
})

function record(extra: Partial<AuditRecord> = {}): AuditRecord {
  return {
    group_id: 'g1', document_id: 'doc-1', graph_iri: 'https://w3id.org/aruna/doc-1', user_id: 'u-1',
    node_id: 'node-a', operation: 'replace_rocrate', occurred_at_ms: 1_775_744_591_123, ...extra,
  }
}

function page(extra: Partial<AuditPage> = {}): AuditPage {
  return { records: [record()], partial: false, missing_overflow: 0, ...extra }
}

const mountedApps: Array<{ unmount: () => void }> = []

async function render(revision = ref(0)) {
  const mounted = await mountApp(defineComponent({ setup: () => () => h(trail, { groupId: 'g1', revision: revision.value }) }))
  mountedApps.push(mounted.app)
  await flush()
  return mounted.root
}

const field = (root: Awaited<ReturnType<typeof render>>, label: string) => element(root, (node) => node.props['aria-label'] === label)
async function type(root: Awaited<ReturnType<typeof render>>, label: string, value: string) {
  ;(field(root, label).props.onInput as (value: string) => void)(value)
  await flush()
}

afterEach(() => {
  for (const app of mountedApps.splice(0)) app.unmount()
})

beforeEach(() => {
  route.query = {}
  replace.mockClear()
  listGroupAudit.mockReset()
})

describe('group audit trail', () => {
  it('lists what changed and who changed it, and reads again on a refresh', async () => {
    listGroupAudit.mockResolvedValue(page())
    const revision = ref(0)
    const root = await render(revision)

    expect(listGroupAudit).toHaveBeenCalledWith('g1', { documentId: undefined, cursor: undefined, limit: 50 })
    expect(content(root)).toContain('Saved dataset')
    expect(content(root)).toContain('Ada')

    listGroupAudit.mockResolvedValue(page({ records: [record({ operation: 'delete' })] }))
    revision.value++
    await flush()
    await flush()
    expect(content(root)).toContain('Deleted dataset')
  })

  it('shows a trail that fits one page newest first and keeps the order of a longer one', async () => {
    const two = [record({ operation: 'create', occurred_at_ms: 1 }), record({ operation: 'delete', occurred_at_ms: 2 })]
    listGroupAudit.mockResolvedValueOnce(page({ records: two }))
    const short = content(await render())
    expect(short.indexOf('Deleted dataset')).toBeLessThan(short.indexOf('Created dataset'))

    listGroupAudit.mockResolvedValueOnce(page({ records: two, next_cursor: 'c-1' }))
    const long = content(await render())
    expect(long.indexOf('Created dataset')).toBeLessThan(long.indexOf('Deleted dataset'))
    expect(long).toContain('Time, oldest first')
  })

  it('continues the trail with the cursor', async () => {
    listGroupAudit.mockResolvedValueOnce(page({ next_cursor: 'c-1' }))
    listGroupAudit.mockResolvedValueOnce(page({ records: [record({ operation: 'delete' })] }))
    const root = await render()

    await click(element(root, (node) => node.tag === 'button' && content(node).includes('Load more')))
    await flush()

    expect(listGroupAudit).toHaveBeenLastCalledWith('g1', { documentId: undefined, cursor: 'c-1', limit: 50 })
    expect(content(root)).toContain('Deleted dataset')
  })

  it('says a partial page may miss records', async () => {
    listGroupAudit.mockResolvedValue(page({ partial: true, missing_nodes: ['node-b'], missing_overflow: 2 }))
    const root = await render()

    expect(content(root)).toContain('3 nodes did not answer, so records may be missing.')
    expect(content(root)).not.toContain('Load more')
  })

  it('never calls a trail empty that was not read completely, and names no number of nodes it does not know', async () => {
    listGroupAudit.mockResolvedValue(page({ records: [], partial: true }))
    const root = await render()

    expect(content(root)).toContain('The audit trail could not be read completely, so records may be missing.')
    expect(content(root)).not.toContain('0 nodes')
    expect(content(root)).toContain('No records read')
    expect(content(root)).not.toContain('No audit records')
  })

  it('lets the node narrow a trail that is longer than the records read', async () => {
    listGroupAudit.mockResolvedValueOnce(page())
    const complete = await render()
    expect(nodes(complete).some((node) => node.props['aria-label'] === 'Show one dataset')).toBe(false)

    listGroupAudit.mockResolvedValue(page({ next_cursor: 'c-1' }))
    const root = await render()
    await type(root, 'Show one dataset', 'doc-1')

    expect(replace).toHaveBeenCalledWith({ query: { audit_dataset: 'doc-1' } })
    expect(listGroupAudit).toHaveBeenLastCalledWith('g1', { documentId: 'doc-1', cursor: undefined, limit: 50 })
    expect(content(root)).toContain('Showing one dataset')
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Show one dataset')).toBe(false)
  })

  it('finds records by text, action and person among those read', async () => {
    listGroupAudit.mockResolvedValue(page({ records: [
      record({ operation: 'create', document_id: 'doc-1' }),
      record({ operation: 'delete', document_id: 'doc-2', user_id: 'user-without-a-name' }),
    ] }))
    const root = await render()
    const table = () => content(element(root, (node) => node.tag === 'tbody'))
    expect(field(root, 'Filter the records by action').props['data-options']).toBe('All|Created dataset|Deleted dataset')

    await type(root, 'Filter the records by action', 'delete')
    expect(table()).toContain('Deleted dataset')
    expect(table()).not.toContain('Created dataset')
    await type(root, 'Filter the records by person', 'u-1')
    expect(content(root)).toContain('No record matches')
    await type(root, 'Filter the records by action', '')
    expect(table()).toContain('Created dataset')
    expect(table()).not.toContain('Deleted dataset')
    await type(root, 'Filter the records by person', '')
    await type(root, 'Find a record', 'DOC-2')
    expect(table()).not.toContain('Created dataset')
  })

  it('drops an answer for a filter that is no longer chosen', async () => {
    let answerOld: (value: AuditPage) => void = () => undefined
    listGroupAudit.mockReturnValueOnce(new Promise((resolve) => (answerOld = resolve)))
    listGroupAudit.mockResolvedValueOnce(page({ records: [record({ document_id: 'doc-2', operation: 'create' })] }))
    const root = await render()

    route.query = { audit_dataset: 'doc-2' }
    await flush()
    answerOld(page({ records: [record({ operation: 'delete' })] }))
    await flush()

    expect(content(root)).toContain('Created dataset')
    expect(content(root)).not.toContain('Deleted dataset')
  })
})
