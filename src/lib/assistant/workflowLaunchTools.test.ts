import { describe, expect, it, vi } from 'vitest'
import { workflowLaunchTools, type LaunchSummary, type WorkflowLaunchBridge } from '@/lib/assistant/workflowLaunchTools'
import { DENIAL_MESSAGE, type ApprovalGate, type ApprovalRequest } from '@/lib/assistant/types'
import { runTool } from '@/test/aiTool'

const SUMMARY: LaunchSummary = { state: 'ready', workflow: { workflow_id: 'wf-1', name: 'Align', version: '2', versions: ['2'], group: 'Lab one' }, fields: [], output: { bucket: '', folder: 'results/', node: null }, secrets: [], issues: [] }

function bridge(answer: string | null = null) {
  const apply = vi.fn(() => answer)
  const value: WorkflowLaunchBridge = { summary: () => SUMMARY, prepare: vi.fn(async () => ({ lines: ['threads: 8'], apply })) }
  return { value, apply }
}

function gate(approve: boolean, enabled: boolean) {
  const asked: Array<{ request: ApprovalRequest; always: boolean }> = []
  const value: ApprovalGate = { enabled: () => enabled, guards: () => true, ask: async (request, always) => (asked.push({ request, always }), approve) }
  return { value, asked }
}

describe('workflow launch tools', () => {
  it('offers reading and filling only, nothing that starts a run', () => {
    expect(Object.keys(workflowLaunchTools(bridge().value, gate(true, true).value)).sort()).toEqual(['read_workflow_launch', 'set_workflow_launch_values'])
  })

  it('asks with the lines of the change while approvals are on, and applies after the go', async () => {
    const { value, apply } = bridge()
    const approvals = gate(true, true)
    expect(await runTool(workflowLaunchTools(value, approvals.value).set_workflow_launch_values, { values: { '/threads': 8 } })).toEqual({ applied: ['threads: 8'], form: SUMMARY })
    expect(approvals.asked[0]).toMatchObject({ always: false, request: { title: 'Launch form', changes: ['threads: 8'] } })
    expect(apply).toHaveBeenCalledOnce()
  })

  it('fills without asking while approvals are off, and nothing after a denial or a changed form', async () => {
    const quiet = bridge()
    const off = gate(false, false)
    await runTool(workflowLaunchTools(quiet.value, off.value).set_workflow_launch_values, { values: { '/threads': 8 } })
    expect(off.asked).toEqual([])
    expect(quiet.apply).toHaveBeenCalledOnce()
    const declined = bridge()
    expect(await runTool(workflowLaunchTools(declined.value, gate(false, true).value).set_workflow_launch_values, {})).toEqual({ error: DENIAL_MESSAGE })
    expect(declined.apply).not.toHaveBeenCalled()
    const moved = bridge('The workflow changed.')
    expect(await runTool(workflowLaunchTools(moved.value, gate(true, true).value).set_workflow_launch_values, {})).toEqual({ error: 'The request was refused: "The workflow changed."' })
  })
})
