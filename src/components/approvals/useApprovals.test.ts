import { effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Access } from '@/lib/automations/rights'

const listAutomations = vi.fn()
const listAutomationRuns = vi.fn()
const listInstalls = vi.fn()
const listApplets = vi.fn()
const features = ref<Record<string, { state: string; reason: string }>>({})
const rights = ref<Access>({ write: true, admin: true })

vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async (nodeId: string | null) => ({ baseUrl: nodeId ?? 'here' }) }))
vi.mock('@/components/compute/starts/nodes', async (original) => ({
  ...(await original<typeof import('@/components/compute/starts/nodes')>()),
  useHostNodes: () => ref([{ nodeId: null, name: 'Giessen main' }, { nodeId: 'n3', name: 'Frankfurt compute' }]),
}))
vi.mock('@/components/compute/starts/access', () => ({ useStartAccess: () => ({ access: () => rights.value, features: () => ({ automations: true, applets: true }) }) }))
vi.mock('@/composables/aruna/effectiveFeatures', () => ({ loadFeatures: async () => undefined, featureAnswer: () => ({ features: features.value }) }))
vi.mock('@/lib/api/automations', async (original) => ({
  ...(await original<typeof import('@/lib/api/automations')>()),
  listAutomations: (...args: unknown[]) => listAutomations(...args),
  listAutomationRuns: (...args: unknown[]) => listAutomationRuns(...args),
}))
vi.mock('@/lib/api/plugins', async (original) => ({ ...(await original<typeof import('@/lib/api/plugins')>()), listInstalls: (...args: unknown[]) => listInstalls(...args) }))
vi.mock('@/lib/api/applets', async (original) => ({ ...(await original<typeof import('@/lib/api/applets')>()), listApplets: (...args: unknown[]) => listApplets(...args) }))
vi.mock('@/components/applets/access', () => ({ useAppletAccess: () => ({ access: () => ({ read: true, ...rights.value }), features: () => ({ automations: true, applets: features.value.applets ? false : true }) }) }))

const { useApprovals } = await import('./useApprovals')

const spec = { triggers: [{ kind: 'manual' }], stages: [], conditions: { mode: 'all', items: [] }, scope: {} }
const pending = { spec, requested_by: 'u1', requested_at: '2026-11-28T08:00:00Z' }
const flow = (id: string, extra = {}) => ({ automation_id: id, name: id, host_node: 'n3', lifecycle: 'waiting_for_approval', pending, approved_by: null, spec, revision: 2, ...extra })
const run = (id: string) => ({ firing_id: id, automation_id: 'A1', state: 'waiting_for_approval', trigger_kind: 'manual', trigger_event: { kind: 'manual', actor: 'u2', values: {} }, stages: [{ name: 'review', state: 'waiting_for_approval', started_at: '2026-11-28T09:00:00Z', receipt: { expires_at: null } }], created_at: '2026-11-28T09:00:00Z' })
const install = { id: 'i1', plugin: 'fastq-qc', version: '0.4.0', status: 'blocked', blocked_reason: null, summary: { title: 'Check FASTQ quality', permissions: [] } }
const page = <T>(items: T[]) => ({ items, next_cursor: null })
const reads = { read: ['/r/g/g/data/n1/raw/**'] as string[], references: [] as string[], start: null, submissions: null, limits: {} }
const applet = (id: string, grants: typeof reads = { ...reads, read: [] }, extra = {}) => ({ applet_id: id, group_id: 'g', name: id, host_node: 'n1', lifecycle: 'live', live_version: 1, versions: [], grants, pending: { version: 2, access: 'public', grants, origins: [], requested_by: 'u1', requested_at: '2026-11-28T10:00:00Z' }, ...extra })
const settle = async () => {
  for (let turn = 0; turn < 5; turn++) await nextTick()
  await new Promise((done) => setTimeout(done, 0))
}

function start(groupAdmin = true, groupId = ref('g')) {
  const scope = effectScope()
  const approvals = scope.run(() => useApprovals(() => ({ groupId: groupId.value, groupAdmin })))!
  return { approvals, scope, groupId }
}

beforeEach(() => {
  features.value = {}
  rights.value = { write: true, admin: true }
  listAutomations.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => page(client.baseUrl === 'n3' ? [flow('A1'), flow('A2', { lifecycle: 'active', pending: null })] : []))
  listAutomationRuns.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => page(client.baseUrl === 'n3' ? [run('F1')] : []))
  listInstalls.mockResolvedValue([install, { ...install, id: 'i2', status: 'active' }])
  listApplets.mockImplementation(async () => page([]))
})
afterEach(() => vi.clearAllMocks())

