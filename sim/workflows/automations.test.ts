// Checks simulated automations through `handle`: lifecycle, approval, start refusals, kept events and save.
import { describe, expect, it } from 'vitest'
import type { Simulation } from '../node'
import { answer as answerOn, call, clockedSimulation, groupId, post, tokenOf, type Clocked } from './testing'

// The seeded automations live on n3, and only their host node answers them.
const answer = <T = Record<string, unknown>>(sim: Simulation, path: string, init: Parameters<typeof answerOn>[2] = {}) => answerOn<T>(sim, path, { node: 'n3', ...init })

// 28 Nov 2026 is a Saturday; 30 Nov 2026 10:00 in Berlin is a Monday in office hours.
const MONDAY_MS = Date.UTC(2026, 10, 30, 9, 0, 0)

interface Automation { automation_id: string; name: string; lifecycle: string; revision: number; workflow_id: string | null; account: string | null; pending: unknown; spec: { triggers: unknown[]; stages: Array<{ kind: string; workflow_id?: string; version?: number }>; scope: { limits: { per_hour: number | null; effective: Record<string, number> } } } }

async function automations(clocked: Clocked, name = 'Lena Fischer') {
  const { sim } = clocked
  const token = tokenOf(sim, name)
  const group = groupId(sim, 'Plant genomics')
  const items = (await answer<{ items: Automation[] }>(sim, `/compute/automations?group_id=${group}`, { token })).body.items
  return { sim, token, group, items, named: (text: string) => items.find((item) => item.name === text)! }
}

describe('seeded automations', () => {
  it('lists every lifecycle', async () => {
    const { items, named } = await automations(clockedSimulation())
    expect(new Set(items.map((item) => item.lifecycle))).toEqual(new Set(['active', 'paused', 'waiting_for_approval', 'draft']))
    expect(named('Say hello on demand').spec.scope.limits).toMatchObject({ per_hour: 2, effective: { per_hour: 2, max_active_firings: 1, per_day: 200 } })
    expect(named('Nightly quality check').workflow_id).not.toBeNull()
  })

  it('keeps other groups out', async () => {
    const clocked = clockedSimulation()
    const { named } = await automations(clocked)
    const tom = tokenOf(clocked.sim, 'Tom Becker')
    expect((await answer(clocked.sim, `/compute/automations?group_id=${groupId(clocked.sim, 'Plant genomics')}`, { token: tom })).status).toBe(404)
    expect((await answer(clocked.sim, `/compute/automations/${named('Nightly quality check').automation_id}`, { token: tom })).status).toBe(404)
  })
})

describe('manual start', () => {
  it('skips when conditions fail', async () => {
    const clocked = clockedSimulation()
    const { sim, token, named } = await automations(clocked)
    const nightly = named('Nightly quality check')
    const refused = await answer<{ code: string; message: string; firing: { state: string; conditions_checked: Array<{ held: boolean }> } }>(sim, `/compute/automations/${nightly.automation_id}/start`, { token, ...post({}) })
    expect(refused).toMatchObject({ status: 409, body: { code: 'conditions_not_met', firing: { state: 'skipped' } } })
    expect(refused.body.message).toBe('It was Saturday in Europe/Berlin, and it runs only Monday to Friday.')
    clocked.clock.ms = MONDAY_MS
    const monday = tokenOf(sim, 'Lena Fischer')
    expect((await answer(sim, `/compute/automations/${nightly.automation_id}/start`, { token: monday, ...post({}) })).status).toBe(202)
    const runs = await answer<{ items: Array<{ state: string }> }>(sim, `/compute/automation-runs?automation_id=${nightly.automation_id}`, { token: monday })
    expect(runs.body.items.map((item) => item.state)).toContain('skipped')
  })

  it('refuses by state and trigger', async () => {
    const clocked = clockedSimulation()
    const { sim, token, named } = await automations(clocked)
    const ingest = named('Ingest new reads')
    const paused = await answer<{ error: string }>(sim, `/compute/automations/${ingest.automation_id}/start`, { token, ...post({}) })
    expect(paused).toMatchObject({ status: 409, body: { error: 'automation must be active to start' } })
    expect((await answer(sim, `/compute/automations/${ingest.automation_id}/resume`, { token, ...post({}) })).body).toMatchObject({ lifecycle: 'active' })
    expect((await answer(sim, `/compute/automations/${ingest.automation_id}/start`, { token, ...post({}) })).status).toBe(400)
  })

  it('limits starts', async () => {
    const clocked = clockedSimulation()
    const { sim, token, named } = await automations(clocked)
    const hello = named('Say hello on demand')
    const start = () => call(sim, `/compute/automations/${hello.automation_id}/start`, { token, node: 'n3', ...post({}) })
    expect((await start()).status).toBe(202)
    const busy = await start()
    expect(busy.status).toBe(429)
    expect(busy.headers.get('Retry-After')).toBe('30')
    clocked.clock.ms += 60_000
    expect((await start()).status).toBe(202)
    clocked.clock.ms += 60_000
    const rate = await start()
    expect(rate.status).toBe(429)
    expect(Number(rate.headers.get('Retry-After'))).toBe(3600 - 120)
  })
})

