import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as PagedList from '@/composables/usePagedList'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue, type HostNode } from '@/test/clientRender'
import * as Listing from '@/lib/automations/listing'
import * as Rights from '@/lib/automations/rights'
import * as Starting from '@/lib/automations/starting'
import * as Words from '@/lib/automations/words'

const route = reactive({ params: { automationId: 'F1' } as Record<string, string>, query: { node: 'n2' } as Record<string, string> })
const router = { push: vi.fn() }
const NOW = Date.parse('2026-12-01T12:00:00Z')
const flow = (extra: Record<string, unknown> = {}) => ({
  automation_id: 'F1', name: 'Count reads', group_id: 'g1', host_node: 'n2', lifecycle: 'active', approved_by: 'admin', pending: null,
  spec: { triggers: [{ kind: 'data_uploaded' }], conditions: { mode: 'all', items: [] }, stages: [], scope: { limits: {} } }, ...extra,
})
const events = {
  automation: shallowRef<Record<string, unknown> | null>(flow()),
  kept: shallowRef<Record<string, unknown>[]>([]),
  runs: shallowRef<Record<string, unknown>[]>([]),
  loadState: ref('ready'),
  error: ref<string | null>(null),
  acting: ref(''),
  reload: vi.fn(),
  start: vi.fn(),
  resume: vi.fn(),
}

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()),
})
const Empty = defineComponent(() => () => null)
const Shell = defineComponent({
  props: { state: String, emptyTitle: String },
  setup: (props, { slots }) => () => h('div', { 'data-shell': props.state }, props.state === 'empty' ? props.emptyTitle : [slots.filters?.(), slots.tools?.(), slots.default?.(), slots.footer?.()]),
})
const Chips = defineComponent({
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('nav', (props.options as Array<{ value: string; label: string; count: number }>).map((option) =>
    h('button', { 'data-chip': option.value, onClick: () => emit('update:modelValue', option.value) }, `${option.label} ${option.count}`))),
})
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const Link = defineComponent({
  inheritAttrs: false,
  props: { to: Object },
  setup: (props, { attrs, slots }) => () => h('a', { ...attrs, 'data-to': JSON.stringify(props.to) }, slots.default?.()),
})

const view = compileClientComponent(new URL('./WorkflowEventsView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Link, useRoute: () => route, useRouter: () => router },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/dashboard/PageHeader.vue': moduleDefault(defineComponent({ setup: (_, { slots }) => () => h('header', slots.actions?.()) })),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('section', { 'data-empty': props.title }, [props.title, slots.default?.()]) })),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Empty),
  '@/components/ui/FilterChips.vue': moduleDefault(Chips),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent({ props: { total: Number }, emits: ['update:page'], setup: (props, { emit }) => () => h('nav', { 'data-pager': props.total }, [h('button', { 'data-page-2': '', onClick: () => emit('update:page', 2) }, 'Page 2')]) })),
  '@/components/ui/ListShell.vue': moduleDefault(Shell),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SearchableSelect.vue': moduleDefault(Empty),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('em', props.state) })),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  '@/components/compute/starts/access': { useStartAccess: () => ({ access: () => ({ write: true, admin: false }), features: () => ({ automations: true, applets: true }) }) },
  '@/components/compute/starts/events': { useWorkflowEvents: () => events },
  '@/components/compute/starts/hosted': { useHostedWorkflows: () => ({ items: ref([]) }) },
  '@/components/compute/starts/names': { useStartNames: () => ({ names: { person: (id: string) => (id === 'u1' ? 'Lena' : null) }, want: vi.fn() }) },
  '@/components/compute/starts/MiddleText.vue': moduleDefault(defineComponent({ props: { text: String }, setup: (props) => () => h('span', props.text) })),
  '@/composables/aruna/effectiveFeatures': { featureAnswer: () => null },
  '@/composables/usePagedList': PagedList,
  '@/composables/useNow': { useNow: () => ref(NOW) },
  '@/lib/automations/listing': Listing,
  '@/lib/automations/refusals': { featureText: () => '' },
  '@/lib/automations/rights': Rights,
  '@/lib/automations/starting': Starting,
  '@/lib/automations/words': Words,
  '@/lib/formatCount': { formatCount: (value: number) => String(value) },
  '@/lib/utils': { formatBytes: (value: number) => `${value} B`, formatDateTime: (value: string) => value, truncateMiddle: (value: string) => value },
})

const upload = (key: string) => ({ kind: 'data_uploaded', bucket: 'reef', key, size_bytes: 12 })
const kept = (id: string, key: string, at: string) => ({ event_id: id, kind: 'data_uploaded', event: upload(key), resource: '', actor: 'u1', reason: 'paused', kept_at: at })
const started = (id: string, key: string, at: string, state = 'running') => ({ firing_id: id, trigger_kind: 'data_uploaded', trigger_event: upload(key), state, reason: state === 'skipped' ? 'A run for this file exists.' : null, created_at: at, stages: [] })
const rowKinds = (root: HostNode) => nodes(root).filter((node) => node.tag === 'tr' && node.props['data-event-row'] !== undefined).map((node) => String(node.props['data-event-row']))
const check = (box: HostNode) => (box.props.onChange as (event: { target: { checked: boolean } }) => void)({ target: { checked: true } })

beforeEach(() => {
  events.automation.value = flow()
  events.kept.value = [kept('E1', 'raw/a.fq', '2026-12-01T09:00:00Z'), kept('E2', 'raw/b.fq', '2026-11-20T09:00:00Z')]
  events.runs.value = [started('R1', 'raw/c.fq', '2026-12-01T10:00:00Z'), started('R2', 'raw/d.fq', '2026-12-01T08:00:00Z', 'skipped')]
  events.loadState.value = 'ready'
  events.start.mockReset().mockResolvedValue({ ok: true, text: 'One run started.', started: [{ firing_id: 'R9' }], skipped: [], left: 0 })
  router.push.mockClear()
})

