// Checks simulated automation runs against the node's firing rules: kept events, cancel, resume,
// decisions and expiry.
import { describe, expect, it } from 'vitest'
import { answer, clockedSimulation, groupId, post, tokenOf, type Clocked } from './testing'
import { workflowArea } from './store'

// 30 Nov 2026 10:00 in Berlin is a Monday in office hours.
const MONDAY_MS = Date.UTC(2026, 10, 30, 9, 0, 0)
const HOUR_MS = 3_600_000

interface Stage { name: string; state: string; error: string | null; receipt: { rejected_by: string | null; expires_at: string | null } }
interface Run { firing_id: string; state: string; stages: Stage[] }
interface Automation { automation_id: string; name: string }

function world(): Clocked & { lena: string; jonas: string; plant: string; on: (path: string, init?: RequestInit & { token?: string }) => Promise<{ status: number; body: any }> } {
  const clocked = clockedSimulation()
  clocked.clock.ms = MONDAY_MS
  const { sim } = clocked
  const on = (path: string, init: RequestInit & { token?: string } = {}) => answer(sim, path, { node: 'n3', ...init })
  return { ...clocked, lena: tokenOf(sim, 'Lena Fischer'), jonas: tokenOf(sim, 'Jonas Weber'), plant: groupId(sim, 'Plant genomics'), on }
}

async function named(view: ReturnType<typeof world>, name: string): Promise<Automation> {
  return ((await view.on(`/compute/automations?group_id=${view.plant}`, { token: view.lena })).body.items as Automation[]).find((item) => item.name === name)!
}

describe('kept events', () => {
  it('answers a started event with its run again and passes over unknown ids', async () => {
    const view = world()
    const ingest = await named(view, 'Ingest new reads')
    await view.on(`/compute/automations/${ingest.automation_id}/resume`, { token: view.lena, ...post({}) })
    const kept = (await view.on(`/compute/automations/${ingest.automation_id}/events`, { token: view.lena })).body as Array<{ event_id: string }>
    const first = await view.on(`/compute/automations/${ingest.automation_id}/events/start`, { token: view.lena, ...post({ event_ids: [kept[0]!.event_id, '01K8W4B0000000000000000000'] }) })
    expect(first.status).toBe(202)
    expect(first.body).toHaveLength(1)

    const again = await view.on(`/compute/automations/${ingest.automation_id}/events/start`, { token: view.lena, ...post({ event_ids: [kept[0]!.event_id] }) })
    expect(again).toMatchObject({ status: 202, body: [{ firing_id: first.body[0].firing_id }] })
    expect((await view.on(`/compute/automations/${ingest.automation_id}/events/start`, { token: view.lena, ...post({ event_ids: ['01K8W4B0000000000000000000'] }) })).status).toBe(404)
  })

  it('keeps an event whose start the conditions skipped', async () => {
    const view = world()
    const ingest = await named(view, 'Ingest new reads')
    // Its condition needs at least 1 KiB; this file is smaller.
    for (const entry of workflowArea(view.sim.state).kept) entry.event.size_bytes = 512
    await view.on(`/compute/automations/${ingest.automation_id}/resume`, { token: view.lena, ...post({}) })
    const kept = (await view.on(`/compute/automations/${ingest.automation_id}/events`, { token: view.lena })).body as Array<{ event_id: string }>

    const first = await view.on(`/compute/automations/${ingest.automation_id}/events/start`, { token: view.lena, ...post({ event_ids: [kept[0]!.event_id] }) })
    expect(first.body).toMatchObject([{ state: 'skipped' }])
    expect((await view.on(`/compute/automations/${ingest.automation_id}/events`, { token: view.lena })).body).toHaveLength(kept.length)
    const again = await view.on(`/compute/automations/${ingest.automation_id}/events/start`, { token: view.lena, ...post({ event_ids: [kept[0]!.event_id] }) })
    expect(again.body[0].firing_id).not.toBe(first.body[0].firing_id)
  })
})

