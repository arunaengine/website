// Checks that the seed holds one request of each kind a group's Approvals tab lists, as the real
// node holds them: a first approval, a change to an approved workflow, a step and a plugin update.
import { describe, expect, it } from 'vitest'
import type { Automation, AutomationRun } from '../../src/lib/api/automations'
import type { InstallView } from '../../src/lib/api/plugins'
import { answer, clockedSimulation, groupId, post, tokenOf } from '../workflows/testing'

describe('what waits in Plant genomics', () => {
  it('holds one request of every kind', async () => {
    const { sim } = clockedSimulation()
    const plant = groupId(sim, 'Plant genomics')
    const jonas = tokenOf(sim, 'Jonas Weber')
    const automations = (await answer<{ items: Automation[] }>(sim, `/compute/automations?group_id=${plant}`, { token: jonas, node: 'n3' })).body.items
    const first = automations.find((item) => item.name === 'Count genes in office hours')!
    expect(first).toMatchObject({ lifecycle: 'waiting_for_approval', approved_by: null })
    expect(first.pending).not.toBeNull()
    const change = automations.find((item) => item.name === 'Archive quality reports')!
    expect(change).toMatchObject({ lifecycle: 'active' })
    expect(change.approved_by).not.toBeNull()
    expect(change.pending!.spec.stages.map((stage) => stage.name)).toEqual(['archive', 'tell'])
    const runs = (await answer<{ items: AutomationRun[] }>(sim, `/compute/automation-runs?group_id=${plant}&state=waiting_for_approval`, { token: jonas, node: 'n3' })).body.items
    expect(runs.length).toBeGreaterThan(0)
    expect(runs.every((run) => run.stages.some((stage) => stage.state === 'waiting_for_approval'))).toBe(true)
    const installs = (await answer<{ installs: InstallView[] }>(sim, `/plugin-installs?group=${plant}`, { token: jonas })).body.installs
    expect(installs.filter((install) => install.status === 'blocked' && !install.blocked_reason).map((install) => install.plugin)).toEqual(['fastq-qc'])
  })

  it('keeps the approved spec when its change is rejected', async () => {
    const { sim } = clockedSimulation()
    const plant = groupId(sim, 'Plant genomics')
    const jonas = tokenOf(sim, 'Jonas Weber')
    const listed = (await answer<{ items: Automation[] }>(sim, `/compute/automations?group_id=${plant}`, { token: jonas, node: 'n3' })).body.items
    const change = listed.find((item) => item.name === 'Archive quality reports')!
    const lena = await answer(sim, `/compute/automations/${change.automation_id}/reject`, { token: tokenOf(sim, 'Lena Fischer'), node: 'n3', ...post({ expected_revision: change.revision }) })
    expect(lena.status).toBe(403)
    const rejected = await answer<Automation>(sim, `/compute/automations/${change.automation_id}/reject`, { token: jonas, node: 'n3', ...post({ expected_revision: change.revision }) })
    expect(rejected.status).toBe(200)
    expect(rejected.body).toMatchObject({ lifecycle: 'active', pending: null, spec: change.spec })
    const again = await answer(sim, `/compute/automations/${change.automation_id}/approve`, { token: jonas, node: 'n3', ...post({ expected_revision: change.revision }) })
    expect(again.status).toBe(409)
  })
})
