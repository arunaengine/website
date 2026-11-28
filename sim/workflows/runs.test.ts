// Checks simulated workflow runs through `handle`: seeded states, the clock, events, control and rights.
import { describe, expect, it } from 'vitest'
import type { WorkflowRun, WorkflowRunSnapshot, WorkflowSummary } from '../../src/lib/api/workflows'
import { answer, call, clockedSimulation, groupId, post, tokenOf, type Clocked } from './testing'

async function prepare(clocked: Clocked) {
  const { sim } = clocked
  const token = tokenOf(sim, 'Lena Fischer')
  const group = groupId(sim, 'Plant genomics')
  const workflows = (await answer<{ items: WorkflowSummary[] }>(sim, `/compute/workflows?group_id=${group}`, { token })).body.items
  const quality = workflows.find((item) => item.name === 'Read quality')!
  const results = sim.state.world.buckets.find((bucket) => bucket.groupId === group && bucket.nodeSlug === 'n3')!
  const request = { group_id: group, workflow_id: quality.workflow_id, version: '3', values: { reads: ['a', 'b'] }, output: { bucket: results.name, prefix: 'new/' } }
  return { sim, token, group, request, results }
}

async function runs(clocked: Clocked, node: string, name = 'Lena Fischer') {
  return (await answer<{ items: WorkflowRun[] }>(clocked.sim, '/compute/workflow-runs', { token: tokenOf(clocked.sim, name), node })).body.items
}

describe('seeded runs', () => {
  it('repeats per seed', async () => {
    const first = await runs(clockedSimulation(7), 'n3')
    expect(await runs(clockedSimulation(7), 'n3')).toEqual(first)
    expect(new Set(first.map((run) => run.state))).toEqual(new Set(['succeeded', 'running', 'failed', 'cancelled']))
    expect(first.some((run) => run.protected)).toBe(true)
  })

  it('shows copies and unplaced files', async () => {
    const clocked = clockedSimulation()
    const copy = (await runs(clocked, 'n2')).find((run) => run.workflow_name === 'Say hello')!
    expect(copy).toMatchObject({ state: 'running', notice: 'coordinator node unreachable' })
    expect((await runs(clocked, 'n3')).find((run) => run.run_id === copy.run_id)!.notice).toBeUndefined()
    expect(await runs(clocked, 'n1')).toEqual([])
    const unplaced = (await runs(clocked, 'n3')).find((run) => run.workflow_name === 'RNA-seq counts' && run.state === 'succeeded')!
    const snapshot = (await answer<WorkflowRunSnapshot>(clocked.sim, `/compute/workflow-runs/${unplaced.run_id}`, { token: tokenOf(clocked.sim, 'Lena Fischer'), node: 'n3' })).body
    expect(snapshot.outputs!.length).toBeGreaterThan(0)
    expect(snapshot.outputs!.every((file) => file.bucket === null && file.key === null)).toBe(true)
  })

  it('keeps other groups out', async () => {
    const clocked = clockedSimulation()
    const own = await runs(clocked, 'n3')
    const plant = own.find((run) => run.group_id === groupId(clocked.sim, 'Plant genomics'))!
    expect((await answer(clocked.sim, `/compute/workflow-runs/${plant.run_id}`, { token: tokenOf(clocked.sim, 'Tom Becker'), node: 'n3' })).status).toBe(404)
    const { request } = await prepare(clocked)
    expect((await answer(clocked.sim, '/compute/workflow-runs', { token: tokenOf(clocked.sim, 'Tom Becker'), node: 'n3', ...post(request) })).status).toBe(404)
  })
})

