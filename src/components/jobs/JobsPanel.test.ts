import * as VueRuntime from 'vue'
import { computed, defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Jobs from '@/lib/jobs'
import { BUILD_KIND } from '@/lib/applets/builds'
import { formatCount } from '@/lib/formatCount'
import { STATE_WORDS } from '@/lib/terms'
import * as Utils from '@/lib/utils'

const route = reactive<{ name: string; params: Record<string, string>; query: Record<string, string | undefined> }>({ name: 'admin', params: {}, query: {} })
const push = vi.fn()
const listed = ref<Array<Record<string, unknown>>>([])
const listState = ref('ready')
const remoteFailed = ref(0)
const failedBases = ref<string[]>([])
const load = vi.fn()
const loadMore = vi.fn()
const hasMore = ref(false)

const Empty = defineComponent(() => () => null)
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const NoticeStub = defineComponent((_, { slots }) => () => h('div', { role: 'note' }, slots.default?.()))
const EmptyStateStub = defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })
const ShellStub = defineComponent({
  props: { state: String, error: String, emptyTitle: String },
  setup: (props, { slots }) => () => h('section', [
    slots.filters?.(),
    props.state === 'error' ? props.error : props.state === 'empty' ? props.emptyTitle : props.state === 'ready' ? slots.default?.() : 'loading',
    slots.footer?.(),
  ]),
})
const ChipsStub = defineComponent({
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('div', (props.options as Array<{ value: string; label: string; count?: number }>).map((option) =>
    h('button', { 'data-chip': option.value, onClick: () => emit('update:modelValue', option.value) }, `${option.label}${option.count === undefined ? '' : ` ${option.count}`}`))),
})
const details: Array<Record<string, unknown>> = []
const DetailStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs }) => () => {
  details.push(attrs)
  return h('aside', `detail ${attrs['job-id']} on ${attrs['node-id'] ?? 'this node'}`)
} })

