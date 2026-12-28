import { computed, defineComponent, effectScope, h, reactive, ref } from 'vue'
import * as VueRuntime from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError, type ApiClientOptions } from '@/lib/api/client'

const sessionEpoch = ref(1)
const device = { baseUrl: 'http://127.0.0.1:7100/api/v1', token: 'device' }
const runTarget = (() => {
  const target = ref<'realm' | 'local'>('realm')
  const available = ref(true)
  const local = computed(() => available.value && target.value === 'local')
  return { target, available, local, localClient: computed(() => (local.value ? device : null)), compute: ref(null) }
})()

const searchBuckets = vi.fn(async (..._args: unknown[]) => ({ hits: [] as Record<string, unknown>[], next_cursor: null as string | null }))
const deviceIdentity = ref<{ nodeId: string; realm: string } | null>(null)
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ sessionEpoch, myGroups: ref([{ id: 'g1', name: 'Lab one' }]), searchBuckets }) }))
vi.mock('@/composables/useDeviceStatus', () => ({ useDeviceStatus: () => ({ identity: deviceIdentity }) }))
vi.mock('@/composables/aruna/state', async () => ({
  nodeClientReady: vi.fn(async (nodeId?: string | null) => ({ baseUrl: `https://${nodeId ?? 'serving'}.test/api/v1`, token: 't' })),
  apiBaseUrl: (await import('vue')).ref('https://a.test/api/v1'),
  userInfo: (await import('vue')).ref({ user: { user_id: 'lena' } }),
}))
// Nodes a test names here have workflows turned off.
const workflowsOff = vi.hoisted(() => new Set<string | null>())
vi.mock('@/composables/aruna/effectiveFeatures', () => ({
  loadFeatures: vi.fn(async () => undefined),
  featureInEffect: (_key: string, _group: string, node: string | null) => (workflowsOff.has(node) ? 'off' : 'on'),
}))
vi.mock('@/composables/useRunTarget', () => ({ useRunTarget: () => runTarget }))
vi.mock('@/composables/aruna/storage', () => ({ listBucketObjects: vi.fn() }))
vi.mock('@/composables/s3/objects', () => ({ headObject: vi.fn() }))
vi.mock('@/composables/s3/session', () => ({ referenceForNode: vi.fn(async (node: string | null, group: string) => ({ node, group })) }))
// Buckets named `tables-*` are table buckets, on every node.
vi.mock('@/composables/useTableBuckets', () => ({ useTableBuckets: () => ({ ensureBucket: vi.fn(), kindOf: (bucket: string) => (bucket.startsWith('tables-') ? 'table' : 'ordinary') }) }))
vi.mock('@/lib/api/tables', () => ({ listTableBuckets: vi.fn(async () => ({ buckets: [], next_cursor: null })) }))
vi.mock('@/lib/api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/workflows')>()),
  getWorkflow: vi.fn(),
  listWorkflowVersions: vi.fn(),
  getWorkflowSchema: vi.fn(),
  planWorkflowRun: vi.fn(),
  startWorkflowRun: vi.fn(),
  listWorkflowRuns: vi.fn(),
  getWorkflowRunSnapshot: vi.fn(),
}))
const Storage = await import('@/composables/aruna/storage')
const Objects = await import('@/composables/s3/objects')
const Tables = await import('@/lib/api/tables')

const Api = await import('@/lib/api/workflows')
const Launch = await import('@/composables/useWorkflowLaunch')
const Handoff = await import('@/composables/useWorkflowLaunchContext')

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

function mountLaunch(
  handoff: import('@/composables/useWorkflowLaunchContext').LaunchHandoff | null = null,
  extra: Partial<import('@/composables/useWorkflowLaunch').LaunchOptions> = {},
) {
  const scope = effectScope()
  const launch = scope.run(() => Launch.useWorkflowLaunch({ workflowId: ref('wf-1'), version: ref(''), groupId: ref('g1'), handoff, ...extra }))!
  return { launch, scope }
}

