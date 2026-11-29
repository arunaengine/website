// Checks the seeded starts of "Share checked reads" against the node's rules: who decides, what a
// decision and a resume do, and that a workflow whose runs go on is not deleted.
import { describe, expect, it } from 'vitest'
import { answer, clockedSimulation, groupId, post, tokenOf } from './testing'

interface Run { firing_id: string; state: string; revision: number; stages: Array<{ name: string; state: string; receipt: { workflow_run_id: string | null; rejected_by: string | null } }> }

function seeded() {
  const { sim } = clockedSimulation()
  const plant = groupId(sim, 'Plant genomics')
  const lena = tokenOf(sim, 'Lena Fischer')
  const jonas = tokenOf(sim, 'Jonas Weber')
  const on = (path: string, init: RequestInit & { token?: string } = {}) => answer<any>(sim, path, { node: 'n3', ...init })
  return { sim, plant, lena, jonas, on }
}

describe('the seeded starts of a workflow with an approval and a copy', () => {
  it('waits for a group admin, needs attention, was rejected and failed in its run', async () => {
    const { plant, lena, on } = seeded()
    const share = ((await on(`/compute/automations?group_id=${plant}`, { token: lena })).body.items as Array<{ automation_id: string; name: string; revision: number }>).find((item) => item.name === 'Share checked reads')!
    const runs = (await on(`/compute/automation-runs?automation_id=${share.automation_id}`, { token: lena })).body.items as Run[]
    expect(runs.map((run) => run.state)).toEqual(['waiting_for_approval', 'needs_attention', 'failed', 'failed'])
    expect(runs[0]!.stages[0]!.receipt.workflow_run_id).not.toBeNull()
    expect(runs[2]!.stages[1]!.receipt.rejected_by).not.toBeNull()
    expect(runs[2]!.revision).toBeLessThan(share.revision)
    expect((await on(`/compute/workflow-runs/${runs[0]!.stages[0]!.receipt.workflow_run_id}`, { token: lena })).status).toBe(200)

    // The failed task of the failed check run says why on stderr.
    const broke = runs[3]!.stages[0]!.receipt.workflow_run_id!
    expect(runs[3]!.stages.map((stage) => stage.state)).toEqual(['failed', 'skipped', 'skipped', 'skipped'])
    const tasks = (await on(`/compute/workflow-runs/${broke}/tasks?state=failed`, { token: lena })).body.items as Array<{ task_id: string }>
    const log = (await on(`/compute/workflow-runs/${broke}/tasks/${tasks[0]!.task_id}/logs?stream=stderr`, { token: lena })).body as { text: string }
    expect(log.text).toContain('ERROR FastQC stopped')
  })

  it('lets only a group admin decide, and resumes a rejected start by asking again', async () => {
    const { plant, lena, jonas, on } = seeded()
    const runs = (await on(`/compute/automation-runs?group_id=${plant}&state=waiting_for_approval`, { token: lena })).body.items as Run[]
    const waiting = runs.find((run) => run.stages.some((stage) => stage.name === 'review'))!
    expect((await on(`/compute/automation-runs/${waiting.firing_id}/stages/review/approve`, { token: lena, ...post({}) })).status).toBe(403)
    const approved = (await on(`/compute/automation-runs/${waiting.firing_id}/stages/review/approve`, { token: jonas, ...post({ note: 'Fine' }) })).body as Run
    expect(approved.stages.map((stage) => stage.state)).toEqual(['succeeded', 'succeeded', 'needs_attention', 'pending'])

    const failed = ((await on(`/compute/automation-runs?group_id=${plant}&state=failed`, { token: lena })).body.items as Run[]).find((run) => run.stages.some((stage) => stage.receipt.rejected_by))!
    const resumed = (await on(`/compute/automation-runs/${failed.firing_id}/resume`, { token: lena, method: 'POST' })).body as Run
    expect(resumed.state).toBe('waiting_for_approval')
  })

  it('refuses to delete the workflow while its starts go on', async () => {
    const { plant, lena, on } = seeded()
    const share = ((await on(`/compute/automations?group_id=${plant}`, { token: lena })).body.items as Array<{ automation_id: string; name: string }>).find((item) => item.name === 'Share checked reads')!
    const refused = await on(`/compute/automations/${share.automation_id}`, { token: lena, method: 'DELETE' })
    expect(refused).toMatchObject({ status: 409, body: { error: 'cannot delete automation while active firings exist' } })
  })
})
