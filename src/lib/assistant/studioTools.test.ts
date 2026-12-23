import { describe, expect, it, vi } from 'vitest'
import { studioTools, type StudioBridge, type StudioOffer, type StudioSummary } from '@/lib/assistant/studioTools'
import { DENIAL_MESSAGE, type ApprovalGate, type ApprovalRequest } from '@/lib/assistant/types'

const SUMMARY: StudioSummary = {
  group: 'Plant genomics',
  saved_name: '',
  name: '',
  starts_editable: true,
  tools_editable: true,
  triggers: [{ index: 0, kind: 'manual', words: 'Someone presses Run' }],
  conditions: { mode: 'all', items: [] },
  tools: [],
  tools_step: null,
  workflow_inputs: [],
  workflow_outputs: [],
  wires: [],
  results: null,
  steps: [],
  limits: 'Standard, the node\'s defaults',
  problems: [],
}

function bridge(offer: StudioOffer | string = { lines: ['Every day at 02:00 CET.'], apply: vi.fn(() => null) }) {
  return {
    summary: vi.fn(() => SUMMARY),
    choices: vi.fn(),
    findTools: vi.fn(async () => ({ tools: [] })),
    propose: vi.fn(async () => offer),
    check: vi.fn(() => ({ saved_name: '', unsaved_changes: true, errors: [], warnings: ['No trigger yet'], ready_to_save: true, approval: 'not saved yet', next_step: 'The person saves it with Save version.' })),
  } satisfies StudioBridge
}

function gate(approve = true, enabled = true) {
  const asked: Array<{ request: ApprovalRequest; always: boolean }> = []
  const value: ApprovalGate = { enabled: () => enabled, guards: () => true, ask: async (request, always) => (asked.push({ request, always }), approve) }
  return { value, asked }
}

async function call(tools: ReturnType<typeof studioTools>, name: string, input: unknown) {
  const entry = tools[name]
  if (!entry?.execute) throw new Error(`No tool ${name}`)
  return entry.execute(input as never, { toolCallId: 'call-1', messages: [], context: undefined })
}

const SCHEDULE = { trigger: { kind: 'schedule', every: 'day', at: '02:00' } }

describe('studio tools', () => {
  it('offers reading and proposals, and nothing that saves, starts or asks for approval', () => {
    const names = Object.keys(studioTools(bridge(), gate().value)).sort()

    expect(names).toEqual([
      'add_workflow_tool',
      'bind_workflow_secret',
      'check_workflow_draft',
      'find_workflow_tools',
      'list_workflow_choices',
      'read_workflow_draft',
      'remove_workflow_part',
      'set_workflow_condition',
      'set_workflow_limits',
      'set_workflow_name',
      'set_workflow_results',
      'set_workflow_step',
      'set_workflow_trigger',
      'undo_workflow_change',
      'wire_workflow_ports',
    ])
    expect(names.join(' ')).not.toMatch(/save|start|approv|pause|delete|submit/)
  })

  it('reads the draft without asking', async () => {
    const api = bridge()
    const approvals = gate()

    expect(await call(studioTools(api, approvals.value), 'read_workflow_draft', {})).toEqual(SUMMARY)
    expect(approvals.asked).toHaveLength(0)
  })

  it('asks with the plain words of the change while approvals are on, then applies it', async () => {
    const apply = vi.fn(() => null)
    const api = bridge({ lines: ['Every day at 02:00 CET.'], apply })
    const approvals = gate(true, true)

    const result = await call(studioTools(api, approvals.value), 'set_workflow_trigger', SCHEDULE)

    expect(api.propose).toHaveBeenCalledWith('trigger', SCHEDULE)
    expect(approvals.asked).toEqual([{ request: { id: 'call-1', name: 'set_workflow_trigger', input: SCHEDULE, changes: ['Every day at 02:00 CET.'], title: 'Trigger' }, always: false }])
    expect(apply).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ applied: ['Every day at 02:00 CET.'], draft: SUMMARY })
  })

  it('applies a checked change without asking while approvals are off', async () => {
    const apply = vi.fn(() => null)
    const approvals = gate(false, false)

    const result = await call(studioTools(bridge({ lines: ['Removes the step notify.'], apply }), approvals.value), 'remove_workflow_part', { part: 'step', name: 'notify' })

    expect(approvals.asked).toHaveLength(0)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ applied: ['Removes the step notify.'], draft: SUMMARY })
  })

  it('checks the draft without asking and without saving', async () => {
    const api = bridge()
    const approvals = gate()

    expect(await call(studioTools(api, approvals.value), 'check_workflow_draft', {})).toMatchObject({ ready_to_save: true, next_step: 'The person saves it with Save version.' })
    expect(approvals.asked).toHaveLength(0)
    expect(api.propose).not.toHaveBeenCalled()
  })

  it('changes nothing when the person declines', async () => {
    const apply = vi.fn(() => null)

    const result = await call(studioTools(bridge({ lines: ['x'], apply }), gate(false).value), 'set_workflow_condition', { condition: { kind: 'weekdays' } })

    expect(result).toEqual({ error: DENIAL_MESSAGE })
    expect(apply).not.toHaveBeenCalled()
  })

  it('never asks about a proposal the Studio refused', async () => {
    const approvals = gate()

    const result = await call(studioTools(bridge('The group has no bucket called x.'), approvals.value), 'set_workflow_step', { kind: 'copy', dest_bucket: 'x' })

    expect(result).toEqual({ error: 'The request was refused: "The group has no bucket called x."' })
    expect(approvals.asked).toHaveLength(0)
  })

  it('reports a draft that moved on while the person decided', async () => {
    const api = bridge({ lines: ['x'], apply: () => 'The workflow changed while the person decided.' })

    const result = await call(studioTools(api, gate().value), 'set_workflow_limits', { ready_set: 'small' })

    expect(result).toEqual({ error: 'The request was refused: "The workflow changed while the person decided."' })
  })

  it('hands every proposal tool its own part', async () => {
    const api = bridge()
    const tools = studioTools(api, gate().value)
    const parts: Record<string, string> = {
      add_workflow_tool: 'tool',
      set_workflow_step: 'step',
      set_workflow_results: 'results',
      set_workflow_name: 'name',
      remove_workflow_part: 'remove',
      undo_workflow_change: 'undo',
      wire_workflow_ports: 'wire',
      bind_workflow_secret: 'secret',
    }

    for (const [name, part] of Object.entries(parts)) {
      await call(tools, name, {})
      expect(api.propose).toHaveBeenLastCalledWith(part, {})
    }
  })
})