beforeEach(() => {
  sessionEpoch.value = 1
  workflowsOff.clear()
  runTarget.target.value = 'realm'
  runTarget.available.value = true
  deviceIdentity.value = null
  searchBuckets.mockResolvedValue({ hits: [], next_cursor: null })
  vi.mocked(Api.getWorkflow).mockResolvedValue({ workflow_id: 'wf-1', group_id: 'g1', name: 'Align', language: 'uwe', latest_version: '2' })
  vi.mocked(Api.listWorkflowVersions).mockResolvedValue({ items: [{ workflow_id: 'wf-1', version: '2', language: 'uwe' }], next_cursor: null, total: null })
  vi.mocked(Api.getWorkflowSchema).mockResolvedValue(SCHEMA)
  vi.mocked(Api.planWorkflowRun).mockResolvedValue({ complete: true, tasks: [], diagnostics: [] })
  vi.mocked(Api.startWorkflowRun).mockResolvedValue(run)
  vi.mocked(Api.listWorkflowRuns).mockResolvedValue({ items: [], next_cursor: null, total: null })
  vi.mocked(Storage.listBucketObjects).mockResolvedValue({ objects: [], prefixes: [] } as never)
  vi.mocked(Objects.headObject).mockResolvedValue({ metadata: {} })
  vi.mocked(Tables.listTableBuckets).mockResolvedValue({ buckets: [], next_cursor: null } as never)
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('binding workflow secrets to stored secrets', () => {
  it('sends only named rows with a stored secret, and refuses a name without one', async () => {
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    expect(launch.request.value?.secrets).toBeUndefined()

    launch.secretRows.value = [{ name: ' API_TOKEN ', binding: { scope: 'user', name: 'orcid-token' } }, { name: '', binding: null }]
    expect(launch.request.value?.secrets).toEqual({ API_TOKEN: { scope: 'user', name: 'orcid-token' } })

    launch.secretRows.value = [...launch.secretRows.value, { name: 'DB_PASSWORD', binding: null }]
    expect(launch.secretsProblem.value).toBe('Choose a stored secret for every secret name.')
    expect(await launch.submit()).toBeNull()
    expect(launch.submitError.value).toBe('Choose a stored secret for every secret name.')
    expect(Api.startWorkflowRun).not.toHaveBeenCalled()

    launch.secretRows.value = [launch.secretRows.value[0]!, { name: 'API_TOKEN', binding: { scope: 'group', name: 'shared' } }]
    expect(launch.secretsProblem.value).toBe('Bind each secret name once.')

    launch.secretRows.value = [launch.secretRows.value[0]!, { name: 'DB_PASSWORD', binding: { scope: 'group', name: 'db', field: 'password' } }]
    await launch.submit()
    expect(vi.mocked(Api.startWorkflowRun).mock.calls[0][0].secrets).toEqual({
      API_TOKEN: { scope: 'user', name: 'orcid-token' },
      DB_PASSWORD: { scope: 'group', name: 'db', field: 'password' },
    })
    scope.stop()
  })
})

describe('secrets of a run on this computer', () => {
  it('refuses stored secrets before the start, and takes them again for a run in the realm', async () => {
    const { launch, scope } = mountLaunch()
    await settle()
    const problem = 'This computer can use only its own secrets.'
    launch.secretRows.value = [{ name: 'API_TOKEN', binding: { scope: 'group', name: 'shared' } }]
    expect(launch.secretsProblem.value).toBeNull()
    runTarget.target.value = 'local'
    expect(launch.secretsProblem.value).toBe(problem)
    launch.secretRows.value = [{ name: 'API_TOKEN', binding: { scope: 'node', name: 'shared' } }]
    expect(launch.secretsProblem.value).toBeNull()
    scope.stop()
  })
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
    // Each file value names its exact version; a holder other than the run's node is named too.
    expect(body.values).toEqual({
      threads: 4,
      reference: 'aruna://refs/refs/sample.fastq.gz?version=v-refs&node=node-3',
      reads: 'aruna://reads/reads/sample.fastq.gz?version=v-reads',
    })
    expect(body.provenance).toEqual({ crate: true })
    expect(started).toEqual({ run, node: 'node-2', local: false })
    scope.stop()
  })

  it('runs on the node of the results when workflows are off where the input lies', async () => {
    vi.useFakeTimers()
    workflowsOff.add('node-2')
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    // Results next to the input would send the run to a node that refuses it.
    expect(launch.output.value.bucket).toBe('')
    expect(launch.outputProblem.value).toBe('Choose a results bucket.')
    launch.chooseOutput({ nodeId: 'node-2', bucket: 'reads', prefix: '' })
    expect(launch.outputProblem.value).toContain('Workflows are off on this node.')
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)
    expect(Api.planWorkflowRun).not.toHaveBeenCalled()

    launch.chooseOutput({ nodeId: 'node-3', bucket: 'results', prefix: '' })
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)
    const [body, client] = vi.mocked(Api.planWorkflowRun).mock.calls[0]
    expect(client.baseUrl).toContain('node-3')
    expect(body.values.reads).toBe('aruna://reads/reads/sample.fastq.gz?version=v-reads&node=node-2')
    scope.stop()
  })

  it('routes a folder plan and start together and blocks results on a different node', async () => {
    vi.useFakeTimers()
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [{ bucket: 'reads', key: 'raw #1/', version_id: '', source_node_id: 'node-2' }], false)
    await settle()
    expect(launch.request.value?.inputs).toEqual({})
    expect(launch.request.value?.values.reads).toBe('aruna://reads/raw%20%231/')
    expect(launch.output.value.nodeId).toBe('node-2')
    launch.pinnedNode.value = 'node-3'
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)
    expect(Api.planWorkflowRun).not.toHaveBeenCalled()
    await expect(launch.submit()).resolves.toBeNull()
    expect(launch.submitError.value).toBe(launch.outputProblem.value)
    launch.chooseOutput({ nodeId: 'node-3', bucket: 'results', prefix: '' })
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)
    const [body, client] = vi.mocked(Api.planWorkflowRun).mock.calls[0]
    expect(body.values.reads).toBe('aruna://node-2@reads/raw%20%231/')
    expect(client.baseUrl).toContain('node-3')
    await launch.submit()
    expect(Api.startWorkflowRun).toHaveBeenCalledWith(body, expect.any(String), client)
    scope.stop()
  })

  it('sends directory lists as ordered addresses and retains each holder', async () => {
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [
      { bucket: 'reads', key: 'one/', version_id: '', source_node_id: 'node-2' },
      { bucket: 'reads', key: 'two/', version_id: '', source_node_id: 'node-3' },
    ], true)
    await settle()
    expect(launch.request.value?.inputs).toEqual({})
    expect(launch.request.value?.values.reads).toEqual(['aruna://reads/one/', 'aruna://node-3@reads/two/'])
    scope.stop()
  })

  it('sends the same Idempotency-Key again for the same request, and a new one once it changes', async () => {
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    vi.mocked(Api.startWorkflowRun).mockRejectedValueOnce(new TypeError('network'))

    await expect(launch.submit()).resolves.toBeNull()
    expect(launch.submitError.value).toContain('never start a second run')
    await launch.submit()
    launch.setField('/threads', 8)
    await launch.submit()

    const keys = vi.mocked(Api.startWorkflowRun).mock.calls.map(([, key]) => key)
    expect(keys[0]).toBe(keys[1])
    expect(keys[2]).not.toBe(keys[0])
    scope.stop()
  })

  it('says a run was sent only when the node may have taken it', async () => {
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    const said = async (cause: unknown) => {
      vi.mocked(Api.startWorkflowRun).mockRejectedValueOnce(cause)
      await launch.submit()
      return launch.submitError.value ?? ''
    }

    expect(await said(new TypeError('Failed to fetch'))).toBe('The node could not be reached. Check the connection and start the run again; the same values never start a second run.')
    expect(await said(new DOMException('Request timed out.', 'TimeoutError'))).toContain('The run was sent, but its answer did not arrive.')
    expect(await said(new ApiError(502, 'Bad gateway'))).toContain('The run was sent, but its answer did not arrive.')
    const refused = await said(new ApiError(400, 'The input reads is missing.'))
    expect(refused).toBe('The input reads is missing.')
    expect(await said(new Error('The node API base is not set.'))).not.toContain('was sent')
    scope.stop()
  })

  it('refuses a results dataset while no output bucket is chosen', async () => {
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    launch.chooseOutput({ bucket: '', prefix: '', nodeId: null })
    launch.dataset.value = { ...launch.dataset.value, enabled: true, name: 'Counts', description: 'Read counts' }
    await settle()

    expect(launch.datasetProblem.value).toBe('Choose a bucket for the results dataset.')
    await expect(launch.submit()).resolves.toBeNull()
    expect(launch.submitError.value).toBe('Choose a results bucket.')
    expect(Api.startWorkflowRun).not.toHaveBeenCalled()
    scope.stop()
  })

  it('asks for the run record with a results dataset, which the node makes from it', async () => {
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    launch.crate.value = false
    await settle()
    expect(launch.request.value?.provenance).toEqual({ crate: false })
    launch.dataset.value = { ...launch.dataset.value, enabled: true, name: 'Counts', description: 'Read counts' }
    await settle()
    expect(launch.request.value?.output?.dataset).toMatchObject({ name: 'Counts' })
    expect(launch.request.value?.provenance).toEqual({ crate: true })
    scope.stop()
  })

  it('needs a results bucket for a realm run as well and never takes a table bucket for it', async () => {
    vi.useFakeTimers()
    const { launch, scope } = mountLaunch()
    await settle()
    expect(launch.outputProblem.value).toBe('Choose a results bucket.')
    launch.bind('/reads', [pin('tables-reads', 'node-2')], false)
    await settle()
    expect(launch.output.value.bucket).toBe('')
    expect(launch.outputProblem.value).toBe('Choose a results bucket.')
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)
    expect(launch.planState.value).toBe('idle')
    expect(Api.planWorkflowRun).not.toHaveBeenCalled()
    await expect(launch.submit()).resolves.toBeNull()
    expect(launch.submitError.value).toBe('Choose a results bucket.')
    expect(Api.startWorkflowRun).not.toHaveBeenCalled()

    launch.chooseOutput({ bucket: 'results', prefix: '', nodeId: 'node-2' })
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)
    expect(Api.planWorkflowRun).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('finds results buckets of this computer on its own node, apart from the realm list', async () => {
    runTarget.target.value = 'local'
    deviceIdentity.value = { nodeId: 'device-1', realm: 'realm' }
    // The realm's servers never list a person's computer; only its own node does.
    searchBuckets.mockImplementation(async (...args: unknown[]) => {
      const options = args[1] as { client?: unknown }
      return options.client === device
        ? { hits: [{ bucket: 'tables-desk', node_id: 'device-1', group_id: 'g1' }, { bucket: 'desk', node_id: 'device-1', group_id: 'g1' }], next_cursor: null }
        : { hits: [{ bucket: 'reads', node_id: 'node-2', group_id: 'g1' }], next_cursor: null }
    })
    vi.mocked(Tables.listTableBuckets).mockResolvedValue({ buckets: [{ name: 'tables-desk' }], next_cursor: null } as never)
    const { launch, scope } = mountLaunch()
    await settle()

    expect(searchBuckets.mock.calls.every((call) => (call[1] as { client?: unknown }).client === device)).toBe(true)
    expect(vi.mocked(Tables.listTableBuckets).mock.calls[0]).toEqual(['g1', null, device])
    expect(launch.output.value).toEqual({ bucket: 'desk', prefix: 'results/', nodeId: 'device-1' })
    scope.stop()
  })

  it('picks a local results bucket even when the computer does not serve table buckets', async () => {
    runTarget.target.value = 'local'
    deviceIdentity.value = { nodeId: 'device-1', realm: 'realm' }
    searchBuckets.mockResolvedValue({ hits: [{ bucket: 'desk', node_id: 'device-1', group_id: 'g1' }], next_cursor: null })
    for (const status of [404, 405]) {
      vi.mocked(Tables.listTableBuckets).mockRejectedValueOnce(new ApiError(status, 'Not found'))
      const { launch, scope } = mountLaunch()
      await settle()
      expect(launch.output.value).toEqual({ bucket: 'desk', prefix: 'results/', nodeId: 'device-1' })
      scope.stop()
    }
  })

  it('keeps the key of a start across a reload of the page and drops it once the run started', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value), removeItem: (key: string) => void storage.delete(key) })
    const first = mountLaunch()
    await settle()
    first.launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    vi.mocked(Api.startWorkflowRun).mockRejectedValueOnce(new TypeError('network'))
    await expect(first.launch.submit()).resolves.toBeNull()
    first.scope.stop()
    expect(storage.size).toBe(1)

    const reloaded = mountLaunch()
    await settle()
    reloaded.launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    await reloaded.launch.submit()
    const keys = vi.mocked(Api.startWorkflowRun).mock.calls.map(([, key]) => key)
    expect(keys[1]).toBe(keys[0])
    expect(storage.size).toBe(0)
    reloaded.scope.stop()

    // Without session storage the key still holds for the page.
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') }, removeItem: () => { throw new Error('blocked') } })
    const blocked = mountLaunch()
    await settle()
    blocked.launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    vi.mocked(Api.startWorkflowRun).mockRejectedValueOnce(new TypeError('network'))
    await blocked.launch.submit()
    await blocked.launch.submit()
    const later = vi.mocked(Api.startWorkflowRun).mock.calls.slice(2).map(([, key]) => key)
    expect(later[0]).toBe(later[1])
    expect(later[0]).not.toBe(keys[0])
    blocked.scope.stop()
    vi.unstubAllGlobals()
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

  it('plans and starts a run on this computer through the device API, with results in a bucket here', async () => {
    vi.useFakeTimers()
    runTarget.target.value = 'local'
    deviceIdentity.value = { nodeId: 'device-1', realm: 'realm' }
    searchBuckets.mockResolvedValue({
      hits: [
        { bucket: 'reads', node_id: 'node-2', group_id: 'g1' },
        { bucket: 'other-group', node_id: 'device-1', group_id: 'g2' },
        { bucket: 'desk', node_id: 'device-1', group_id: 'g1' },
      ],
      next_cursor: null,
    })
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    launch.bind('/reference', [pin('desk', 'device-1')], false)
    await settle()
    // The realm input keeps its holder while an input on this computer omits &node; results stay
    // on this computer, never next to the input.
    expect(launch.output.value).toEqual({ bucket: 'desk', prefix: 'results/', nodeId: 'device-1' })
    expect(launch.outputProblem.value).toBeNull()
    expect(launch.request.value?.values.reads).toBe('aruna://reads/reads/sample.fastq.gz?version=v-reads&node=node-2')
    expect(launch.request.value?.values.reference).toBe('aruna://desk/desk/sample.fastq.gz?version=v-desk')
    expect(launch.request.value?.output).toMatchObject({ bucket: 'desk', node_id: 'device-1' })
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)

    expect(clientOf(vi.mocked(Api.planWorkflowRun).mock.calls[0])).toBe(device.baseUrl)
    const started = await launch.submit()
    expect(vi.mocked(Api.startWorkflowRun).mock.calls[0][2]).toBe(device)
    expect(started?.local).toBe(true)
    scope.stop()
  })

  it('neither plans nor starts a run on this computer with results in a realm bucket', async () => {
    vi.useFakeTimers()
    runTarget.target.value = 'local'
    deviceIdentity.value = { nodeId: 'device-1', realm: 'realm' }
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    // No bucket of the group here: the input's realm bucket is never taken as the default.
    expect(launch.output.value.bucket).toBe('')
    expect(launch.outputProblem.value).toBe('Choose a results bucket on this computer.')

    launch.chooseOutput({ bucket: 'reads', prefix: 'results/', nodeId: 'node-2' })
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)
    expect(launch.outputProblem.value).toBe('Choose a results bucket on this computer.')
    expect(launch.planState.value).toBe('idle')
    expect(Api.planWorkflowRun).not.toHaveBeenCalled()
    await expect(launch.submit()).resolves.toBeNull()
    expect(launch.submitError.value).toBe('Choose a results bucket on this computer.')
    expect(Api.startWorkflowRun).not.toHaveBeenCalled()

    launch.chooseOutput({ bucket: 'desk', prefix: 'results/', nodeId: 'device-1' })
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)
    expect(launch.outputProblem.value).toBeNull()
    expect(clientOf(vi.mocked(Api.planWorkflowRun).mock.calls[0])).toBe(device.baseUrl)
    scope.stop()
  })

  it('goes back to the input bucket when the run moves from this computer to the realm', async () => {
    runTarget.target.value = 'local'
    deviceIdentity.value = { nodeId: 'device-1', realm: 'realm' }
    searchBuckets.mockResolvedValue({ hits: [{ bucket: 'desk', node_id: 'device-1', group_id: 'g1' }], next_cursor: null })
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    expect(launch.output.value.bucket).toBe('desk')
    runTarget.target.value = 'realm'
    await settle()
    expect(launch.output.value).toEqual({ bucket: 'reads', prefix: 'results/', nodeId: 'node-2' })
    expect(launch.outputProblem.value).toBeNull()
    scope.stop()
  })
})