describe('kept events', () => {
  it('starts chosen events', async () => {
    const clocked = clockedSimulation()
    const { sim, token, named } = await automations(clocked)
    const ingest = named('Ingest new reads')
    const kept = (await answer<Array<{ event_id: string; reason: string }>>(sim, `/compute/automations/${ingest.automation_id}/events`, { token })).body
    expect(kept).toHaveLength(2)
    expect(kept[0]!.reason).toBe('automation paused')
    expect((await answer(sim, `/compute/automations/${ingest.automation_id}/events/start`, { token, ...post({ event_ids: [kept[0]!.event_id] }) })).status).toBe(409)
    await answer(sim, `/compute/automations/${ingest.automation_id}/resume`, { token, ...post({}) })
    const started = await answer<Array<{ trigger_kind: string; state: string }>>(sim, `/compute/automations/${ingest.automation_id}/events/start`, { token, ...post({ event_ids: [kept[0]!.event_id] }) })
    expect(started).toMatchObject({ status: 202, body: [{ trigger_kind: 'data_uploaded', state: 'running' }] })
    expect((await answer<unknown[]>(sim, `/compute/automations/${ingest.automation_id}/events`, { token })).body).toHaveLength(1)
  })
})

describe('approval', () => {
  it('needs a group admin', async () => {
    const clocked = clockedSimulation()
    const { sim, token, named } = await automations(clocked)
    const review = named('Count genes in office hours')
    expect((await answer(sim, `/compute/automations/${review.automation_id}/approve`, { token, ...post({}) })).status).toBe(403)
    const jonas = tokenOf(sim, 'Jonas Weber')
    expect((await answer(sim, `/compute/automations/${review.automation_id}/approve`, { token: jonas, ...post({ expected_revision: review.revision + 5 }) })).status).toBe(409)
    const approved = (await answer<Automation>(sim, `/compute/automations/${review.automation_id}/approve`, { token: jonas, ...post({ expected_revision: review.revision }) })).body
    expect(approved).toMatchObject({ lifecycle: 'active', pending: null, revision: review.revision + 1 })
    expect(approved.account).not.toBeNull()
    const wider = { ...approved.spec, triggers: [...approved.spec.triggers, { kind: 'schedule', every: 'day', at: '07:00', zone: 'Europe/Berlin' }] }
    const edited = (await answer<Automation>(sim, `/compute/automations/${review.automation_id}`, { token, method: 'PATCH', body: JSON.stringify({ expected_revision: approved.revision, spec: wider }) })).body
    expect(edited).toMatchObject({ lifecycle: 'active', spec: { triggers: approved.spec.triggers } })
    expect(edited.pending).not.toBeNull()
    const diff = (await answer<{ pending: boolean; triggers_added: unknown[] }>(sim, `/compute/automations/${review.automation_id}/diff`, { token })).body
    expect(diff).toMatchObject({ pending: true, triggers_added: [{ kind: 'schedule' }] })
    expect((await answer<Automation>(sim, `/compute/automations/${review.automation_id}/reject`, { token: jonas, ...post({}) })).body.pending).toBeNull()
  })

  it('waits at an approval stage', async () => {
    const clocked = clockedSimulation()
    clocked.clock.ms = MONDAY_MS
    const { sim, named } = await automations(clocked)
    const jonas = tokenOf(sim, 'Jonas Weber')
    const review = named('Count genes in office hours')
    await answer(sim, `/compute/automations/${review.automation_id}/approve`, { token: jonas, ...post({}) })
    const firing = (await answer<{ firing_id: string; stages: Array<{ state: string }> }>(sim, `/compute/automations/${review.automation_id}/start`, { token: jonas, ...post({}) })).body
    expect(firing.stages.map((stage) => stage.state)).toEqual(['running', 'pending'])
    clocked.clock.ms += 3_600_000
    const waiting = (await answer<{ state: string }>(sim, `/compute/automation-runs/${firing.firing_id}`, { token: jonas })).body
    expect(waiting.state).toBe('waiting_for_approval')
    const done = (await answer<{ state: string }>(sim, `/compute/automation-runs/${firing.firing_id}/stages/check/approve`, { token: jonas, ...post({ note: 'Fine' }) })).body
    expect(done.state).toBe('succeeded')
  })

  it('checks the spec', async () => {
    const { sim, token, group } = await automations(clockedSimulation())
    const spec = { triggers: [{ kind: 'schedule', every: 'day', at: '06:00' }], stages: [{ name: 'tell', kind: 'notify', audience: 'group_admins', message: 'Hi' }], scope: { audiences: ['group_admins'] } }
    const refused = await answer<{ error: string }>(sim, '/compute/automations', { token, ...post({ group_id: group, name: 'No zone', spec }) })
    expect(refused).toMatchObject({ status: 400 })
    expect(refused.body.error).toContain('IANA time zone')
    const fixed = { ...spec, triggers: [{ kind: 'schedule', every: 'day', at: '06:00', zone: 'Europe/Berlin' }] }
    expect((await answer(sim, '/compute/automations', { token, ...post({ group_id: group, name: 'With zone', spec: fixed }) })).status).toBe(201)
  })
})

