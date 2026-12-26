import * as VueRuntime from 'vue'
import { defineComponent, h, ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api'
import * as Tes from '@/lib/tes'
import { SESSION_RUNTIME_TAG, SESSION_TAG, SESSION_TAG_VALUE } from '@/lib/notebook/submit'
import type { HeldTask } from './monitor'

const { sessionRows } = await import('./monitor')

const sessionEpoch = ref(1)
const items = shallowRef<HeldTask[]>([])
const failed = ref<Array<{ nodeId: string | null; name: string }>>([])
const loaded = ref(true)
const reload = vi.fn(async () => {})
const notebooks = ref([{ bucket: 'reef', key: 'analysis/coral.ipynb', nodeId: 'n2' }])
const finderState = ref<'idle' | 'loading' | 'ready' | 'error'>('ready')
const endSession = vi.fn()
const nodeClientReady = vi.fn(async (nodeId: string | null) => ({ baseUrl: `https://${nodeId ?? 'here'}.test/api/v1` }))

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()),
})
const Empty = defineComponent(() => () => null)
const Shell = defineComponent({
  props: { state: String, emptyTitle: String },
  setup: (props, { slots }) => () => h('div', { 'data-shell': props.state }, props.state === 'empty' ? props.emptyTitle : [slots.default?.(), slots.footer?.()]),
})
const Pill = defineComponent({ props: { state: String }, setup: (props) => () => h('em', props.state) })
const Link = defineComponent({
  props: { to: Object },
  setup: (props, { attrs, slots }) => () => h('a', { ...attrs, 'data-to': JSON.stringify(props.to) }, slots.default?.()),
})
const Confirm = defineComponent({
  props: { open: Boolean, title: String, description: String, error: String, busy: Boolean },
  emits: ['confirm', 'update:open'],
  setup: (props, { emit }) => () => (props.open
    ? h('aside', { 'data-confirm': props.title }, [props.description, props.error ? h('p', { 'data-confirm-error': '' }, props.error) : null, h('button', { onClick: () => emit('confirm') }, 'Stop kernel')])
    : null),
})

const SessionsCard = compileClientComponent(new URL('./SessionsCard.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Link },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(Confirm),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Plain('button')),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Plain('div')),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent({ emits: ['update:page'], setup: (_, { emit }) => () => h('button', { 'data-next-page': '', onClick: () => emit('update:page', 2) }) })),
  '@/components/ui/ListShell.vue': moduleDefault(Shell),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/StatusPill.vue': moduleDefault(Pill),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  '@/composables/aruna/state': { nodeClientReady, sessionEpoch },
  '@/composables/useNotebookFinder': { useNotebookFinder: () => ({ load: vi.fn(), state: finderState, notebooks }) },
  '@/composables/useNow': { useNow: () => ref(Date.parse('2026-12-01T12:00:00Z')) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string | null) => (id === 'n2' ? 'Giessen 2' : 'Giessen 1') }) },
  '@/lib/notebook/session': { endSession, sessionEnded: (cause: unknown) => cause instanceof ApiError && cause.status === 409 },
  '@/lib/notebook/runtimes': { sessionRuntimeById: (id: string) => (id === 'python' ? { label: 'Python' } : undefined) },
  '@/lib/notebook/submit': { SESSION_RUNTIME_TAG },
  '@/lib/poll': { follow: () => () => {}, onWake: () => () => {} },
  '@/lib/tes': Tes,
  '@/lib/utils': { errorMessage: (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)), formatDateTime: (value: string) => value },
  './monitor': { sessionRows, useGroupTasks: () => ({ items, failed, loaded, reload }) },
})

const session = (id: string, name: string, state: Tes.TesState, extra: Partial<Tes.TesTask> = {}): HeldTask => ({
  nodeId: 'n2',
  task: {
    id, name, state, creation_time: '2026-12-01T10:00:00Z',
    tags: { [SESSION_TAG]: SESSION_TAG_VALUE, [SESSION_RUNTIME_TAG]: 'python', [Tes.TES_GROUP_TAG]: 'g1' },
    logs: [{ start_time: '2026-12-01T10:01:00Z', ...(state === 'COMPLETE' ? { end_time: '2026-12-01T11:00:00Z' } : {}) }],
    ...extra,
  } as Tes.TesTask,
})
const row = (root: HostNode, name: string) => element(root, (node) => node.tag === 'tr' && node.props['data-session-row'] === name)

beforeEach(() => {
  items.value = [session('S2', 'coral.ipynb', 'RUNNING'), session('S1', 'coral.ipynb', 'COMPLETE', { creation_time: '2026-12-01T08:00:00Z' }), session('S3', 'soil.ipynb', 'COMPLETE')]
  failed.value = []
  loaded.value = true
  finderState.value = 'ready'
  endSession.mockReset().mockResolvedValue(undefined)
  reload.mockClear()
  nodeClientReady.mockClear()
})