describe('the lists and optional groups of a form', () => {
  it('starts a list at the default the schema names', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({ type: 'object', properties: { samples: { type: 'array', items: { type: 'string' }, default: ['a', 'b'] }, lanes: { type: 'array', items: { type: 'integer' } } } })
    const { launch, scope } = mountLaunch()
    await settle()
    expect(launch.values.value).toEqual({ samples: ['a', 'b'] })
    scope.stop()
  })

  it('needs the required values of an optional group only once the group has a value', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({
      type: 'object',
      properties: { advanced: { type: 'object', required: ['threads'], properties: { threads: { type: 'integer' }, memory: { type: 'integer' } } } },
    })
    const { launch, scope } = mountLaunch()
    await settle()
    expect(launch.missing.value).toEqual([])

    launch.setField('/advanced/memory', 8)
    expect(launch.missing.value.map((entry) => entry.message)).toEqual(['Threads is required.'])
    launch.setField('/advanced/memory', undefined)
    expect(launch.missing.value).toEqual([])
    scope.stop()
  })

  it('keeps a required group whose last value is cleared, since it may be empty', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({
      type: 'object',
      required: ['advanced'],
      properties: { advanced: { type: 'object', properties: { memory: { type: 'integer' } } } },
    })
    const { launch, scope } = mountLaunch()
    await settle()
    launch.setField('/advanced/memory', 8)
    launch.setField('/advanced/memory', undefined)
    expect(launch.missing.value).toEqual([])
    expect(launch.request.value?.values).toEqual({ advanced: {} })
    scope.stop()
  })

  it('needs a value for an empty entry of a list, also when its entries have a default', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({ type: 'object', properties: { lanes: { type: 'array', items: { type: 'integer', default: 4 } } } })
    const { launch, scope } = mountLaunch()
    await settle()
    launch.setField('/lanes', [4, ''])
    expect(launch.missing.value.map((entry) => entry.message)).toEqual(['Item 2 is required.'])
    scope.stop()
  })

  it('takes null as an entry where the schema of the entries allows it', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({
      type: 'object',
      properties: { modes: { type: 'array', items: { enum: [null, 'auto'] } }, limits: { type: 'array', items: { type: ['integer', 'null'] } }, marks: { type: 'array', items: { type: ['object', 'null'], properties: { name: { type: 'string' } }, required: ['name'] } } },
    })
    const { launch, scope } = mountLaunch()
    await settle()
    launch.setField('/modes', [null, ''])
    launch.setField('/limits', [null])
    launch.setField('/marks', [null])
    expect(launch.missing.value.map((entry) => entry.instance_path)).toEqual(['/modes'])
    expect(launch.missing.value.map((entry) => entry.message)).toEqual(['Item 2 is required.'])
    scope.stop()
  })

  it('starts with an empty list inside a list, as the default of the schema has it', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({ type: 'object', properties: { pairs: { type: 'array', items: { type: 'array', items: { type: 'string' } }, default: [[]] } } })
    const { launch, scope } = mountLaunch()
    await settle()
    expect(launch.values.value).toEqual({ pairs: [[]] })
    expect(launch.missing.value).toEqual([])
    scope.stop()
  })
})

