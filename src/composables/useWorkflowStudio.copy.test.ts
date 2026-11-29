import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import type { Automation, AutomationSpec } from '@/lib/api/automations'

const asked: Array<string | null> = []
const api = vi.hoisted(() => ({ getAutomation: vi.fn(), createAutomation: vi.fn(), getWorkflow: vi.fn(), listEdamFormats: vi.fn() }))

vi.mock('@/composables/aruna/state', () => ({
  nodeClientReady: async (node: string | null) => {
    asked.push(node)
    return { baseUrl: `https://${node ?? 'local'}.test/api/v1`, token: 'token' }
  },
}))
vi.mock('@/composables/useAruna', () => ({
  useAruna: () => ({ sessionEpoch: ref(1), userInfo: ref({ user: { user_id: 'jonas' } }), realmInfo: ref({ nodes: [] }) }),
}))
vi.mock('@/lib/api/automations', async (actual) => ({ ...(await actual<object>()), getAutomation: api.getAutomation, createAutomation: api.createAutomation }))
vi.mock('@/lib/api/workflows', async (actual) => ({ ...(await actual<object>()), getWorkflow: api.getWorkflow, listEdamFormats: api.listEdamFormats }))

const { NODE_WIDTH, useWorkflowStudio } = await import('./useWorkflowStudio')
const { renameInput } = await import('@/lib/workflows/composedModel')

const spec: AutomationSpec = {
  triggers: [{ kind: 'manual' }, { kind: 'schedule', every: 'day', at: '06:00', zone: 'Europe/Berlin' }],
  conditions: { mode: 'all', items: [] },
  stages: [
    { name: 'check', kind: 'run', workflow_id: 'quality', version: 3, values_json: '{}', output_bucket: 'results', output_prefix: 'checked/', secrets: {}, provenance_crate: false },
    { name: 'review', kind: 'approval', message: 'Look first.', timeout_ms: 1000 },
  ] as AutomationSpec['stages'],
  scope: { read: [], write: [], metadata: [], workflows: [], audiences: [], secrets: [], allow_downgrade: false, allow_outside_input: false, limits: { per_day: 4, cpu_cores: 2 } },
}
const source: Automation = {
  automation_id: 'share', group_id: 'plant', name: 'Share checked reads', description: 'Checks and shares.', host_node: 'n3', lifecycle: 'active',
  pause_reason: null, spec, pending: null, account: 'account', approved_by: 'jonas', approved_at: '2026-11-20T10:00:00Z', created_by: 'lena',
  created_at: '2026-11-20T09:00:00Z', updated_at: '2026-11-20T10:00:00Z', revision: 4, workflow_id: null,
}

async function flush() {
  for (let i = 0; i < 20; i += 1) await nextTick()
}

function open() {
  const scope = effectScope()
  const studio = scope.run(() => useWorkflowStudio({ workflowId: () => null, groupId: ref('plant'), node: () => 'n3', copyAutomation: () => 'share' }))!
  return studio
}

describe('a copy of a workflow with triggers and steps only', () => {
  beforeEach(() => {
    asked.length = 0
    for (const call of Object.values(api)) call.mockReset()
    api.getAutomation.mockResolvedValue(source)
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
  })

  it('keeps its triggers, steps and limits and reads them on the node that holds it', async () => {
    const studio = open()
    await flush()
    expect(studio.loadState.value).toBe('ready')
    expect(api.getAutomation).toHaveBeenCalledWith('share', expect.objectContaining({ baseUrl: 'https://n3.test/api/v1' }))
    expect(api.getWorkflow).not.toHaveBeenCalled()
    expect(studio.plan.value.triggers.map((trigger) => trigger.kind)).toEqual(['manual', 'schedule'])
    expect(studio.plan.value.stages.map((stage) => stage.name)).toEqual(['check', 'review'])
    expect(studio.plan.value.starts).toEqual([{ kind: 'starts', per: 'day', max: 4 }])
    expect(studio.plan.value.limits.cpu_cores).toBe(2)
    expect(studio.copiedFrom.value).toBe('Share checked reads')
  })

  it('drops its ID, approval and runs, and saves nothing before Save', async () => {
    const studio = open()
    await flush()
    expect(studio.automation.value).toBeNull()
    expect(studio.host.value).toBeNull()
    expect(studio.dirty.value).toBe(true)
    expect(JSON.stringify(studio.plan.value)).not.toMatch(/share|approved|account/)
    expect(api.createAutomation).not.toHaveBeenCalled()
    api.createAutomation.mockResolvedValue({ ...source, automation_id: 'new', lifecycle: 'draft', approved_by: null, approved_at: null, account: null, revision: 1 })
    studio.name.value = 'Copy of Share checked reads'
    await studio.save()
    const [body, client] = api.createAutomation.mock.calls[0]!
    expect(body).toMatchObject({ group_id: 'plant', name: 'Copy of Share checked reads' })
    expect(body).not.toHaveProperty('automation_id')
    expect(client.baseUrl).toBe('https://n3.test/api/v1')
  })
})

describe('the place of a renamed input', () => {
  it('stays where the card was', async () => {
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
    const studio = useWorkflowStudio({ workflowId: () => null, groupId: ref('plant') })
    await flush()
    studio.addInput('input')
    studio.moveNode('input:input', { x: 40, y: 320 })
    studio.apply(renameInput(studio.model.value, 'input:input', 'reads')!, { from: 'input:input', to: 'input:reads' })
    expect(studio.positions.value['input:reads']).toEqual({ x: 40, y: 320 })
    expect(studio.positions.value['input:input']).toBeUndefined()
  })
})

describe('the place of a new card', () => {
  it('is never on top of a card already placed', async () => {
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
    const studio = useWorkflowStudio({ workflowId: () => null, groupId: ref('plant') })
    await flush()
    studio.addInput('input')
    studio.apply(renameInput(studio.model.value, 'input:input', 'reads')!, { from: 'input:input', to: 'input:reads' })
    studio.addInput('input')
    const [first, second] = [studio.positions.value['input:reads']!, studio.positions.value['input:input']!]
    expect(Math.abs(first.x - second.x) >= NODE_WIDTH || Math.abs(first.y - second.y) >= 120).toBe(true)
  })
})