describe('run on the clock', () => {
  it('moves through its states', async () => {
    const clocked = clockedSimulation()
    const { sim, token, request } = await prepare(clocked)
    const plan = (await answer<{ tasks: Array<{ step: string; mode: string }>; complete: boolean }>(sim, '/compute/workflow-runs/plan', { token, node: 'n3', ...post(request) })).body
    expect(plan.tasks.map((task) => task.step)).toEqual(['trim', 'check', 'report'])
    expect(plan).toMatchObject({ complete: false, tasks: [{ mode: 'compute_to_data' }, { mode: 'placed_at_runtime' }, { mode: 'placed_at_runtime' }] })
    const started = await answer<WorkflowRun>(sim, '/compute/workflow-runs', { token, node: 'n3', ...post(request) })
    expect(started).toMatchObject({ status: 202, body: { state: 'queued', writable: true } })
    const read = async () => (await answer<WorkflowRunSnapshot>(sim, `/compute/workflow-runs/${started.body.run_id}`, { token, node: 'n3' })).body
    const seen: string[] = []
    for (let step = 0; step < 60; step++) {
      const snapshot = await read()
      const running = snapshot.steps!.find((entry) => entry.state === 'running')?.step
      const label = `${snapshot.state}${running ? `:${running}` : ''}`
      if (seen[seen.length - 1] !== label) seen.push(label)
      clocked.clock.ms += 1000
    }
    expect(seen).toEqual(['queued', 'planning', 'running:trim', 'running:check', 'running:report', 'succeeded'])
    const done = await read()
    expect(done.outputs!.map((file) => file.key)).toEqual(['new/trimmed.fastq', 'new/report.html'])
    const origin = (await answer<{ key: string; version_id: string }>(sim, `/compute/workflow-runs/${done.run_id}/origin`, { token, node: 'n3' })).body
    const file = await answer<{ origin: { kind: string; run_id: string } }>(sim, `/data/buckets/${request.output.bucket}/objects/origin?key=${origin.key}&version_id=${origin.version_id}`, { token, node: 'n3' })
    expect(file.body.origin).toMatchObject({ kind: 'job', run_id: done.run_id })
  })

  it('streams its events', async () => {
    const clocked = clockedSimulation()
    const { sim, token, request } = await prepare(clocked)
    const run = (await answer<WorkflowRun>(sim, '/compute/workflow-runs', { token, node: 'n3', ...post(request) })).body
    clocked.clock.ms += 60_000
    const response = await call(sim, `/compute/workflow-runs/${run.run_id}/events`, { token, node: 'n3' })
    expect(response.headers.get('Content-Type')).toContain('text/event-stream')
    const text = await response.text()
    const frames = text.trim().split('\n\n').map((frame) => Object.fromEntries(frame.split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)])))
    expect(frames[0]).toMatchObject({ id: '1', event: 'run' })
    expect(frames.map((frame) => Number(frame.id))).toEqual(frames.map((_, index) => index + 1))
    expect(frames[frames.length - 1]).toMatchObject({ event: 'state' })
    expect(JSON.parse(frames[frames.length - 1]!.data!)).toMatchObject({ state: 'succeeded' })
    const after = await (await call(sim, `/compute/workflow-runs/${run.run_id}/events?after=${frames.length - 2}`, { token, node: 'n3' })).text()
    expect(after.trim().split('\n\n')).toHaveLength(2)
  })

  it('writes task logs as it runs', async () => {
    const clocked = clockedSimulation()
    const { sim, token, request } = await prepare(clocked)
    const run = (await answer<WorkflowRun>(sim, '/compute/workflow-runs', { token, node: 'n3', ...post(request) })).body
    clocked.clock.ms += 6000
    const part = (await answer<{ text: string; complete: boolean }>(sim, `/compute/workflow-runs/${run.run_id}/tasks/1/logs`, { token, node: 'n3' })).body
    expect(part.complete).toBe(false)
    clocked.clock.ms += 60_000
    const whole = (await answer<{ text: string; complete: boolean }>(sim, `/compute/workflow-runs/${run.run_id}/tasks/1/logs`, { token, node: 'n3' })).body
    expect(whole.complete).toBe(true)
    expect(whole.text.startsWith(part.text)).toBe(true)
    expect((await answer(sim, `/compute/workflow-runs/${run.run_id}/tasks/1/logs?stream=other`, { token, node: 'n3' })).status).toBe(400)
  })
})