describe('the values and pinned inputs of a start agree', () => {
  const NESTED = {
    type: 'object',
    properties: {
      options: { type: 'object', properties: { reads: { type: 'string', format: 'file-path' } } },
      samples: { type: 'array', items: { type: 'string', format: 'path' } },
    },
  }
  const folderPin = (key: string, node: string) => ({ bucket: 'reads', key, version_id: '', source_node_id: node })

  it('pins a nested file at its pointer and names its version in the value', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue(NESTED)
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/options/reads', [pin('reads', 'node-2')], false)
    await settle()
    expect(launch.request.value?.inputs).toEqual({ '/options/reads': pin('reads', 'node-2') })
    expect(launch.request.value?.values).toEqual({ options: { reads: 'aruna://reads/reads/sample.fastq.gz?version=v-reads' } })
    scope.stop()
  })

  describe('for the files that records of a list name', () => {
    const first = pin('reads', 'node-2')
    const second = pin('refs', 'node-2')
    async function records() {
      vi.mocked(Api.getWorkflowSchema).mockResolvedValue({
        type: 'object',
        properties: { samples: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, file: { type: 'string', format: 'file-path' } } }, default: [{ name: 'a' }, { name: 'b' }] } },
      })
      const mounted = mountLaunch(handoffOf([{ kind: 'file', ...first }, { kind: 'file', ...second }]))
      await settle()
      expect(mounted.launch.bindings.value).toEqual({ '/samples/0/file': first, '/samples/1/file': second })
      return mounted
    }

    it('sends the path typed over a picked file, and pins the pick again once the record names it', async () => {
      const { launch, scope } = await records()
      launch.setField('/samples/0', { name: 'a', file: 's3://reads/other.fastq.gz' })
      expect(launch.request.value?.values.samples).toEqual([{ name: 'a', file: 's3://reads/other.fastq.gz' }, { name: 'b', file: 'aruna://refs/refs/sample.fastq.gz?version=v-refs' }])
      expect(launch.request.value?.inputs).toEqual({ '/samples/1/file': second })

      // A record is no record while its JSON is typed; that text is sent as it stands.
      launch.setField('/samples/1', '{"name":"c","file"')
      expect(launch.request.value?.values.samples).toEqual([{ name: 'a', file: 's3://reads/other.fastq.gz' }, '{"name":"c","file"'])
      launch.setField('/samples/1', { name: 'c', file: 's3://refs/refs/sample.fastq.gz' })
      expect(launch.request.value?.inputs).toEqual({ '/samples/1/file': second })
      scope.stop()
    })

    it('moves a pick with its record and drops it with a removed one', async () => {
      const { launch, scope } = await records()
      launch.setField('/samples/0', undefined)
      expect(launch.request.value?.values.samples).toEqual([{ name: 'b', file: 'aruna://refs/refs/sample.fastq.gz?version=v-refs' }])
      expect(launch.request.value?.inputs).toEqual({ '/samples/0/file': second })
      launch.setField('/samples/0', undefined)
      expect(launch.request.value?.values.samples).toEqual([])
      expect(launch.request.value?.inputs).toEqual({})
      scope.stop()
    })

    it('sends the paths typed over the picks of a list inside a list', async () => {
      vi.mocked(Api.getWorkflowSchema).mockResolvedValue({ type: 'object', properties: { samples: { type: 'array', items: { type: 'array', items: { type: 'string', format: 'file-path' } }, default: [[]] } } })
      const { launch, scope } = mountLaunch(handoffOf([{ kind: 'file', ...first }, { kind: 'file', ...second }]))
      await settle()
      expect(launch.request.value?.inputs).toEqual({ '/samples/0': [first, second] })
      launch.setField('/samples/0', ['s3://reads/other.fastq.gz'])
      expect(launch.request.value?.values).toEqual({ samples: [['s3://reads/other.fastq.gz']] })
      expect(launch.request.value?.inputs).toEqual({})
      scope.stop()
    })

    it('keeps the picks that an edited file list of a record still names', async () => {
      vi.mocked(Api.getWorkflowSchema).mockResolvedValue({
        type: 'object',
        properties: { samples: { type: 'array', items: { type: 'object', properties: { files: { type: 'array', items: { type: 'string', format: 'file-path' } } } }, default: [{ files: [] }] } },
      })
      const { launch, scope } = mountLaunch(handoffOf([{ kind: 'file', ...first }, { kind: 'file', ...second }]))
      await settle()
      expect(launch.request.value?.inputs).toEqual({ '/samples/0/files': [first, second] })
      launch.setField('/samples/0', { files: ['s3://reads/reads/sample.fastq.gz', 's3://reads/other.fastq.gz'] })
      expect(launch.request.value?.values).toEqual({ samples: [{ files: ['aruna://reads/reads/sample.fastq.gz?version=v-reads', 's3://reads/other.fastq.gz'] }] })
      expect(launch.request.value?.inputs).toEqual({ '/samples/0/files/0': first })
      launch.setField('/samples/0', { files: ['s3://refs/refs/sample.fastq.gz'] })
      expect(launch.request.value?.inputs).toEqual({ '/samples/0/files/0': second })

      // A pick for another field forgets none of them.
      launch.setField('/samples/0', { files: ['s3://reads/other.fastq.gz', 's3://refs/refs/sample.fastq.gz'] })
      launch.bind('/extra', [pin('index', 'node-2')], false)
      launch.setField('/samples/0', { files: ['s3://refs/refs/sample.fastq.gz'] })
      expect(launch.bindings.value).toEqual({ '/samples/0/files/0': second, '/extra': pin('index', 'node-2') })
      scope.stop()
    })

    it('sends the records of an earlier run whose settings are filled in', async () => {
      vi.mocked(Api.listWorkflowRuns).mockResolvedValue({ items: [earlierRun()], next_cursor: null, total: null })
      const { launch, scope } = await records()
      const samples = [{ name: 'old', file: 's3://reads/old.fastq.gz' }]
      vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun({ values: { samples }, inputs: {} }))
      await launch.fillSettings('R0')
      expect(launch.values.value).toEqual({ samples })
      expect(launch.request.value?.values).toEqual({ samples })
      scope.stop()
    })
  })

  it('pins a list of files at the list pointer, in order', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue(NESTED)
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/samples', [pin('reads', 'node-2'), pin('refs', 'node-3')], true)
    await settle()
    expect(launch.request.value?.inputs).toEqual({ '/samples': [pin('reads', 'node-2'), pin('refs', 'node-3')] })
    expect(launch.request.value?.values.samples).toEqual([
      'aruna://reads/reads/sample.fastq.gz?version=v-reads',
      'aruna://refs/refs/sample.fastq.gz?version=v-refs&node=node-3',
    ])
    scope.stop()
  })

  it('pins each file of a mixed list at its own entry so the folders keep their places', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue(NESTED)
    const { launch, scope } = mountLaunch()
    await settle()
    launch.bind('/samples', [folderPin('one/', 'node-2'), pin('reads', 'node-2'), folderPin('two/', 'node-3'), pin('refs', 'node-3')], true)
    await settle()
    expect(launch.request.value?.inputs).toEqual({ '/samples/1': pin('reads', 'node-2'), '/samples/3': pin('refs', 'node-3') })
    expect(launch.request.value?.values.samples).toEqual([
      'aruna://reads/one/',
      'aruna://reads/reads/sample.fastq.gz?version=v-reads',
      'aruna://node-3@reads/two/',
      'aruna://refs/refs/sample.fastq.gz?version=v-refs&node=node-3',
    ])
    scope.stop()
  })

  it('starts a mixed list again with the same values and pins', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue(NESTED)
    const first = mountLaunch()
    await settle()
    first.launch.bind('/samples', [folderPin('one/', 'node-2'), pin('reads', 'node-2'), folderPin('two/', 'node-3'), pin('refs', 'node-3')], true)
    first.launch.bind('/options/reads', [pin('reads', 'node-2')], false)
    await settle()
    const sent = first.launch.request.value!
    first.scope.stop()

    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun({ node_id: 'node-2', values: sent.values, inputs: sent.inputs, output: { bucket: 'results', prefix: 'drought/', node_id: 'node-2' } }))
    vi.mocked(Storage.listBucketObjects).mockResolvedValue({ objects: [{ key: 'reads/sample.fastq.gz' }, { key: 'refs/sample.fastq.gz' }], prefixes: ['one/', 'two/'] } as never)
    const again = mountLaunch(null, { again: ref({ runId: 'R0', node: 'node-2' }) })
    await settle()
    expect(again.launch.filledFrom.value?.left).toEqual([])
    expect(again.launch.bindings.value['/samples']).toEqual([folderPin('one/', 'node-2'), pin('reads', 'node-2'), folderPin('two/', 'node-3'), pin('refs', 'node-3')])
    expect(again.launch.request.value?.values).toEqual(sent.values)
    expect(again.launch.request.value?.inputs).toEqual(sent.inputs)
    again.scope.stop()
  })

  it('pins the sample sheet alone at its pointer so its value stays one address', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({ type: 'object', properties: { input: { type: 'string', format: 'file-path', schema: 'assets/schema_input.json' } } })
    const { launch, scope } = mountLaunch()
    await settle()
    const sheet = { bucket: 'reads', key: 'samplesheet.csv', version_id: 'v-sheet', source_node_id: 'node-2' }
    launch.bindSheet('/input', sheet, [pin('reads', 'node-2')])
    await settle()
    expect(launch.request.value?.inputs).toEqual({ '/input': sheet })
    expect(launch.request.value?.values.input).toBe('aruna://reads/samplesheet.csv?version=v-sheet')
    scope.stop()
  })

  it('names the node a sample sheet is read on: the input\'s, a pinned one, or this computer', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({ type: 'object', properties: { input: { type: 'string', format: 'file-path', schema: 'assets/schema_input.json' } } })
    deviceIdentity.value = { nodeId: 'device-1', realm: 'realm' }
    const { launch, scope } = mountLaunch()
    await settle()
    expect(launch.runNode.value).toBeNull()
    launch.bindSheet('/input', { bucket: 'reads', key: 'samplesheet.csv', version_id: 'v-sheet', source_node_id: 'node-2' }, [pin('reads', 'node-2'), pin('reads', 'node-3')])
    await settle()
    expect(launch.runNode.value).toBe('node-2')
    launch.pinnedNode.value = 'node-3'
    expect(launch.runNode.value).toBe('node-3')
    // The sheet stays one value, pinned alone; its rows pin each read's version and holder.
    expect(launch.request.value?.values.input).toBe('aruna://reads/samplesheet.csv?version=v-sheet&node=node-2')
    expect(launch.request.value?.inputs).toEqual({ '/input': { bucket: 'reads', key: 'samplesheet.csv', version_id: 'v-sheet', source_node_id: 'node-2' } })
    runTarget.target.value = 'local'
    expect(launch.runNode.value).toBe('device-1')
    scope.stop()
  })
})

// ── Filling from an earlier run ──────────────────────────────────────────────

const READS = { bucket: 'reads', key: 'run/S1.fastq.gz', version_id: 'v-old', source_node_id: 'node-2' }
const earlierRun = (patch: Record<string, unknown> = {}) => ({
  run_id: 'R0', group_id: 'g1', workflow_id: 'wf-1', version: '2', state: 'failed' as const, node_id: 'node-4', created_at: '2026-11-20T08:00:00Z',
  values: { threads: 9, reads: 's3://reads/run/S1.fastq.gz', retired: true },
  inputs: { '/reads': READS, '/gone_field': { bucket: 'old', key: 'x.bam', version_id: 'v-x', source_node_id: 'node-2' } },
  output: { bucket: 'results', prefix: 'drought/', node_id: 'node-5' },
  steps: [], outputs: [],
  ...patch,
})

// nf-core/demo's required values: a sample sheet, an output folder and a genome with a default.
const NF_DEMO = {
  type: 'object',
  $defs: {
    input_output_options: {
      title: 'Input/output options',
      type: 'object',
      required: ['input', 'outdir', 'genome'],
      properties: {
        input: { type: 'string', format: 'file-path', schema: 'assets/schema_input.json' },
        outdir: { type: 'string', format: 'directory-path' },
        genome: { type: 'string', default: 'GRCh38' },
      },
    },
  },
  allOf: [{ $ref: '#/$defs/input_output_options' }],
}

describe('the output folder of an nf-core pipeline', () => {
  it('starts a required outdir at results, never as data to pick, so only the input is missing', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue(NF_DEMO)
    const folder: Item = { kind: 'folder', bucket: 'reads', key: 'out/', version_id: '', source_node_id: 'node-2' }
    const { launch, scope } = mountLaunch(handoffOf([folder]))
    await settle()
    expect(launch.values.value.outdir).toBe('results')
    expect(launch.bindings.value).toEqual({})
    expect(launch.missing.value.map((entry) => entry.params?.missingProperty)).toEqual(['input'])
    scope.stop()
  })
})

