import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue, type HostNode } from '@/test/clientRender'
import { isHexKey, type QuarantinePage, type QuarantinePruneResult, type QuarantineQuery, type QuarantineRecord } from '@/lib/quarantine'
import * as Utils from '@/lib/utils'

const listQuarantine = vi.fn<(query: QuarantineQuery, client: object) => Promise<QuarantinePage>>()
const pruneQuarantine = vi.fn<(query: QuarantineQuery, client: object) => Promise<QuarantinePruneResult>>()
const ackQuarantine = vi.fn(async (id: string) => ({ ...record(id), acknowledged: true }))
const readQuarantine = vi.fn(async (id: string) => ({ record: record(id) }))
const canManageQuarantine = ref(true)

const USAGE = { records: 3, bytes: 300, max_records: 1000, max_bytes: 4096 }

function record(id: string): QuarantineRecord {
  return { id, topic: 'ab', actor: 'node-a', actor_seq: 1, family: 'bucket', target: `target-${id}`, reason: `reason ${id}`, quarantined_at_ms: 1_700_000_000_000, acknowledged: false, event_bytes: 100 }
}

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const InputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { id: attrs.id, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const titled = defineComponent({ props: { title: String, description: String, message: String }, setup: (props, { slots }) => () => h('div', [props.title, props.description, props.message, slots.default?.()].filter(Boolean)) })
const DialogStub = defineComponent({ props: { open: Boolean }, setup: (props, { slots }) => () => (props.open ? h('dialog', slots.default?.()) : null) })
const HeadingStub = defineComponent((_, { slots }) => () => h('h2', [slots.actions?.()]))
const HeaderStub = defineComponent((_, { slots }) => () => h('header', slots.actions?.()))

const AdminQuarantineView = compileClientComponent(new URL('./AdminQuarantineView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Passthrough },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@vueuse/core': { useDebounceFn: (run: (value: string) => void) => run },
  '@/components/dashboard/PageHeader.vue': moduleDefault(HeaderStub),
  '@/components/ui/Badge.vue': moduleDefault(Passthrough),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/settings/SectionBar.vue': moduleDefault(defineComponent({ props: { count: String }, setup: (props, { slots }) => () => h('header', { 'data-count': props.count }, [slots.default?.(), slots.actions?.()]) })),
  '@/components/ui/StatusMark.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('span', props.state) })),
  '@/components/ui/RefreshButton.vue': moduleDefault(Empty),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogFooter.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogClose.vue': moduleDefault(Passthrough),
  '@/components/ui/EmptyState.vue': moduleDefault(titled),
  '@/components/ui/ErrorPanel.vue': moduleDefault(titled),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(titled),
  '@/composables/useAruna': {
    useAruna: () => ({ bootstrapped: ref(true), currentUser: ref({ id: 'u1' }), canManageQuarantine, apiBaseUrl: ref('https://node.test'), authToken: ref('T') }),
  },
  '@/composables/useAuth': { useAuth: () => ({ isAuthenticated: ref(true) }) },
  '@/composables/useRefresh': { useRefresh: (run: () => Promise<void>) => ({ busy: ref(false), refresh: run }) },
  '@/lib/quarantine': { ackQuarantine, isHexKey, listQuarantine, pruneQuarantine, readQuarantine },
  '@/lib/utils': Utils,
})

function targets(root: HostNode): string[] {
  return nodes(root).filter((node) => node.tag === 'span' && /^target-/.test(content(node).trim())).map((node) => content(node).trim())
}

function byLabel(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.props['aria-label'] === label)
}

beforeEach(() => {
  vi.clearAllMocks()
  canManageQuarantine.value = true
  listQuarantine.mockImplementation(async (query) => {
    if (query.topic) return { records: [record('t1')], usage: USAGE }
    if (query.cursor === 'c1') return { records: [record('r3')], usage: USAGE }
    return { records: [record('r1'), record('r2')], next_cursor: 'c1', usage: USAGE }
  })
})