describe('one save', () => {
  const UWE = 'uwe_version: "1"\nname: hello\nsteps:\n  plot:\n    tool: plot-counts\n    version: 0.1.0\n'
  const NIL = '00000000000000000000000000'
  const spec = (bucket: string, name = 'run') => ({
    triggers: [{ kind: 'manual' }],
    stages: [{ name, kind: 'run', workflow_id: NIL, version: 0, output_bucket: bucket, output_prefix: 'saved/' }],
    scope: { workflows: [{ workflow_id: NIL, version: 0 }] },
  })

  it('writes both or neither', async () => {
    const clocked = clockedSimulation()
    const { sim, token, group } = await automations(clocked)
    const bucket = sim.state.world.buckets.find((entry) => entry.groupId === group && entry.nodeSlug === 'n3')!.name
    const count = async () => [
      (await answer<{ total: number }>(sim, `/compute/workflows?group_id=${group}`, { token })).body.total,
      (await answer<{ items: unknown[] }>(sim, `/compute/automations?group_id=${group}`, { token })).body.items.length,
    ]
    const before = await count()
    const badSpec = await answer(sim, '/compute/automations/save', { token, ...post({ group_id: group, workflow: { name: 'Plot', source: { uwe_yaml: UWE } }, automation: { name: 'Plot daily', spec: spec(bucket, 'Bad Name') } }) })
    expect(badSpec.status).toBe(400)
    const badSource = await answer(sim, '/compute/automations/save', { token, ...post({ group_id: group, workflow: { name: 'Plot', source: { git: { url: 'https://example.org/x.git' } } }, automation: { name: 'Plot daily', spec: spec(bucket) } }) })
    expect(badSource.status).toBe(400)
    expect(await count()).toEqual(before)
    const saved = await answer<{ workflow: { workflow_id: string; automation_id: string }; version: { version: string }; automation: Automation }>(sim, '/compute/automations/save', { token, ...post({ group_id: group, workflow: { name: 'Plot', source: { uwe_yaml: UWE } }, automation: { name: 'Plot daily', spec: spec(bucket) } }) })
    expect(saved.status).toBe(200)
    expect(saved.body.workflow.automation_id).toBe(saved.body.automation.automation_id)
    expect(saved.body.automation).toMatchObject({ lifecycle: 'draft', workflow_id: saved.body.workflow.workflow_id })
    expect(saved.body.automation.spec.stages[0]).toMatchObject({ workflow_id: saved.body.workflow.workflow_id, version: 1 })
    expect(await count()).toEqual([before[0]! + 1, before[1]! + 1])
    const stale = await answer(sim, '/compute/automations/save', { token, ...post({ group_id: group, workflow: { workflow_id: saved.body.workflow.workflow_id, source: { uwe_yaml: UWE } }, automation: { automation_id: saved.body.automation.automation_id, expected_revision: 9, spec: spec(bucket) } }) })
    expect(stale.status).toBe(409)
    expect((await answer<{ version_count: number }>(sim, `/compute/workflows/${saved.body.workflow.workflow_id}`, { token })).body.version_count).toBe(1)
  })
})