describe('what waits in a group', () => {
  it('lists every kind for a group admin and counts them', async () => {
    const { approvals, scope } = start()
    await settle()
    expect(approvals.rows.value.map((row) => [row.subject, row.name, row.decides])).toEqual([
      ['workflow', 'A1', true],
      ['step', 'A1, one run', true],
      ['plugin', 'Check FASTQ quality', true],
    ])
    expect(listAutomationRuns).toHaveBeenCalledWith(expect.objectContaining({ group_id: 'g', state: 'waiting_for_approval' }), { baseUrl: 'n3' }, expect.anything())
    expect(approvals.count.value).toBe(3)
    scope.stop()
  })

  it('never asks a member for plugin updates, and lets a member only look', async () => {
    rights.value = { write: true, admin: false }
    const { approvals, scope } = start(false)
    await settle()
    expect(listInstalls).not.toHaveBeenCalled()
    expect(approvals.parts.value.plugin.state).toBe('refused')
    expect(approvals.rows.value.every((row) => !row.decides)).toBe(true)
    expect(approvals.count.value).toBe(2)
    scope.stop()
  })

  it('keeps the count unknown while a node does not answer, and names it', async () => {
    listAutomationRuns.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => {
      if (client.baseUrl === 'n3') throw new TypeError('Failed to fetch')
      return page([])
    })
    const { approvals, scope } = start()
    await settle()
    expect(approvals.parts.value.workflow).toMatchObject({ state: 'unknown', failed: ['Frankfurt compute'] })
    expect(approvals.count.value).toBeNull()
    expect(approvals.rows.value.map((row) => row.subject)).toEqual(['workflow', 'plugin'])
    scope.stop()
  })

  it('asks nothing of a kind whose feature is off for the group', async () => {
    features.value = { automations: { state: 'off', reason: 'group' }, plugins: { state: 'off', reason: 'realm' } }
    const { approvals, scope } = start()
    await settle()
    expect(listAutomations).not.toHaveBeenCalled()
    expect(listAutomationRuns).not.toHaveBeenCalled()
    expect(listInstalls).not.toHaveBeenCalled()
    expect(approvals.parts.value.workflow).toMatchObject({ state: 'off', offBy: 'group' })
    expect(approvals.count.value).toBe(0)
    scope.stop()
  })

  it('takes a decision at once and reads again', async () => {
    const { approvals, scope } = start()
    await settle()
    listAutomations.mockClear()
    approvals.settle(flow('A1', { lifecycle: 'active', pending: null, approved_by: 'u3', revision: 3 }) as never)
    expect(approvals.rows.value.some((row) => row.key === 'workflow:A1')).toBe(false)
    await settle()
    expect(listAutomations).toHaveBeenCalled()
    scope.stop()
  })

  it('lists applet versions that wait, which a member who writes decides unless they ask for grants', async () => {
    rights.value = { write: true, admin: false }
    listApplets.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => page(client.baseUrl === 'here' ? [applet('Plain'), applet('Reads', reads), applet('Idle', reads, { pending: null })] : []))
    const { approvals, scope } = start(false)
    await settle()
    const rows = approvals.rows.value.filter((row) => row.subject === 'applet').map((row) => [row.name, row.decides])
    expect(rows).toEqual([['Plain', true], ['Reads', true]])
    expect(approvals.parts.value.applet.state).toBe('ready')
    scope.stop()
  })

  it('reads applet versions while applets are off, so a rejection stays possible', async () => {
    features.value = { applets: { state: 'off', reason: 'group' } }
    listApplets.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => page(client.baseUrl === 'here' ? [applet('Plain')] : []))
    const { approvals, scope } = start()
    await settle()
    expect(approvals.parts.value.applet).toMatchObject({ state: 'ready', offBy: 'group' })
    expect(approvals.rows.value.find((row) => row.subject === 'applet')?.decides).toBe(true)
    scope.stop()
  })

  it('leaves applet versions unknown, with the count, while a node that hosts applets does not answer', async () => {
    listApplets.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => {
      if (client.baseUrl === 'n3') throw new TypeError('Failed to fetch')
      return page([applet('Plain')])
    })
    const { approvals, scope } = start()
    await settle()
    expect(approvals.parts.value.applet).toMatchObject({ state: 'unknown', failed: ['Frankfurt compute'] })
    expect(approvals.count.value).toBeNull()
    approvals.settle({ ...applet('Plain'), pending: null } as never)
    expect(approvals.rows.value.some((row) => row.subject === 'applet')).toBe(false)
    scope.stop()
  })

  it('drops a late answer for a group left behind', async () => {
    let release: (value: unknown) => void = () => {}
    listAutomationRuns.mockImplementation(async (query: { group_id: string }, client: { baseUrl: string }) => {
      if (query.group_id === 'g' && client.baseUrl === 'n3') return new Promise((done) => (release = done))
      return page([])
    })
    const { approvals, scope, groupId } = start()
    await settle()
    groupId.value = 'h'
    await settle()
    release(page([run('OLD')]))
    await settle()
    expect(approvals.rows.value.some((row) => row.subject === 'step')).toBe(false)
    scope.stop()
  })
})