describe('the sync quarantine', () => {
  it('pages with the cursor of each page and goes back to the first', async () => {
    const { root, app } = await mountApp(AdminQuarantineView)
    expect(listQuarantine).toHaveBeenCalledWith({ cursor: undefined, topic: undefined, limit: 25 }, { baseUrl: 'https://node.test', token: 'T' })
    expect(targets(root)).toEqual(['target-r1', 'target-r2'])
    expect(content(root)).toContain('Page 1')

    await click(byLabel(root, 'Next page'))
    expect(listQuarantine).toHaveBeenLastCalledWith({ cursor: 'c1', topic: undefined, limit: 25 }, expect.anything())
    expect(targets(root)).toEqual(['target-r3'])
    expect(byLabel(root, 'Next page').props.disabled).toBe(true)

    await click(byLabel(root, 'Previous page'))
    expect(listQuarantine).toHaveBeenLastCalledWith({ cursor: undefined, topic: undefined, limit: 25 }, expect.anything())
    expect(targets(root)).toEqual(['target-r1', 'target-r2'])
    app.unmount()
  })

  it('filters by a hex topic and holds back one that is not hex', async () => {
    const { root, app } = await mountApp(AdminQuarantineView)
    const filter = element(root, (node) => node.tag === 'input' && node.props.id === 'quarantine-topic-filter')
    await typeValue(filter, 'xyz')
    expect(content(root)).toContain('Filter inactive. Enter even-length hex.')
    expect(listQuarantine).toHaveBeenCalledTimes(1)

    await typeValue(filter, ' abcd ')
    expect(listQuarantine).toHaveBeenLastCalledWith({ cursor: undefined, topic: 'abcd', limit: 25 }, expect.anything())
    expect(targets(root)).toEqual(['target-t1'])
    app.unmount()
  })

  it('prunes only the topics that the filter shows and that the dialog names', async () => {
    pruneQuarantine.mockResolvedValue({ pruned: 0, scanned: 0, usage: USAGE })
    const { root, app } = await mountApp(AdminQuarantineView)
    const filter = element(root, (node) => node.tag === 'input' && node.props.id === 'quarantine-topic-filter')
    await typeValue(filter, 'abcd')
    await typeValue(filter, 'abcd1')
    expect(button(root, 'Prune acknowledged').props.disabled).toBe(true)

    await typeValue(filter, 'abcd')
    await click(button(root, 'Prune acknowledged'))
    expect(content(root)).toContain('topics that start with abcd')
    await typeValue(filter, '')
    await click(button(root, 'Prune one pass'))
    expect(pruneQuarantine).toHaveBeenLastCalledWith({ cursor: undefined, topic: 'abcd', limit: 200 }, expect.anything())
    app.unmount()
  })

  it('prunes in passes until no record is left unscanned and reads page one again', async () => {
    pruneQuarantine.mockResolvedValueOnce({ pruned: 2, scanned: 200, next_cursor: 'p1', usage: { ...USAGE, records: 1 } })
    pruneQuarantine.mockResolvedValueOnce({ pruned: 1, scanned: 5, usage: { ...USAGE, records: 0 } })
    const { root, app } = await mountApp(AdminQuarantineView)
    await click(byLabel(root, 'Next page'))
    expect(content(root)).toContain('Page 2')
    await click(button(root, 'Prune acknowledged'))
    await click(button(root, 'Prune one pass'))
    expect(pruneQuarantine).toHaveBeenLastCalledWith({ cursor: undefined, topic: undefined, limit: 200 }, expect.anything())
    expect(content(root)).toContain('Removed 2 of 200 scanned records.')
    expect(content(root)).toContain('More records remain unscanned.')
    expect(content(root)).toContain('Page 1')
    expect(content(root)).not.toContain('Page 2')

    await click(button(root, 'Continue prune'))
    expect(pruneQuarantine).toHaveBeenLastCalledWith({ cursor: 'p1', topic: undefined, limit: 200 }, expect.anything())
    expect(content(root)).toContain('Removed 3 of 205 scanned records.')
    expect(content(root)).toContain('Scan complete')
    expect(nodes(root).some((node) => node.tag === 'button' && content(node).includes('Continue prune'))).toBe(false)
    app.unmount()
  })

  it('shows a failed prune pass in the dialog', async () => {
    pruneQuarantine.mockRejectedValueOnce(new Error('The node is busy'))
    const { root, app } = await mountApp(AdminQuarantineView)
    await click(button(root, 'Prune acknowledged'))
    await click(button(root, 'Prune one pass'))
    expect(content(root)).toContain('The node is busy')
    expect(button(root, 'Prune one pass').props.disabled).toBe(false)
    app.unmount()
  })

  it('acknowledges a record in place', async () => {
    const { root, app } = await mountApp(AdminQuarantineView)
    expect(content(root)).toContain('Unreviewed')
    await click(button(root, 'Acknowledge'))
    expect(ackQuarantine).toHaveBeenCalledWith('r1', expect.anything())
    await flush()
    expect(nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === 'Acknowledge')).toHaveLength(1)
    app.unmount()
  })

  it('names the missing permission instead of reading the list', async () => {
    canManageQuarantine.value = false
    const { root, app } = await mountApp(AdminQuarantineView)
    expect(content(root)).toContain('Realm admin access required')
    expect(listQuarantine).not.toHaveBeenCalled()
    app.unmount()
  })
})
