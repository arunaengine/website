import { computed, defineComponent, effectScope, h, reactive, ref } from 'vue'
import * as VueRuntime from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import type { ApiClientOptions } from '@/lib/api/client'

const sessionEpoch = ref(1)
const device = { baseUrl: 'http://127.0.0.1:7100/api/v1', token: 'device' }
const runTarget = (() => {
  const target = ref<'realm' | 'local'>('realm')
  const available = ref(true)
  const local = computed(() => available.value && target.value === 'local')
  return { target, available, local, localClient: computed(() => (local.value ? device : null)), compute: ref(null) }
})()

vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ sessionEpoch }) }))
vi.mock('@/composables/aruna/state', () => ({
  nodeClientReady: vi.fn(async (nodeId?: string | null) => ({ baseUrl: `https://${nodeId ?? 'serving'}.test/api/v1`, token: 't' })),
}))
vi.mock('@/composables/useRunTarget', () => ({ useRunTarget: () => runTarget }))
vi.mock('@/lib/api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/workflows')>()),
  getWorkflow: vi.fn(),
  listWorkflowVersions: vi.fn(),
  getWorkflowSchema: vi.fn(),
  planWorkflowRun: vi.fn(),
  startWorkflowRun: vi.fn(),
}))

const Api = await import('@/lib/api/workflows')
const Launch = await import('@/composables/useWorkflowLaunch')

// Reads are required and pick the node; the reference is optional and may sit elsewhere.
const SCHEMA = {
  type: 'object',
  required: ['reads'],
  properties: {
    reads: { type: 'string', format: 'file-path', title: 'Reads' },
    reference: { type: 'string', format: 'file-path', title: 'Reference' },
    threads: { type: 'integer', default: 4 },
  },
}
const pin = (bucket: string, node: string) => ({ bucket, key: `${bucket}/sample.fastq.gz`, version_id: `v-${bucket}`, source_node_id: node })
const run = { run_id: 'R1', group_id: 'g1', workflow_id: 'wf-1', version: '2', state: 'queued' as const }
const settle = async () => {
  for (let index = 0; index < 20; index++) await Promise.resolve()
}
const clientOf = (call: unknown[]) => (call.find((arg) => Boolean(arg) && typeof arg === 'object' && 'baseUrl' in (arg as object)) as ApiClientOptions).baseUrl

function mountLaunch() {
  const scope = effectScope()
  const launch = scope.run(() => Launch.useWorkflowLaunch({ workflowId: ref('wf-1'), version: ref(''), groupId: ref('g1') }))!
  return { launch, scope }
}

beforeEach(() => {
  sessionEpoch.value = 1
  runTarget.target.value = 'realm'
  runTarget.available.value = true
  vi.mocked(Api.getWorkflow).mockResolvedValue({ workflow_id: 'wf-1', group_id: 'g1', name: 'Align', language: 'uwe', latest_version: '2' })
  vi.mocked(Api.listWorkflowVersions).mockResolvedValue({ items: [{ workflow_id: 'wf-1', version: '2', language: 'uwe' }], next_cursor: null, total: null })
  vi.mocked(Api.getWorkflowSchema).mockResolvedValue(SCHEMA)
  vi.mocked(Api.planWorkflowRun).mockResolvedValue({ complete: true, tasks: [], diagnostics: [] })
  vi.mocked(Api.startWorkflowRun).mockResolvedValue(run)
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('starting a workflow run', () => {
  it('plans and starts on the node that holds the first required input, never the connected node', async () => {
    vi.useFakeTimers()
    const { launch, scope } = mountLaunch()
    await settle()
    expect(launch.values.value).toEqual({ threads: 4 })

    launch.bind('/reference', [pin('refs', 'node-3')], false)
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    expect(launch.routeNode.value).toBe('node-2')
    expect(launch.output.value).toEqual({ bucket: 'reads', prefix: 'results/', nodeId: 'node-2' })

    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)
    expect(Api.planWorkflowRun).toHaveBeenCalledTimes(1)
    expect(clientOf(vi.mocked(Api.planWorkflowRun).mock.calls[0])).toBe('https://node-2.test/api/v1')

    const started = await launch.submit()
    const [body, key, client] = vi.mocked(Api.startWorkflowRun).mock.calls[0]
    expect(client.baseUrl).toBe('https://node-2.test/api/v1')
    expect(typeof key).toBe('string')
    expect(key.length).toBeGreaterThan(8)
    expect(body.inputs).toEqual({ '/reference': pin('refs', 'node-3'), '/reads': pin('reads', 'node-2') })
    expect(body.values).toEqual({ threads: 4, reference: 's3://refs/refs/sample.fastq.gz', reads: 's3://reads/reads/sample.fastq.gz' })
    expect(body.provenance).toEqual({ crate: true })
    expect(started).toEqual({ run, node: 'node-2', local: false })
    scope.stop()
  })

  it('sends the same Idempotency-Key again for the same request, and a new one once it changes', async () => {
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    vi.mocked(Api.startWorkflowRun).mockRejectedValueOnce(new TypeError('network'))

    await expect(launch.submit()).resolves.toBeNull()
    expect(launch.submitError.value).toContain('does not start a second run')
    await launch.submit()
    launch.setField('/threads', 8)
    await launch.submit()

    const keys = vi.mocked(Api.startWorkflowRun).mock.calls.map(([, key]) => key)
    expect(keys[0]).toBe(keys[1])
    expect(keys[2]).not.toBe(keys[0])
    scope.stop()
  })

  it('refuses to start while a required value is missing and shows it at its field', async () => {
    const { launch, scope } = mountLaunch()
    await settle()

    await expect(launch.submit()).resolves.toBeNull()
    expect(launch.submitError.value).toBe('Fill in the required values first.')
    expect(launch.byField.value.get('/reads')?.[0].message).toBe('Reads is required.')
    expect(launch.planState.value).toBe('incomplete')
    expect(Api.startWorkflowRun).not.toHaveBeenCalled()
    scope.stop()
  })

  it('shows the node check at the field its pointer names', async () => {
    vi.useFakeTimers()
    vi.mocked(Api.planWorkflowRun).mockResolvedValue({ complete: true, tasks: [], diagnostics: [{ message: 'must be at most 64', instance_path: '/threads', keyword: 'maximum' }] })
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)

    expect(launch.byField.value.get('/threads')?.[0].message).toBe('must be at most 64')
    scope.stop()
  })

  it('plans and starts a run on this computer through the device API', async () => {
    vi.useFakeTimers()
    runTarget.target.value = 'local'
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)

    expect(clientOf(vi.mocked(Api.planWorkflowRun).mock.calls[0])).toBe(device.baseUrl)
    const started = await launch.submit()
    expect(vi.mocked(Api.startWorkflowRun).mock.calls[0][2]).toBe(device)
    expect(started?.local).toBe(true)
    scope.stop()
  })
})