describe('inputs remembered as defaults', () => {
  it('fills an empty data field of a later launch of the same workflow and group, and nothing else', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) })
    const first = mountLaunch()
    await settle()
    first.launch.bind('/reads', [pin('reads', 'node-2')], false)
    await first.launch.submit()
    expect(storage.size).toBe(0)
    first.launch.rememberInputs.value = true
    await first.launch.submit()
    first.scope.stop()

    const second = mountLaunch()
    await settle()
    expect(second.launch.bindings.value).toEqual({ '/reads': pin('reads', 'node-2') })
    expect(second.launch.values.value.reads).toBe('s3://reads/reads/sample.fastq.gz')
    expect(second.launch.values.value.reference).toBeUndefined()
    second.scope.stop()

    const other = mountLaunch(null, { groupId: ref('g2') })
    await settle()
    expect(other.launch.bindings.value).toEqual({})
    other.scope.stop()

    const picked = file('run/S1.fastq.gz', 'node-3')
    const handed = mountLaunch(handoffOf([picked]))
    await settle()
    expect(handed.launch.bindings.value).toEqual({ '/reads': exact(picked) })
    handed.scope.stop()
    vi.unstubAllGlobals()
  })

  it('remembers and restores a list of files for the next launch', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) })
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({
      type: 'object',
      properties: {
        reads: { type: 'array', items: { type: 'string', format: 'file-path' } },
      },
    })
    const picked = [pin('reads', 'node-2'), pin('refs', 'node-3')]
    const first = mountLaunch()
    await settle()
    first.launch.bind('/reads', picked, true)
    first.launch.chooseOutput({ bucket: 'results', prefix: '', nodeId: 'node-2' })
    first.launch.rememberInputs.value = true
    await first.launch.submit()
    first.scope.stop()

    const second = mountLaunch()
    await settle()
    expect(second.launch.bindings.value).toEqual({ '/reads': picked })
    expect(second.launch.values.value.reads).toEqual([
      's3://reads/reads/sample.fastq.gz',
      's3://refs/refs/sample.fastq.gz',
    ])

    // A list that was emptied is no default any longer.
    second.launch.bind('/reads', [], true)
    expect(second.launch.startedRemembered.value).toBe(true)
    second.launch.chooseOutput({ bucket: 'results', prefix: '', nodeId: 'node-2' })
    second.launch.rememberInputs.value = true
    await second.launch.submit()
    const third = mountLaunch()
    await settle()
    expect(third.launch.bindings.value).toEqual({})
    expect(third.launch.startedRemembered.value).toBe(false)
    third.scope.stop()
    second.scope.stop()
    vi.unstubAllGlobals()
  })
})

describe('Run again fills the launch page from the run', () => {
  it('takes the run\'s values, its pinned inputs as they were and its results place; nothing starts', async () => {
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun())
    vi.mocked(Storage.listBucketObjects).mockResolvedValue({ objects: [{ key: READS.key }], prefixes: [] } as never)
    const { launch, scope } = mountLaunch(null, { again: ref({ runId: 'R0', node: 'node-4' }) })
    await settle()

    expect(clientOf(vi.mocked(Api.getWorkflowRunSnapshot).mock.calls[0])).toBe('https://node-4.test/api/v1')
    expect(launch.values.value.threads).toBe(9)
    expect(launch.bindings.value).toEqual({ '/reads': READS })
    expect(launch.output.value).toEqual({ bucket: 'results', prefix: 'drought/', nodeId: 'node-5' })
    expect(launch.filledFrom.value?.lost).toEqual(['Retired'])
    // The input whose field this version lacks is named, never dropped silently.
    expect(launch.filledFrom.value?.left).toEqual(['s3://old/x.bam'])
    expect(launch.gone.value).toEqual([])
    expect(Api.startWorkflowRun).not.toHaveBeenCalled()
    scope.stop()
  })

  it('keeps the original holder when a folder run is launched again elsewhere', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({ type: 'object', properties: { reads: { type: 'string', format: 'directory-path' } } })
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun({ inputs: {}, values: { reads: 'aruna://reads/sample%231/' } }))
    const { launch, scope } = mountLaunch(null, { again: ref({ runId: 'R0', node: 'node-4' }) })
    await settle()
    // Its results are on node-5, so it runs there again and reads the folder from node-4.
    expect(launch.routeNode.value).toBe('node-5')
    expect(launch.outputProblem.value).toBeNull()
    expect(launch.request.value?.values.reads).toBe('aruna://node-4@reads/sample%231/')
    expect(launch.request.value?.inputs).toEqual({})
    scope.stop()
  })

  it('marks an input whose pinned version its holder no longer has and refuses to start with it', async () => {
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun())
    // The key has a newer head, but the version the run read was removed.
    vi.mocked(Storage.listBucketObjects).mockResolvedValue({ objects: [{ key: READS.key }], prefixes: [] } as never)
    vi.mocked(Objects.headObject).mockRejectedValue({ name: 'NotFound', $metadata: { httpStatusCode: 404 } })
    const { launch, scope } = mountLaunch(null, { again: ref({ runId: 'R0', node: 'node-4' }) })
    await settle()

    expect(launch.gone.value).toEqual([READS])
    expect(launch.bindings.value['/reads']).toEqual(READS)
    await expect(launch.submit()).resolves.toBeNull()
    expect(launch.submitError.value).toBe('Remove the inputs that are no longer found first.')
    expect(Api.startWorkflowRun).not.toHaveBeenCalled()
    scope.stop()
  })

  it('starts with the newer version of a file whose old version is gone', async () => {
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun())
    vi.mocked(Objects.headObject).mockRejectedValue({ name: 'NotFound', $metadata: { httpStatusCode: 404 } })
    const { launch, scope } = mountLaunch(null, { again: ref({ runId: 'R0', node: 'node-4' }) })
    await settle()
    expect(launch.gone.value).toHaveLength(1)
    launch.bind('/reads', [{ ...READS, version_id: 'v-new' }], false)
    await settle()

    expect(launch.gone.value).toEqual([])
    await expect(launch.submit()).resolves.toMatchObject({ run: { run_id: 'R1' } })
    expect(vi.mocked(Api.startWorkflowRun).mock.calls[0]![0].inputs).toEqual({ '/reads': { ...READS, version_id: 'v-new' } })
    scope.stop()
  })

  it('keeps an input unknown, not gone, when its holder does not answer', async () => {
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun())
    vi.mocked(Objects.headObject).mockRejectedValue(new Error('node down'))
    const { launch, scope } = mountLaunch(null, { again: ref({ runId: 'R0', node: 'node-4' }) })
    await settle()

    expect(launch.gone.value).toEqual([])
    expect(launch.unchecked.value).toContain('s3://reads/run/S1.fastq.gz')
    scope.stop()
  })

  it('reads a pinned version that a delete marker hides from the listing on its holder', async () => {
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun())
    vi.mocked(Storage.listBucketObjects).mockResolvedValue({ objects: [], prefixes: [] } as never)
    const { launch, scope } = mountLaunch(null, { again: ref({ runId: 'R0', node: 'node-4' }) })
    await settle()

    expect(vi.mocked(Objects.headObject).mock.calls.map((call) => call.slice(0, 4))).toEqual([['reads', READS.key, 'node-2', 'v-old']])
    expect(Storage.listBucketObjects).not.toHaveBeenCalled()
    expect(launch.gone.value).toEqual([])
    expect(launch.unchecked.value).toEqual([])
    scope.stop()
  })

  it('names the run\'s node as the holder of every pin and of the results that name none', async () => {
    const bare = { bucket: 'reads', key: 'run/S1.fastq.gz', version_id: 'v-old' }
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun({ inputs: { '/reads': bare }, output: { bucket: 'results', prefix: 'drought/' } }))
    vi.useFakeTimers()
    const { launch, scope } = mountLaunch(null, { again: ref({ runId: 'R0', node: 'node-4' }) })
    await settle()

    expect(launch.bindings.value).toEqual({ '/reads': { ...bare, source_node_id: 'node-4' } })
    expect(launch.output.value).toEqual({ bucket: 'results', prefix: 'drought/', nodeId: 'node-4' })
    expect(vi.mocked(Objects.headObject).mock.calls[0]?.slice(0, 4)).toEqual(['reads', bare.key, 'node-4', 'v-old'])
    expect(launch.routeNode.value).toBe('node-4')
    expect(launch.outputProblem.value).toBeNull()
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)
    expect(clientOf(vi.mocked(Api.planWorkflowRun).mock.calls[0])).toBe('https://node-4.test/api/v1')
    expect(vi.mocked(Api.planWorkflowRun).mock.calls[0][0].inputs).toEqual({ '/reads': { ...bare, source_node_id: 'node-4' } })
    scope.stop()
  })

  it('keeps a bucket root of a mixed list in its place', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({ type: 'object', properties: { samples: { type: 'array', items: { type: 'string', format: 'path' } } } })
    const file = { bucket: 'refs', key: 'genome.fa', version_id: 'v-fa', source_node_id: 'node-3' }
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun({
      values: { samples: ['aruna://reads/', 'aruna://refs/genome.fa?version=v-fa&node=node-3', 'aruna://node-3@raw/'] },
      inputs: { '/samples/1': file },
    }))
    vi.mocked(Storage.listBucketObjects).mockResolvedValue({ objects: [], prefixes: ['a/'] } as never)
    const { launch, scope } = mountLaunch(null, { again: ref({ runId: 'R0', node: 'node-4' }) })
    await settle()

    expect(launch.bindings.value['/samples']).toEqual([
      { bucket: 'reads', key: '', version_id: '', source_node_id: 'node-4' },
      file,
      { bucket: 'raw', key: '', version_id: '', source_node_id: 'node-3' },
    ])
    expect(launch.request.value?.inputs).toEqual({ '/samples/1': file })
    expect(launch.gone.value).toEqual([])
    scope.stop()
  })

  it('says so and shows the defaults when the run cannot be read or belongs to another workflow', async () => {
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun({ workflow_id: 'wf-other' }))
    const { launch, scope } = mountLaunch(null, { again: ref({ runId: 'R0', node: null }) })
    await settle()

    expect(launch.fillError.value).toContain('could not be read here')
    expect(launch.values.value).toEqual({ threads: 4 })
    expect(launch.bindings.value).toEqual({})
    scope.stop()
  })
})