describe('runs', () => {
  it('fills the values of a start by hand into its run step', async () => {
    const view = world()
    const hello = await named(view, 'Say hello on demand')
    const stored = workflowArea(view.sim.state).automations.find((entry) => entry.id === hello.automation_id)!
    Object.assign(stored.spec.stages[0]!, { values_json: JSON.stringify({ message: '{{trigger.greeting}}', note: 'For {{trigger.count}} people', missing: '{{trigger.other}}' }) })
    const run = (await view.on(`/compute/automations/${hello.automation_id}/start`, { token: view.lena, ...post({ values: { greeting: 'Good morning', count: 3 } }) })).body as Run & { stages: Array<{ receipt: { workflow_run_id: string } }> }
    const started = workflowArea(view.sim.state).runs.find((entry) => entry.id === run.stages[0]!.receipt.workflow_run_id)
    expect(started?.values).toEqual({ message: 'Good morning', note: 'For 3 people', missing: '{{trigger.other}}' })
  })

  it('rejects a step with the node text, resumes the rejected run and asks again', async () => {
    const view = world()
    const review = await named(view, 'Count genes in office hours')
    await view.on(`/compute/automations/${review.automation_id}/approve`, { token: view.jonas, ...post({}) })
    const run = (await view.on(`/compute/automations/${review.automation_id}/start`, { token: view.jonas, ...post({}) })).body as Run
    view.clock.ms += HOUR_MS

    const rejected = (await view.on(`/compute/automation-runs/${run.firing_id}/stages/check/reject`, { token: view.jonas, ...post({}) })).body as Run
    expect(rejected.state).toBe('failed')
    expect(rejected.stages[1]).toMatchObject({ state: 'failed', error: 'rejected by approver' })
    const resumed = (await view.on(`/compute/automation-runs/${run.firing_id}/resume`, { token: view.lena, method: 'POST' })).body as Run
    expect(resumed.state).toBe('waiting_for_approval')
    expect(resumed.stages.map((stage) => stage.state)).toEqual(['succeeded', 'waiting_for_approval'])
    expect(resumed.stages[1]!.receipt.rejected_by).toBeNull()
    expect((await view.on(`/compute/automation-runs/${run.firing_id}/resume`, { token: view.lena, method: 'POST' })).body).toMatchObject({ error: 'only failed firings can be resumed' })
  })

  it('cancels a run without touching a step that needs attention', async () => {
    const view = world()
    const share = await named(view, 'Share results')
    await view.on(`/compute/automations/${share.automation_id}/approve`, { token: view.jonas, ...post({}) })
    const run = (await view.on(`/compute/automations/${share.automation_id}/start`, { token: view.jonas, ...post({}) })).body as Run
    view.clock.ms += HOUR_MS
    await view.on(`/compute/automation-runs/${run.firing_id}/stages/agree/approve`, { token: view.jonas, ...post({}) })
    expect(((await view.on(`/compute/automation-runs/${run.firing_id}`, { token: view.lena })).body as Run).state).toBe('needs_attention')

    const cancelled = (await view.on(`/compute/automation-runs/${run.firing_id}/cancel`, { token: view.lena, method: 'POST' })).body as Run
    expect(cancelled.state).toBe('cancelled')
    expect(cancelled.stages.find((stage) => stage.name === 'copy')!.state).toBe('needs_attention')
    expect((await view.on(`/compute/automation-runs/${run.firing_id}/stages/agree/approve`, { token: view.jonas, ...post({}) })).body).toEqual({ error: 'firing is already cancelled', code: 'Conflict' })
  })

  it('lets an approval expire and refuses a decision then', async () => {
    const view = world()
    const spec = { triggers: [{ kind: 'manual' }], stages: [{ name: 'ok', kind: 'approval', message: 'Go?', timeout_ms: 60_000 }] }
    const made = (await view.on('/compute/automations', { token: view.lena, ...post({ group_id: view.plant, name: 'Ask', spec }) })).body as Automation
    await view.on(`/compute/automations/${made.automation_id}/approve`, { token: view.jonas, ...post({}) })
    const run = (await view.on(`/compute/automations/${made.automation_id}/start`, { token: view.lena, ...post({}) })).body as Run
    expect(run.stages[0]!.state).toBe('waiting_for_approval')
    view.clock.ms += 120_000

    expect((await view.on(`/compute/automation-runs/${run.firing_id}/stages/ok/approve`, { token: view.jonas, ...post({}) })).status).toBe(409)
    const ended = (await view.on(`/compute/automation-runs/${run.firing_id}`, { token: view.lena })).body as Run
    expect(ended).toMatchObject({ state: 'failed', stages: [{ state: 'failed', error: 'approval stage expired' }] })
  })

  it('needs a group or an automation to list runs', async () => {
    const view = world()
    expect((await view.on('/compute/automation-runs', { token: view.lena })).body).toEqual({ error: 'provide group_id or automation_id', code: 'Bad request' })
  })
})