const JobsPanel = compileClientComponent(new URL('./JobsPanel.vue', import.meta.url), {
  vue: VueRuntime,
  '@/lib/stateBadge': { stateTone: () => 'idle' },
  'vue-router': { useRoute: () => route, useRouter: () => ({ push }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Badge.vue': moduleDefault(defineComponent((_, { slots }) => () => h('span', slots.default?.()))),
  '@/components/ui/FilterChips.vue': moduleDefault(ChipsStub),
  '@/components/ui/ListShell.vue': moduleDefault(ShellStub),
  '@/components/ui/ListSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(EmptyStateStub),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/Progress.vue': moduleDefault(Empty),
  '@/components/jobs/JobStateBadge.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('span', props.state) })),
  '@/components/jobs/JobDetailPanel.vue': moduleDefault(DetailStub),
  '@/composables/useJobs': {
    useJobsList: () => ({ jobs: listed, listState, listError: ref(null), hasMore, remoteFailed, failedBases, loadingMore: ref(false), moreError: ref(null), lastPollError: ref(null), load, loadMore }),
  },
  '@/composables/useAruna': { useAruna: () => ({ authToken: ref('T') }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ targets: ref([{ name: 'Lab node', apiBase: 'https://lab.test', isLocal: false }]) }) },
  '@/composables/useRefresh': { useRefresh: (run: () => void) => ({ refresh: run }) },
  '@/composables/useFirstPaint': { useFirstPaint: (ready: () => boolean) => computed(ready) },
  '@/lib/jobs': Jobs,
  '@/lib/applets/builds': { BUILD_KIND },
  '@/lib/formatCount': { formatCount },
  '@/lib/terms': { STATE_WORDS },
  '@/lib/utils': Utils,
})

const job = (job_id: string, kind: string, state: string) => ({ job_id, kind, state, attempts: 1, created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:05:00Z', progress: { current: 2, total: 4, unit: 'files' } })

function rows(root: HostNode): string[] {
  return nodes(root).filter((node) => node.tag === 'tr' && 'data-job-row' in node.props).map((node) => content(node))
}

beforeEach(() => {
  vi.clearAllMocks()
  details.length = 0
  route.name = 'admin'
  route.params = {}
  route.query = { tab: 'jobs' }
  listed.value = [job('j1', 'staging', 'running'), job('j2', 'execution', 'failed'), job('j3', 'staging', 'succeeded')]
  listState.value = 'ready'
  remoteFailed.value = 0
  failedBases.value = []
  hasMore.value = false
})

describe('the system jobs list', () => {
  it('filters the loaded jobs by state group and says when a group is empty', async () => {
    const { root, app } = await mountApp(JobsPanel)
    expect(load).toHaveBeenCalledOnce()
    expect(rows(root)).toHaveLength(3)
    expect(content(element(root, (node) => node.props['data-chip'] === 'failed'))).toBe('Failed 1')
    await click(element(root, (node) => node.props['data-chip'] === 'failed'))
    expect(rows(root)).toHaveLength(1)
    expect(rows(root)[0]).toContain('Tool run')
    // A state without a job is no choice; the chosen one stays when its last job leaves the list.
    expect(nodes(root).some((node) => node.props['data-chip'] === 'cancelled')).toBe(false)
    listed.value = listed.value.filter((entry) => entry.state !== 'failed')
    await flush()
    expect(content(root)).toContain('No failed system jobs in the loaded list.')
    app.unmount()
  })

  it('leaves tool runs out for a page that lists them apart', async () => {
    const { root, app } = await mountApp(JobsPanel, { props: { runs: false } })
    expect(rows(root).some((row) => row.includes('Tool run'))).toBe(false)
    expect(rows(root)).toHaveLength(2)
    app.unmount()
  })

  it('opens a job in place through the address and closes it again', async () => {
    const { root, app } = await mountApp(JobsPanel, { props: { inPlace: true } })
    await click(nodes(root).find((node) => node.tag === 'tr' && 'data-job-row' in node.props)!)
    expect(push).toHaveBeenCalledWith({ query: { tab: 'jobs', job: 'j1' } })

    route.query = { tab: 'jobs', job: 'j9', node: 'n2', build: '1' }
    await VueRuntime.nextTick()
    expect(content(root)).toContain('detail j9 on n2')
    expect(details.at(-1)?.label).toBe(BUILD_KIND)
    ;(details.at(-1)?.['onUpdate:open'] as (open: boolean) => void)(false)
    expect(push).toHaveBeenLastCalledWith({ query: { tab: 'jobs', job: undefined, node: undefined, build: undefined } })
    app.unmount()
  })

  it('opens a job on its own route outside the admin page', async () => {
    const { root, app } = await mountApp(JobsPanel)
    await click(nodes(root).find((node) => node.tag === 'tr' && 'data-job-row' in node.props)!)
    expect(push).toHaveBeenCalledWith({ name: 'job', params: { jobId: 'j1' } })
    app.unmount()
  })

  it('names the node that did not answer and counts no total meanwhile', async () => {
    remoteFailed.value = 1
    failedBases.value = ['https://lab.test']
    const { root, app } = await mountApp(JobsPanel)
    const text = content(root)
    expect(text).toContain('Lab node did not answer, so its system jobs are missing.')
    expect(content(element(root, (node) => node.props['data-chip'] === 'all'))).toBe('All')
    expect(text).toContain('3 of an unknown number of system jobs')
    await click(button(root, 'Retry'))
    expect(load).toHaveBeenCalledTimes(2)
    app.unmount()
  })

  it('omits chip counts while more pages exist', async () => {
    hasMore.value = true
    const { root, app } = await mountApp(JobsPanel)
    expect(content(element(root, (node) => node.props['data-chip'] === 'all'))).toBe('All')
    expect(content(element(root, (node) => node.props['data-chip'] === 'failed'))).toBe('Failed')
    app.unmount()
  })

  it.each([
    ['unsupported', 'This node does not serve system jobs yet'],
    ['forbidden', 'path-restricted tokens have no access to them'],
    ['signed-out', 'Sign in to see the system jobs'],
  ])('answers the %s state instead of an empty list', async (state, words) => {
    listState.value = state
    const { root, app } = await mountApp(JobsPanel)
    expect(content(root)).toContain(words)
    expect(rows(root)).toEqual([])
    app.unmount()
  })
})