describe('versions on the launch page', () => {
  it('shows the newest version and says so when the address names one the workflow lacks', async () => {
    const scope = effectScope()
    const launch = scope.run(() => Launch.useWorkflowLaunch({ workflowId: ref('wf-1'), version: ref('9'), groupId: ref('g1') }))!
    await settle()

    expect(launch.unknownVersion.value).toBe('9')
    expect(vi.mocked(Api.getWorkflowSchema).mock.calls[0][1]).toBe('2')
    scope.stop()
  })

  it('plans and starts the version it shows, never the unknown one the address asked for', async () => {
    vi.useFakeTimers()
    const scope = effectScope()
    const launch = scope.run(() => Launch.useWorkflowLaunch({ workflowId: ref('wf-1'), version: ref('9'), groupId: ref('g1') }))!
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    await settle()
    expect(launch.version.value).toBe('2')
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)
    expect(vi.mocked(Api.planWorkflowRun).mock.calls[0][0].version).toBe('2')
    await launch.submit()
    expect(vi.mocked(Api.startWorkflowRun).mock.calls[0][0].version).toBe('2')
    expect(launch.unknownVersion.value).toBe('9')
    scope.stop()
  })

  it('keeps the values and inputs that still fit when the version changes, and names the rest', async () => {
    vi.mocked(Api.listWorkflowVersions).mockResolvedValue({ items: [{ workflow_id: 'wf-1', version: '2', language: 'uwe' }, { workflow_id: 'wf-1', version: '1', language: 'uwe' }], next_cursor: null, total: null })
    const version = ref('')
    const scope = effectScope()
    const launch = scope.run(() => Launch.useWorkflowLaunch({ workflowId: ref('wf-1'), version, groupId: ref('g1') }))!
    await settle()
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    launch.bind('/reference', [pin('refs', 'node-3')], false)
    launch.setField('/threads', 12)
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({ type: 'object', properties: { reads: SCHEMA.properties.reads, threads: SCHEMA.properties.threads } })
    version.value = '1'
    await settle()

    expect(launch.values.value.threads).toBe(12)
    expect(launch.bindings.value).toEqual({ '/reads': pin('reads', 'node-2') })
    expect(launch.versionNote.value).toEqual({ version: '1', lost: ['Reference'], left: ['s3://refs/refs/sample.fastq.gz'] })
    scope.stop()
  })

  it('keeps them over a version that could not be read, and drops them for another workflow or session', async () => {
    vi.mocked(Api.listWorkflowVersions).mockResolvedValue({ items: [{ workflow_id: 'wf-1', version: '2', language: 'uwe' }, { workflow_id: 'wf-1', version: '1', language: 'uwe' }], next_cursor: null, total: null })
    const version = ref('')
    const workflowId = ref('wf-1')
    const scope = effectScope()
    const launch = scope.run(() => Launch.useWorkflowLaunch({ workflowId, version, groupId: ref('g1') }))!
    const fill = async () => {
      launch.bind('/reads', [pin('reads', 'node-2')], false)
      launch.setField('/threads', 12)
      vi.mocked(Api.getWorkflowSchema).mockRejectedValueOnce(new ApiError(503, 'Unavailable'))
      version.value = version.value ? '' : '1'
      await settle()
      expect(launch.loadState.value).toBe('error')
    }
    await settle()
    await fill()
    await launch.reload()
    expect(launch.loadState.value).toBe('ready')
    expect(launch.values.value.threads).toBe(12)
    expect(launch.bindings.value).toEqual({ '/reads': pin('reads', 'node-2') })

    await fill()
    sessionEpoch.value = 2
    await settle()
    expect(launch.values.value).toEqual({ threads: 4 })
    expect(launch.bindings.value).toEqual({})

    await fill()
    workflowId.value = 'wf-2'
    await settle()
    expect(launch.values.value).toEqual({ threads: 4 })
    scope.stop()
  })
})

describe('the settings of an earlier run', () => {
  it('lists the ended runs of this workflow from every node, newest first, and fills only the settings', async () => {
    vi.mocked(Api.listWorkflowRuns).mockImplementation(async (query, client) => ({
      items: (client.baseUrl ?? '').includes('node-4')
        ? [{ ...earlierRun(), run_id: 'R1', created_at: '2026-11-22T08:00:00Z', state: 'succeeded' as const }, { ...earlierRun(), run_id: 'R2', state: 'running' as const }]
        : [{ ...earlierRun(), run_id: 'R0' }, { ...earlierRun(), run_id: 'R9', workflow_id: query.workflow_id === 'wf-1' ? 'wf-1' : 'x' }].filter((entry) => entry.run_id === 'R0'),
      next_cursor: null,
      total: null,
    }))
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun({ run_id: 'R1', values: { threads: 16, reads: 's3://elsewhere/a.fq' } }))
    const { launch, scope } = mountLaunch(null, { otherNodes: ref(['node-4']) })
    await settle()

    expect(vi.mocked(Api.listWorkflowRuns).mock.calls[0][0]).toEqual({ workflow_id: 'wf-1', group_id: 'g1', limit: 50, cursor: undefined })
    expect(launch.earlier.value.map((entry) => entry.run.run_id)).toEqual(['R1', 'R0'])
    launch.bind('/reads', [pin('reads', 'node-2')], false)
    await launch.fillSettings('R1')
    expect(clientOf(vi.mocked(Api.getWorkflowRunSnapshot).mock.calls[0])).toBe('https://node-4.test/api/v1')
    expect(launch.values.value.threads).toBe(16)
    expect(launch.values.value.reads).toBe('s3://reads/reads/sample.fastq.gz')
    expect(launch.bindings.value).toEqual({ '/reads': pin('reads', 'node-2') })
    expect(launch.filledFrom.value).toMatchObject({ withInputs: false, kept: ['Threads'] })
    scope.stop()
  })

  it('keeps a file pattern typed by hand', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({ type: 'object', properties: { reads: { type: 'string', format: 'file-path-pattern' }, threads: { type: 'integer', default: 4 } } })
    vi.mocked(Api.listWorkflowRuns).mockResolvedValue({ items: [{ ...earlierRun(), run_id: 'R1', state: 'succeeded' }], next_cursor: null, total: null })
    vi.mocked(Api.getWorkflowRunSnapshot).mockResolvedValue(earlierRun({ run_id: 'R1', values: { threads: 16, reads: 's3://elsewhere/*.fq' }, inputs: {} }))
    const { launch, scope } = mountLaunch()
    await settle()
    launch.setField('/reads', 's3://reads/run/*.fastq.gz')
    await launch.fillSettings('R1')
    expect(launch.values.value).toEqual({ threads: 16, reads: 's3://reads/run/*.fastq.gz' })
    scope.stop()
  })

  it('reads past a page of active runs and keeps each node cursor for older runs', async () => {
    const active = Array.from({ length: 50 }, (_, index) => ({ ...earlierRun(), run_id: `A${index}`, state: 'running' as const }))
    vi.mocked(Api.listWorkflowRuns).mockImplementation(async (query) => (
      !query.cursor ? { items: active, next_cursor: 'c2', total: null }
        : query.cursor === 'c2' ? { items: [{ ...earlierRun(), run_id: 'R51', created_at: '2026-11-02T08:00:00Z' }], next_cursor: 'c3', total: null }
          : { items: [{ ...earlierRun(), run_id: 'R52', created_at: '2026-11-01T08:00:00Z' }], next_cursor: null, total: null }))
    const { launch, scope } = mountLaunch(null)
    await settle()
    expect(launch.earlier.value.map((entry) => entry.run.run_id)).toEqual(['R51'])
    expect(launch.earlierMore.value).toBe(true)

    await launch.loadOlderRuns()
    expect(vi.mocked(Api.listWorkflowRuns).mock.lastCall?.[0]).toMatchObject({ cursor: 'c3' })
    expect(launch.earlier.value.map((entry) => entry.run.run_id)).toEqual(['R51', 'R52'])
    expect(launch.earlierMore.value).toBe(false)
    scope.stop()
  })
})

// ── Starting from picked data ────────────────────────────────────────────────

type Item = import('@/lib/workflows/launchMatch').LaunchItem
const file = (key: string, node: string, bucket = 'reads'): Item => ({ kind: 'file', bucket, key, version_id: `v-${key}`, source_node_id: node })
const handoffOf = (items: Item[], epoch = 1) => ({ workflowId: 'wf-1', epoch, origin: 'data' as const, groupId: 'g1', items })
const exact = (item: Item) => ({ bucket: item.bucket, key: item.key, version_id: item.version_id, source_node_id: item.source_node_id })