describe('the notebook sessions of the Monitor', () => {
  it('lists each notebook once with its latest session, and opens or starts it from its file', async () => {
    const mounted = await mountApp(SessionsCard, { props: { groupId: 'g1' } })
    await flush()

    const coral = row(mounted.root, 'coral')
    expect(content(coral)).toContain('Running')
    expect(content(coral)).toContain('Python on Giessen 2, since 2026-12-01T10:01:00Z')
    const open = element(coral, (node) => node.props['data-session-open'] === 'coral')
    expect(content(open).trim()).toBe('Open')
    expect(JSON.parse(String(open.props['data-to']))).toEqual({ name: 'notebook', params: { bucketId: 'reef', key: 'analysis/coral.ipynb' }, query: { group: 'g1', node: 'n2' } })
    // A stopped notebook without one matching file offers neither Open nor Start nor Stop.
    const soil = row(mounted.root, 'soil')
    expect(content(soil)).toContain('Stopped')
    expect(nodes(soil).some((node) => node.props['data-session-open'] !== undefined || node.props['data-session-stop'] !== undefined)).toBe(false)
    expect(content(element(mounted.root, (node) => node.props['data-sessions-count'] !== undefined))).toBe('2 notebooks')
    mounted.app.unmount()
  })

  it('goes back to the first page when the list gets too short for the second', async () => {
    items.value = Array.from({ length: 11 }, (_, index) => session(`S${index}`, `book${index}.ipynb`, 'COMPLETE'))
    const mounted = await mountApp(SessionsCard, { props: { groupId: 'g1' } })
    await flush()
    await click(element(mounted.root, (node) => node.props['data-next-page'] !== undefined))
    expect(nodes(mounted.root).filter((node) => node.props['data-session-row'] !== undefined)).toHaveLength(1)
    items.value = items.value.slice(1)
    await flush()
    expect(nodes(mounted.root).filter((node) => node.props['data-session-row'] !== undefined)).toHaveLength(10)
    mounted.app.unmount()
  })

  it('stops a kernel only after the confirmation, on the node that runs it', async () => {
    const mounted = await mountApp(SessionsCard, { props: { groupId: 'g1' } })
    await flush()
    await click(element(row(mounted.root, 'coral'), (node) => node.props['data-session-stop'] !== undefined))
    expect(endSession).not.toHaveBeenCalled()
    expect(content(element(mounted.root, (node) => node.props['data-confirm'] === 'Stop kernel for coral'))).toContain('The kernel on Giessen 2 stops.')

    await click(button(mounted.root, 'Stop kernel'))
    expect(nodeClientReady).toHaveBeenCalledWith('n2', 1)
    expect(endSession).toHaveBeenCalledWith('S2', { baseUrl: 'https://n2.test/api/v1' })
    expect(content(element(mounted.root, (node) => node.props['data-sessions-said'] !== undefined))).toBe('The kernel of coral stops.')
    expect(nodes(mounted.root).some((node) => node.props['data-confirm'] !== undefined)).toBe(false)
    expect(reload).toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('counts a session that already ended as stopped, and keeps the dialog with the reason on a failure', async () => {
    endSession.mockRejectedValueOnce(new ApiError(409, 'session ended'))
    const ended = await mountApp(SessionsCard, { props: { groupId: 'g1' } })
    await flush()
    await click(element(row(ended.root, 'coral'), (node) => node.props['data-session-stop'] !== undefined))
    await click(button(ended.root, 'Stop kernel'))
    expect(content(ended.root)).toContain('The kernel of coral stops.')
    ended.app.unmount()

    endSession.mockRejectedValueOnce(new Error('node unreachable'))
    const mounted = await mountApp(SessionsCard, { props: { groupId: 'g1' } })
    await flush()
    await click(element(row(mounted.root, 'coral'), (node) => node.props['data-session-stop'] !== undefined))
    await click(button(mounted.root, 'Stop kernel'))
    expect(content(element(mounted.root, (node) => node.props['data-confirm-error'] !== undefined))).toBe('node unreachable')
    expect(content(mounted.root)).not.toContain('The kernel of coral stops.')
    mounted.app.unmount()
  })

  it('names a node that did not answer and never shows its sessions as none', async () => {
    failed.value = [{ nodeId: 'n3', name: 'Giessen 3' }]
    const mounted = await mountApp(SessionsCard, { props: { groupId: 'g1' } })
    await flush()
    expect(content(mounted.root)).toContain('Notebook sessions on Giessen 3 could not be read.')
    expect(content(element(mounted.root, (node) => node.props['data-sessions-count'] !== undefined))).toBe('2 of an unknown number of notebooks')

    items.value = []
    await flush()
    expect(nodes(mounted.root).some((node) => node.props['data-shell'] !== undefined)).toBe(false)
    expect(content(mounted.root)).not.toContain('No notebook sessions')
    mounted.app.unmount()
  })
})