describe('the events of a workflow', () => {
  it('lists kept events and starts together, newest first, with a count per outcome', async () => {
    const mounted = await mountApp(view)
    await flush()
    expect(rowKinds(mounted.root)).toEqual(['started', 'kept', 'skipped', 'kept'])
    expect(content(element(mounted.root, (node) => node.props['data-chip'] === 'kept'))).toBe('Kept 2')
    expect(content(element(mounted.root, (node) => node.props['data-chip'] === 'skipped'))).toBe('Skipped 1')
    expect(content(mounted.root)).toContain('By Lena')
    expect(content(mounted.root)).toContain('A run for this file exists.')
    mounted.app.unmount()
  })

  it('finds events by text and period and counts only what the filters show', async () => {
    const mounted = await mountApp(view)
    await flush()
    await typeValue(element(mounted.root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Find an event'), 'raw/b')
    expect(rowKinds(mounted.root)).toEqual(['kept'])
    expect(content(element(mounted.root, (node) => node.props['data-chip'] === 'started'))).toBe('Started a run 0')

    await typeValue(element(mounted.root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Find an event'), 'nothing like this')
    expect(content(element(mounted.root, (node) => node.props['data-empty'] !== undefined))).toContain('No matching events')
    mounted.app.unmount()
  })

  it('starts the chosen kept events and links the one run it started on the hosting node', async () => {
    const mounted = await mountApp(view)
    await flush()
    const boxes = nodes(mounted.root).filter((node) => node.tag === 'input' && node.props['aria-label'] === 'Choose this kept event')
    expect(boxes).toHaveLength(2)
    check(boxes[0]!)
    await flush()
    expect(content(mounted.root)).toContain('1 of 2 kept events chosen')
    await click(element(mounted.root, (node) => node.props['data-start-kept'] !== undefined))
    expect(events.start).toHaveBeenCalledWith(['E1'])
    const said = element(mounted.root, (node) => node.props['data-events-said'] !== undefined)
    expect(content(said)).toContain('One run started.')
    const open = element(said, (node) => node.tag === 'a')
    expect(JSON.parse(String(open.props['data-to']))).toEqual({ name: 'workflow-start', params: { startId: 'R9' }, query: { node: 'n2' } })
    expect(nodes(mounted.root).some((node) => node.props['data-start-kept'] !== undefined)).toBe(false)
    mounted.app.unmount()
  })

  it('warns when the node left some of the events and keeps those chosen', async () => {
    events.start.mockImplementationOnce(async () => {
      events.kept.value = events.kept.value.filter((entry) => entry.event_id !== 'E1')
      return { ok: true, text: '1 run started. 1 event was not started.', started: [{ firing_id: 'R9' }], skipped: [], left: 1 }
    })
    const mounted = await mountApp(view)
    await flush()
    check(element(mounted.root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Choose every kept event shown'))
    await flush()
    await click(button(mounted.root, 'Start 2 runs'))
    expect(element(mounted.root, (node) => node.props['data-events-said'] !== undefined).props.tone).toBe('warning')
    expect(content(mounted.root)).toContain('1 of 1 kept events chosen')
    mounted.app.unmount()
  })

  it('never starts a chosen event the filters hide', async () => {
    const mounted = await mountApp(view)
    await flush()
    check(element(mounted.root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Choose every kept event shown'))
    await flush()
    expect(content(mounted.root)).toContain('2 of 2 kept events chosen')
    await typeValue(element(mounted.root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Find an event'), 'raw/a')
    await click(button(mounted.root, 'Start 1 run'))
    expect(events.start).toHaveBeenCalledWith(['E1'])
    mounted.app.unmount()
  })

  it('offers no start while the workflow is paused and names a workflow that is gone', async () => {
    events.automation.value = flow({ lifecycle: 'paused' })
    const paused = await mountApp(view)
    await flush()
    expect(nodes(paused.root).some((node) => node.tag === 'input' && node.props.type === 'checkbox')).toBe(false)
    expect(content(paused.root)).toContain('Count reads is paused.')
    paused.app.unmount()

    events.loadState.value = 'missing'
    const gone = await mountApp(view)
    expect(content(gone.root)).toContain('Workflow unavailable')
    gone.app.unmount()
  })

  it('returns to page one after starting the only kept event on page two', async () => {
    events.runs.value = []
    events.kept.value = Array.from({ length: 11 }, (_, index) => kept(`E${index}`, `raw/f${index}.fq`, `2026-12-01T09:${String(index).padStart(2, '0')}:00Z`))
    events.start.mockImplementationOnce(async (ids: string[]) => {
      events.kept.value = events.kept.value.filter((entry) => !ids.includes(String(entry.event_id)))
      return { ok: true, text: 'One run started.', started: [{ firing_id: 'R99' }], skipped: [] }
    })
    const mounted = await mountApp(view)
    await flush()
    await click(element(mounted.root, (node) => node.props['data-chip'] === 'kept'))
    await click(element(mounted.root, (node) => node.props['data-page-2'] !== undefined))
    expect(rowKinds(mounted.root)).toHaveLength(1)
    check(element(mounted.root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Choose this kept event'))
    await flush()
    await click(element(mounted.root, (node) => node.props['data-start-kept'] !== undefined))
    expect(rowKinds(mounted.root)).toHaveLength(10)
    mounted.app.unmount()
  })
})