describe('starting a run from Data or a dataset', () => {
  it('binds a picked file with its exact version and plans and starts on the node that holds it', async () => {
    vi.useFakeTimers()
    const reads = file('run/S1.fastq.gz', 'node-3')
    const { launch, scope } = mountLaunch(handoffOf([reads]))
    await settle()

    expect(launch.bindings.value).toEqual({ '/reads': exact(reads) })
    expect(launch.values.value.reads).toBe('s3://reads/run/S1.fastq.gz')
    expect(launch.routeNode.value).toBe('node-3')
    await vi.advanceTimersByTimeAsync(Launch.PLAN_DELAY_MS)
    expect(clientOf(vi.mocked(Api.planWorkflowRun).mock.calls[0])).toBe('https://node-3.test/api/v1')
    await launch.submit()
    const [body, , client] = vi.mocked(Api.startWorkflowRun).mock.calls[0]
    expect(client.baseUrl).toBe('https://node-3.test/api/v1')
    expect(body.inputs).toEqual({ '/reads': exact(reads) })
    scope.stop()
  })

  it('puts many files of a format on the list field that takes it and one FASTA on its own field', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({
      type: 'object',
      properties: {
        alignments: { type: 'array', items: { type: 'string', format: 'file-path', fileFormat: 'edam:format_2572' } },
        reference: { type: 'string', format: 'file-path', fileFormat: 'http://edamontology.org/format_1929' },
        // An output folder is where the run writes, so a picked folder goes to the data folder.
        outdir: { type: 'string', format: 'directory-path' },
        index_dir: { type: 'string', format: 'directory-path' },
      },
    })
    const first = file('a.bam', 'node-2')
    const second = file('b.bam', 'node-2')
    const fasta = file('ref/genome.fa', 'node-2', 'refs')
    const folder: Item = { kind: 'folder', bucket: 'reads', key: 'out/', version_id: '', source_node_id: 'node-2' }
    const notes = file('notes.txt', 'node-2')
    const { launch, scope } = mountLaunch(handoffOf([first, fasta, second, folder, notes]))
    await settle()

    expect(launch.bindings.value).toEqual({
      '/alignments': [exact(first), exact(second)],
      '/reference': exact(fasta),
      '/index_dir': exact(folder),
    })
    expect(launch.unmatched.value.map((item) => item.key)).toEqual(['notes.txt'])
    scope.stop()
  })

  it('offers picked FASTQ files as a sample sheet and binds the written sheet with the reads it names', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({
      type: 'object',
      required: ['input'],
      properties: { input: { type: 'string', format: 'file-path', schema: 'assets/schema_input.json', title: 'Samples' } },
    })
    const mates = [file('S1_R1.fastq.gz', 'node-2'), file('S1_R2.fastq.gz', 'node-2')]
    const { launch, scope } = mountLaunch(handoffOf(mates))
    await settle()

    expect(launch.bindings.value).toEqual({})
    expect(launch.sheetOffer.value).toEqual({ pointer: '/input', files: mates.map(exact) })
    const sheet = { bucket: 'reads', key: 'samplesheet.csv', version_id: 'v-sheet', source_node_id: 'node-2' }
    launch.bindSheet('/input', sheet, mates.map(exact))
    await settle()
    expect(launch.sheetOffer.value).toBeNull()
    expect(launch.bindings.value).toEqual({ '/input': [sheet, ...mates.map(exact)] })
    expect(launch.values.value.input).toBe('s3://reads/samplesheet.csv')
    expect(launch.routeNode.value).toBe('node-2')
    scope.stop()
  })

  it('ignores picks of an earlier session', async () => {
    const { launch, scope } = mountLaunch(handoffOf([file('S1.fastq.gz', 'node-2')], 0))
    await settle()
    expect(launch.bindings.value).toEqual({})
    expect(launch.routeNode.value).toBeNull()
    scope.stop()
  })
})

describe('the handoff between pages', () => {
  it('hands the picks to the launch of the same workflow once, and to no other', () => {
    const handoff = Handoff.useWorkflowLaunchContext()
    const items = [file('S1.fastq.gz', 'node-2')]
    handoff.stash('wf-1', items, 'dataset', 'g1')
    items[0].version_id = 'changed later'
    expect(handoff.take('wf-1')?.items).toEqual([file('S1.fastq.gz', 'node-2')])
    expect(handoff.take('wf-1')).toBeNull()

    handoff.stash('wf-2', items, 'data')
    expect(handoff.take('wf-1')).toBeNull()
    expect(handoff.take('wf-2')).toBeNull()
  })

  it('drops the picks when the session changes', async () => {
    const handoff = Handoff.useWorkflowLaunchContext()
    handoff.stash('wf-1', [file('S1.fastq.gz', 'node-2')], 'data')
    sessionEpoch.value = 2
    await settle()
    expect(handoff.held.value).toBeNull()
    expect(handoff.take('wf-1')).toBeNull()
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
const sheetDialog: { props: Record<string, unknown> | null } = { props: null }
const SheetDialog = defineComponent({
  props: { open: Boolean, field: Object, files: Array, groupId: String, targetNode: String },
  setup: (props) => () => {
    sheetDialog.props = { ...props }
    return h('section', { 'data-sheet-dialog': '' })
  },
})
const sync = { load: vi.fn(), state: ref('ready'), status: ref({ realmReachable: false }) }
const memberGroups = ref<Array<{ group_id: string; writes: boolean }>>([])
let secretScope = 'user'
const route = reactive({ params: { workflowId: 'wf-1' } as Record<string, string>, query: {} as Record<string, string> })
const router = { push: vi.fn(), replace: vi.fn() }

// What the Desk's Start window handed to this launch page; null for a page opened in another way.
const desk: { taken: { items: Item[]; left: Array<{ name: string; reason: string }> } | null } = { taken: null }
const view = compileClientComponent(new URL('../../../views/WorkflowLaunchView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRoute: () => route, useRouter: () => router },
  '@/components/dashboard/PageHeader.vue': moduleDefault(Plain('header')),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/IconButton.vue': moduleDefault(Plain('button')),
  '@/components/ui/Input.vue': moduleDefault(defineComponent({
    inheritAttrs: false,
    props: { modelValue: String },
    emits: ['update:modelValue'],
    setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, onInput: (value: string) => emit('update:modelValue', value) }),
  })),
  '@/components/secrets/SecretBindingPicker.vue': moduleDefault(defineComponent({
    props: { modelValue: Object, groupId: String },
    emits: ['update:modelValue'],
    setup: (props, { emit }) => () => h('button', { 'data-picker': props.groupId, onClick: () => emit('update:modelValue', { scope: secretScope, name: 'orcid-token' }) }, 'Pick secret'),
  })),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Plain('div')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/InfoHint.vue': moduleDefault(Empty),
  '@/components/ui/OptionToggle.vue': moduleDefault(Toggle),
  '@/components/ui/SectionHeading.vue': moduleDefault(Empty),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/components/ui/SearchableSelect.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/components/compute/workflows/OutputTargetCard.vue': moduleDefault(Empty),
  '@/components/compute/run/RunBar.vue': moduleDefault(Empty),
  '@/components/compute/workflows/SampleSheetPreviewDialog.vue': moduleDefault(SheetDialog),
  '@/components/compute/workflows/SchemaForm.vue': moduleDefault(Empty),
  '@/components/compute/workflows/WorkflowPlanPreview.vue': moduleDefault(Empty),
  '@/composables/useGroupSelection': { activeGroupId: ref('g1') },
  '@/composables/useAruna': await import('@/composables/useAruna'),
  '@/composables/useDeviceSync': { useDeviceSync: () => sync },
  '@/composables/useWorkflowLaunch': Launch,
  '@/composables/useWorkflowLaunchContext': Handoff,
  '@/components/workbench/launch': { fileName: (item: Item) => `${item.bucket}/${item.key}`, useLaunchFiles: () => ({ take: () => desk.taken }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ targets: ref([]), displayName: (id: string) => id }) },
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ groups: memberGroups, canWrite: (id: string) => memberGroups.value.some((group) => group.group_id === id && group.writes) }) },
  '@/lib/api/workflows': { languageLabel: (language: string) => language },
  '@/lib/formatCount': await import('@/lib/formatCount'),
  '@/lib/utils': await import('@/lib/utils'),
  '@/lib/workflows/runFill': await import('@/lib/workflows/runFill'),
  '@/lib/workflows/runState': await import('@/lib/workflows/runState'),
  '@/lib/workflows/schemaForm': await import('@/lib/workflows/schemaForm'),
  '@/lib/desktop': { isDesktop: () => true },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/compute/workflows/launchBridge': await import('@/components/compute/workflows/launchBridge'),
  '@/composables/groupBuckets': { bucketNode: async (bucket: string) => (bucket === 'results' ? { node: 'node-2' } : `${bucket} is no bucket of this group that this person can read.`) },
  '@/composables/useAssistantWorkflowLaunch': await import('@/composables/useAssistantWorkflowLaunch'),
})

const runButton = (root: HostNode) => nodes(root).find((node) => node.tag === 'button' && content(node).trim() === 'Run')!
const offline = (root: HostNode) => nodes(root).some((node) => node.props['data-offline'] !== undefined)

describe('the launch page with the assistant', () => {
  it('reads the form and fills settings, results and secrets, never data inputs, and never starts a run', async () => {
    const mounted = await mountApp(view)
    await settle()
    await flush()
    const { useAssistantWorkflowLaunch } = await import('@/composables/useAssistantWorkflowLaunch')
    const bridge = useAssistantWorkflowLaunch().bridge.value!
    const summary = bridge.summary()
    expect(summary.workflow).toMatchObject({ workflow_id: 'wf-1', name: 'Align', version: '2', group: 'Lab one' })
    expect(summary.fields.find((field) => field.pointer === '/threads')).toMatchObject({ kind: 'integer', value: 4, data_input: false })
    expect(summary.fields.find((field) => field.pointer === '/reads')).toMatchObject({ required: true, data_input: true })
    expect(summary.issues).toContain('Reads required')

    expect(await bridge.prepare({ values: { '/reads': 's3://x/y' } })).toBe('Reads is a data input: the person picks its files in the form.')
    expect(await bridge.prepare({ values: { '/threads': 2.5 } })).toBe('Threads is a whole number.')
    const offer = await bridge.prepare({ values: { '/threads': 8 }, output: { bucket: 'results', folder: 'align' }, secrets: [{ secret: 'TOKEN', scope: 'user', name: 'orcid-token' }] })
    if (typeof offer === 'string') throw new Error(offer)
    expect(offer.lines).toEqual(['Threads: 8', 'Results go to: results/align/', 'Secret TOKEN: the user secret orcid-token'])
    expect(offer.apply()).toBeNull()
    const after = bridge.summary()
    expect(after.fields.find((field) => field.pointer === '/threads')!.value).toBe(8)
    expect(after.output).toEqual({ bucket: 'results', folder: 'align/', node: 'node-2' })
    expect(after.secrets).toEqual([{ secret: 'TOKEN', binding: { scope: 'user', name: 'orcid-token' } }])
    expect(Api.startWorkflowRun).not.toHaveBeenCalled()
    mounted.app.unmount()
    expect(useAssistantWorkflowLaunch().bridge.value).toBeNull()
  })
})