describe('run control', () => {
  it('cancels and deletes', async () => {
    const clocked = clockedSimulation()
    const { sim, token, request } = await prepare(clocked)
    const run = (await answer<WorkflowRun>(sim, '/compute/workflow-runs', { token, node: 'n3', ...post(request) })).body
    clocked.clock.ms += 6000
    expect((await answer(sim, `/compute/workflow-runs/${run.run_id}`, { token, node: 'n3', method: 'DELETE' })).status).toBe(409)
    expect((await answer<WorkflowRun>(sim, `/compute/workflow-runs/${run.run_id}/cancel`, { token, node: 'n3', method: 'POST' })).body.state).toBe('cancelling')
    expect((await answer(sim, `/compute/workflow-runs/${run.run_id}/cancel`, { token, node: 'n3', method: 'POST' })).status).toBe(409)
    clocked.clock.ms += 5000
    const ended = (await answer<WorkflowRunSnapshot>(sim, `/compute/workflow-runs/${run.run_id}`, { token, node: 'n3' })).body
    expect(ended.state).toBe('cancelled')
    expect(ended.steps!.map((step) => step.state)).toEqual(['cancelled', 'cancelled', 'cancelled'])
    expect((await answer(sim, `/compute/workflow-runs/${run.run_id}`, { token, node: 'n3', method: 'DELETE' })).status).toBe(204)
    expect((await answer(sim, `/compute/workflow-runs/${run.run_id}`, { token, node: 'n3' })).status).toBe(404)
  })

  it('resumes and repeats', async () => {
    const clocked = clockedSimulation()
    const { sim, token } = await prepare(clocked)
    const failed = (await runs(clocked, 'n3')).find((run) => run.state === 'failed' && run.group_id === groupId(sim, 'Plant genomics'))!
    const resumed = (await answer<WorkflowRun>(sim, `/compute/workflow-runs/${failed.run_id}/resume`, { token, node: 'n3', method: 'POST' })).body
    expect(resumed).toMatchObject({ lineage: failed.lineage, state: 'queued' })
    clocked.clock.ms += 5000
    const steps = (await answer<WorkflowRunSnapshot>(sim, `/compute/workflow-runs/${resumed.run_id}`, { token, node: 'n3' })).body.steps!
    expect(steps[0]!.counts.cached).toBe(1)
    const why = (await answer<{ verdict: string; source: string }>(sim, `/compute/workflow-runs/${resumed.run_id}/tasks/1/why`, { token, node: 'n3' })).body
    expect(why).toMatchObject({ verdict: 'cached', source: 'uwe' })
    expect((await answer(sim, `/compute/workflow-runs/${resumed.run_id}/repeat`, { token, node: 'n3', method: 'POST' })).status).toBe(409)
    const repeated = await answer<WorkflowRun>(sim, `/compute/workflow-runs/${failed.run_id}/repeat`, { token, node: 'n3', method: 'POST' })
    expect(repeated).toMatchObject({ status: 202, body: { lineage: failed.lineage } })
  })

  it('starts once per key', async () => {
    const clocked = clockedSimulation()
    const { sim, token, request } = await prepare(clocked)
    const headers = { 'Idempotency-Key': 'launch-1' }
    const first = (await answer<WorkflowRun>(sim, '/compute/workflow-runs', { token, node: 'n3', headers, ...post(request) })).body
    const again = (await answer<WorkflowRun>(sim, '/compute/workflow-runs', { token, node: 'n3', headers, ...post(request) })).body
    expect(again.run_id).toBe(first.run_id)
    expect((await answer(sim, '/compute/workflow-runs', { token, node: 'n3', headers, ...post({ ...request, values: {} }) })).status).toBe(409)
    expect((await answer(sim, '/compute/workflow-runs', { token, node: 'n3', ...post({ ...request, output: undefined }) })).status).toBe(400)
  })
})
