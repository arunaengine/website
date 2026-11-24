import { effectScope, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

const aruna = {
  sessionEpoch: ref(1),
  authToken: ref('token'),
  apiBaseUrl: ref('https://node-1.test/api/v1'),
  userInfo: ref({
    user: { user_id: 'u1' },
    groups: [
      { group_id: 'g1', display_name: 'Lab', roles: [{ role_id: 'r', name: 'reader', permissions: { '/realm/g/g1/**': 'READ' } }] },
      { group_id: 'g2', display_name: 'Core', roles: [{ role_id: 'r', name: 'writer', permissions: { '/realm/g/g2/meta/**': 'write' } }] },
    ],
  }),
}
vi.mock('@/composables/useAruna', () => ({ useAruna: () => aruna }))
vi.mock('@/composables/aruna/state', () => ({
  nodeClientReady: vi.fn(async () => ({ baseUrl: 'https://node-1.test/api/v1', token: 'token' })),
  readStored: () => '',
  storeValue: () => {},
}))
vi.mock('@/lib/api', () => ({ apiErrorMessage: (cause: unknown) => String(cause) }))
vi.mock('@/lib/api/workflows', () => ({ listWorkflows: vi.fn(), listTools: vi.fn(), deleteWorkflow: vi.fn() }))

const { useWorkflowCatalog, useWorkflowGroups } = await import('./useWorkflowCatalog')
const Api = await import('@/lib/api/workflows')

const settle = async () => {
  for (let turn = 0; turn < 6; turn++) await nextTick()
}

afterEach(() => {
  vi.useRealTimers()
  vi.mocked(Api.listWorkflows).mockReset()
})

describe('workflow catalog', () => {
  it('drops a late answer for a search the user already changed', async () => {
    vi.useFakeTimers()
    const answers: Array<(value: unknown) => void> = []
    vi.mocked(Api.listWorkflows).mockImplementation(() => new Promise((resolve) => answers.push(resolve as (value: unknown) => void)))
    const text = ref('')
    const scope = effectScope()
    const catalog = scope.run(() => useWorkflowCatalog({ groupId: ref('g1'), scope: ref('group'), language: ref(''), text }))!
    await settle()

    text.value = 'rna'
    await settle()
    vi.advanceTimersByTime(300)
    await settle()
    expect(vi.mocked(Api.listWorkflows).mock.calls.map((call) => call[0].q)).toEqual([undefined, 'rna'])

    answers[1]({ items: [{ workflow_id: 'rna-seq' }], next_cursor: null })
    await settle()
    answers[0]({ items: [{ workflow_id: 'old' }], next_cursor: 'c2' })
    await settle()

    expect(catalog.items.value.map((item) => item.workflow_id)).toEqual(['rna-seq'])
    expect(catalog.hasNext.value).toBe(false)
    scope.stop()
  })

  it('forgets the rows of the old session', async () => {
    vi.mocked(Api.listWorkflows).mockResolvedValueOnce({ items: [{ workflow_id: 'mine' } as never], next_cursor: null, total: null })
    vi.mocked(Api.listWorkflows).mockImplementationOnce(() => new Promise(() => {}))
    const scope = effectScope()
    const catalog = scope.run(() => useWorkflowCatalog({ groupId: ref('g1'), scope: ref('group'), language: ref(''), text: ref('') }))!
    await settle()
    expect(catalog.state.value).toBe('ready')

    aruna.sessionEpoch.value++
    await settle()
    expect(catalog.items.value).toEqual([])
    expect(catalog.state.value).toBe('loading')
    scope.stop()
  })

  it('offers write actions only in groups where a role grants WRITE', () => {
    const scope = effectScope()
    const groups = scope.run(() => useWorkflowGroups())!
    expect(groups.writable.value.map((group) => group.group_id)).toEqual(['g2'])
    expect(groups.canWrite('g1')).toBe(false)
    expect(groups.canWrite('g2')).toBe(true)
    scope.stop()
  })
})