describe('the launch page in the desktop', () => {
  it('opens the enclosing section before scrolling to and focusing a required input', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue(NF_DEMO)
    const mounted = await mountApp(view)
    await settle()
    await flush()
    const section = { open: false }
    const visited: string[] = []
    const row = { dataset: { pointer: '/input' }, closest: () => section, scrollIntoView: () => visited.push(section.open ? 'open' : 'closed') }
    vi.stubGlobal('document', { querySelectorAll: () => [row], getElementById: (id: string) => ({ focus: () => visited.push(id) }) })
    try {
      const chip = nodes(mounted.root).find((node) => node.tag === 'button' && content(node).trim() === 'Input: Needed')!
      ;(chip.props.onClick as () => void)()
      expect(visited).toEqual(['open', 'field-/input'])
    } finally {
      vi.unstubAllGlobals()
      mounted.app.unmount()
    }
  })

  it('keeps Run off while a required value is missing', async () => {
    runTarget.target.value = 'local'
    const mounted = await mountApp(view)
    await settle()
    await flush()
    expect(runButton(mounted.root).props.disabled).toBe(true)
    mounted.app.unmount()
  })

  it('lists every required value with its state and names what is still needed next to Run', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue(NF_DEMO)
    const mounted = await mountApp(view)
    await settle()
    await flush()
    const bar = nodes(mounted.root).find((node) => node.props['data-needed'] !== undefined)!
    expect(content(bar)).toContain('Input: Needed')
    expect(content(bar)).toContain('Outdir: Ready')
    expect(content(bar)).toContain('Genome: Ready')
    const still = nodes(mounted.root).find((node) => node.props['data-still-needed'] !== undefined)!
    expect(content(still).trim()).toBe('Input')
    mounted.app.unmount()
  })

  it('names a value that an optional group needs, so Run never stays off without a reason', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({
      type: 'object',
      properties: { advanced: { type: 'object', required: ['threads'], properties: { threads: { type: 'integer' }, mode: { type: 'string', default: 'fast' } } } },
    })
    const mounted = await mountApp(view)
    await settle()
    await flush()
    expect(runButton(mounted.root).props.disabled).toBe(true)
    const still = nodes(mounted.root).find((node) => node.props['data-still-needed'] !== undefined)
    expect(still && content(still).trim()).toBe('Threads')
    mounted.app.unmount()
  })

  it('warns that a realm run cannot start offline, and runs on this computer instead', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({ ...SCHEMA, required: [] })
    deviceIdentity.value = { nodeId: 'device-1', realm: 'realm' }
    searchBuckets.mockResolvedValue({ hits: [{ bucket: 'desk', node_id: 'device-1', group_id: 'g1' }], next_cursor: null })
    const mounted = await mountApp(view)
    await settle()
    await flush()

    expect(sync.load).toHaveBeenCalled()
    expect(offline(mounted.root)).toBe(true)
    expect(runButton(mounted.root).props.disabled).toBe(true)

    const local = nodes(mounted.root).find((node) => node.tag === 'button' && content(node) === 'This computer')!
    ;(local.props.onClick as () => void)()
    await settle()
    await flush()
    expect(runTarget.local.value).toBe(true)
    expect(offline(mounted.root)).toBe(false)
    expect(runButton(mounted.root).props.disabled).toBe(false)
    mounted.app.unmount()
  })
})

describe('the vault secrets of a launch', () => {
  it('adds a secret row, holds Run while its name has no secret and lets it go once one is picked', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({ ...SCHEMA, required: [] })
    runTarget.target.value = 'local'
    deviceIdentity.value = { nodeId: 'device-1', realm: 'realm' }
    searchBuckets.mockResolvedValue({ hits: [{ bucket: 'desk', node_id: 'device-1', group_id: 'g1' }], next_cursor: null })
    const mounted = await mountApp(view)
    await settle()
    await flush()
    expect(runButton(mounted.root).props.disabled).toBe(false)

    const add = nodes(mounted.root).find((node) => node.props['data-add-secret'] !== undefined)!
    ;(add.props.onClick as () => void)()
    await flush()
    const name = nodes(mounted.root).find((node) => node.tag === 'input' && node.props['aria-label'] === 'Secret name 1')!
    ;(name.props.onInput as (value: string) => void)('API_TOKEN')
    await flush()
    expect(nodes(mounted.root).some((node) => node.props['data-secrets-problem'] !== undefined)).toBe(true)
    expect(runButton(mounted.root).props.disabled).toBe(true)

    const pick = async (scope: string) => {
      secretScope = scope
      const picker = nodes(mounted.root).find((node) => node.props['data-picker'] === 'g1')!
      ;(picker.props.onClick as () => void)()
      await flush()
    }
    // This computer reads only its own secrets.
    await pick('user')
    expect(content(nodes(mounted.root).find((node) => node.props['data-secrets-problem'] !== undefined)!)).toContain('This computer can use only its own secrets.')
    expect(runButton(mounted.root).props.disabled).toBe(true)
    await pick('node')
    expect(nodes(mounted.root).some((node) => node.props['data-secrets-problem'] !== undefined)).toBe(false)
    expect(runButton(mounted.root).props.disabled).toBe(false)
    mounted.app.unmount()
  })
})

describe('a member who may only read', () => {
  it('gets no Run and one line why, and only once the group roles are known', async () => {
    memberGroups.value = []
    let mounted = await mountApp(view)
    await settle()
    await flush()
    expect(runButton(mounted.root)).toBeDefined()
    mounted.app.unmount()

    memberGroups.value = [{ group_id: 'g1', writes: false }]
    mounted = await mountApp(view)
    await settle()
    await flush()
    expect(runButton(mounted.root)).toBeUndefined()
    const line = nodes(mounted.root).find((node) => node.props['data-read-only'] !== undefined)!
    expect(content(line)).toContain('You may read this workflow but not start runs in Lab one.')
    memberGroups.value = []
    mounted.app.unmount()
  })
})

describe('the launch page with picked FASTQ files', () => {
  it('offers the sample sheet and opens its review for the sheet field', async () => {
    vi.mocked(Api.getWorkflowSchema).mockResolvedValue({
      type: 'object',
      properties: { input: { type: 'string', format: 'file-path', schema: 'assets/schema_input.json', title: 'Samples' } },
    })
    const mates = [file('S1_R1.fq.gz', 'node-2'), file('S1_R2.fq.gz', 'node-2')]
    Handoff.useWorkflowLaunchContext().stash('wf-1', mates, 'data')
    sheetDialog.props = null
    const mounted = await mountApp(view)
    await settle()
    await flush()

    const offer = nodes(mounted.root).find((node) => node.props['data-sheet-offer'] !== undefined)!
    expect(content(offer)).toContain('2 picked FASTQ files fit Samples as a sample sheet.')
    const review = nodes(offer).find((node) => node.tag === 'button' && content(node).includes('Review sample sheet'))!
    ;(review.props.onClick as () => void)()
    await flush()
    // Read through a cast: the reset above narrows the field to null for the checker.
    const opened = sheetDialog.props as Record<string, unknown> | null
    expect(opened?.open).toBe(true)
    expect((opened?.field as { pointer: string }).pointer).toBe('/input')
    expect(opened?.files).toEqual(mates.map(exact))
    // No input picks the run's node yet, so the sheet names the holder of every read.
    expect(opened?.targetNode).toBeNull()
    mounted.app.unmount()
  })
})

describe('the launch page opened from the Start window', () => {
  const notices = (root: HostNode, key: string) => nodes(root).filter((node) => node.props[key] !== undefined)

  it('names each selected file it does not use with its reason, and a page opened otherwise counts them as before', async () => {
    // Reads and Reference take one file each, so the third is not used.
    const picks = [file('S1.fastq', 'node-2'), file('S2.fastq', 'node-2'), file('more.fastq', 'node-2')]
    desk.taken = { items: picks, left: [{ name: 'raw/gone.fastq', reason: 'It is no longer found.' }] }
    Handoff.useWorkflowLaunchContext().stash('wf-1', picks, 'data')
    let mounted = await mountApp(view)
    await settle()
    await flush()
    const left = notices(mounted.root, 'data-desk-left')
    expect(left).toHaveLength(1)
    expect(left[0]!.props.lines).toEqual(['raw/gone.fastq: It is no longer found.', 'reads/more.fastq: No compatible input'])
    expect(notices(mounted.root, 'data-unmatched')).toHaveLength(0)
    mounted.app.unmount()

    desk.taken = null
    Handoff.useWorkflowLaunchContext().stash('wf-1', picks, 'data')
    mounted = await mountApp(view)
    await settle()
    await flush()
    expect(notices(mounted.root, 'data-desk-left')).toHaveLength(0)
    expect(content(notices(mounted.root, 'data-unmatched')[0]!)).toContain('1 picked item fits no input of this workflow.')
    mounted.app.unmount()
  })
})