// ── The page ─────────────────────────────────────────────────────────────────

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())),
})
const Toggle = defineComponent({
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('div', (props.options as Array<{ value: string; label: string }>).map((option) =>
    h('button', { 'aria-pressed': option.value === props.modelValue, onClick: () => emit('update:modelValue', option.value) }, option.label))),
})
const Empty = defineComponent(() => () => null)
const sync = { load: vi.fn(), state: ref('ready'), status: ref({ realmReachable: false }) }
const route = reactive({ params: { workflowId: 'wf-1' } as Record<string, string>, query: {} as Record<string, string> })
const router = { push: vi.fn(), replace: vi.fn() }

const view = compileClientComponent(new URL('../../../views/WorkflowLaunchView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRoute: () => route, useRouter: () => router },
  '@/components/dashboard/PageHeader.vue': moduleDefault(Plain('header')),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Plain('div')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/OptionToggle.vue': moduleDefault(Toggle),
  '@/components/ui/SectionHeading.vue': moduleDefault(Empty),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/components/compute/workflows/OutputTargetCard.vue': moduleDefault(Empty),
  '@/components/compute/workflows/SchemaForm.vue': moduleDefault(Empty),
  '@/components/compute/workflows/WorkflowPlanPreview.vue': moduleDefault(Empty),
  '@/composables/useGroupSelection': { activeGroupId: ref('g1') },
  '@/composables/useDeviceSync': { useDeviceSync: () => sync },
  '@/composables/useWorkflowLaunch': Launch,
  '@/lib/api/workflows': {},
  '@/lib/desktop': { isDesktop: () => true },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const runButton = (root: HostNode) => nodes(root).find((node) => node.tag === 'button' && content(node).trim() === 'Run')!
const offline = (root: HostNode) => nodes(root).some((node) => node.props['data-offline'] !== undefined)

describe('the launch page in the desktop', () => {
  it('warns that a realm run cannot start offline, and runs on this computer instead', async () => {
    const mounted = await mountApp(view)
    await settle()
    await flush()

    expect(sync.load).toHaveBeenCalled()
    expect(offline(mounted.root)).toBe(true)
    expect(runButton(mounted.root).props.disabled).toBe(true)

    const local = nodes(mounted.root).find((node) => node.tag === 'button' && content(node) === 'This computer')!
    ;(local.props.onClick as () => void)()
    await flush()
    expect(runTarget.local.value).toBe(true)
    expect(offline(mounted.root)).toBe(false)
    expect(runButton(mounted.root).props.disabled).toBe(false)
    mounted.app.unmount()
  })
})
