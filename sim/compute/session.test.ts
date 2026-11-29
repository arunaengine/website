// Checks simulated notebook sessions through `handle`, and the kernel's prepared answers.
import { describe, expect, it } from 'vitest'
import { createSimulation, type Simulation } from '../node'
import { cellAnswer } from './kernel'

const ORIGIN = 'http://127.0.0.1:5173'
const START = Date.UTC(2026, 10, 28, 12, 0, 0)
const N1 = `${ORIGIN}/api/v1`
const N3 = `${ORIGIN}/__sim/nodes/n3/api/v1`

function simulation() {
  const clock = { now: START }
  const sim = createSimulation({ seed: 7, now: () => clock.now, wait: async () => undefined })
  const lena = sim.state.issueToken(sim.state.world.people.find((person) => person.name === 'Lena Fischer')!)
  return { sim, clock, lena }
}

function call(sim: Simulation, url: string, token: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token}`)
  if (init.body) headers.set('Content-Type', 'application/json')
  return sim.handle(new Request(url, { ...init, headers }))
}

async function startSession(sim: Simulation, lena: string): Promise<string> {
  const group = sim.state.world.groups.find((entry) => entry.name === 'Plant genomics')!
  const bucket = sim.state.world.buckets.find((entry) => entry.groupId === group.id && entry.nodeSlug === 'n1')!
  const body = { group_id: group.id, image: '', command: [], env: {}, tags: { 'aruna-engine.org/session': 'notebook' }, workdir: null, inputs: [], outputs: [], collision_policy: 'reject', workspace: { mode: 'existing', bucket: bucket.name }, runtime: 'python-notebook', idempotency_key: 'notebook-1' }
  const created = await call(sim, `${N1}/compute/jobs`, lena, { method: 'POST', body: JSON.stringify(body) })
  expect(created.status).toBe(201)
  const again = await call(sim, `${N1}/compute/jobs`, lena, { method: 'POST', body: JSON.stringify(body) })
  expect(await again.json()).toMatchObject({ created: false })
  return (await created.json()).job_id
}

async function readFrames(stream: Response, until: (text: string) => boolean): Promise<string> {
  const reader = stream.body!.getReader()
  let text = ''
  for (let turn = 0; turn < 40 && !until(text); turn++) {
    const { value, done } = await reader.read()
    if (done) break
    text += new TextDecoder().decode(value)
  }
  await reader.cancel()
  return text
}

describe('notebook session', () => {
  it('runs cells on executor', async () => {
    const { sim, clock, lena } = simulation()
    const id = await startSession(sim, lena)
    clock.now += 2_000
    const job = await (await call(sim, `${N1}/compute/jobs/${id}`, lena)).json()
    const executor = job.family.execution_list[0].executor_node_id
    expect(executor).toBe(sim.state.node('n3').id)
    const elsewhere = await call(sim, `${N1}/compute/jobs/${id}/session`, lena)
    expect(elsewhere.status).toBe(409)
    expect(await elsewhere.json()).toMatchObject({ code: 'session_not_here', executor_node_id: executor })
    expect((await (await call(sim, `${N3}/compute/jobs/${id}/session`, lena)).json()).state).toBe('starting')
    const early = await call(sim, `${N3}/compute/jobs/${id}/session/cells`, lena, { method: 'POST', body: JSON.stringify({ cell_id: 'a', code: '1 + 1' }) })
    expect((await early.json()).code).toBe('session_starting')
    clock.now += 3_000
    const queued = await call(sim, `${N3}/compute/jobs/${id}/session/cells`, lena, { method: 'POST', body: JSON.stringify({ cell_id: 'a', code: 'print("hello")\n6 * 7' }) })
    expect(queued.status).toBe(202)
    const busy = await call(sim, `${N3}/compute/jobs/${id}/session/cells`, lena, { method: 'POST', body: JSON.stringify({ cell_id: 'a', code: '1' }) })
    expect((await busy.json()).code).toBe('cell_busy')
    clock.now += 5_000
    const state = await (await call(sim, `${N3}/compute/jobs/${id}/session`, lena)).json()
    expect(state).toMatchObject({ state: 'ready', runtime: 'python-notebook', cells: [{ cell_id: 'a', state: 'done', execution_count: 1 }] })
    const text = await readFrames(await call(sim, `${N3}/compute/jobs/${id}/session/events`, lena), (seen) => seen.includes('event: session\nid') || seen.split('event: ').length > 9)
    expect(text.startsWith('event: session\n')).toBe(true)
    expect(text).toContain('"text":"hello\\n"')
    expect(text).toContain('"text/plain":"42"')
    const resumed = await readFrames(await call(sim, `${N3}/compute/jobs/${id}/session/events?after=100`, lena), (seen) => seen.includes('keep-alive'))
    expect(resumed).not.toContain('event: output')
  })

  it('interrupts and ends', async () => {
    const { sim, clock, lena } = simulation()
    const id = await startSession(sim, lena)
    clock.now += 6_000
    const run = (cell_id: string, code: string) => call(sim, `${N3}/compute/jobs/${id}/session/cells`, lena, { method: 'POST', body: JSON.stringify({ cell_id, code }) })
    await run('slow', 'import time\ntime.sleep(30)')
    await run('next', 'print("after")')
    clock.now += 2_000
    expect((await call(sim, `${N3}/compute/jobs/${id}/session/interrupt`, lena, { method: 'POST' })).status).toBe(202)
    clock.now += 1_000
    const state = await (await call(sim, `${N3}/compute/jobs/${id}/session`, lena)).json()
    expect(state.cells.map((cell: { state: string }) => cell.state)).toEqual(['interrupted', 'interrupted'])
    const ended = await call(sim, `${N3}/compute/jobs/${id}/session/end`, lena, { method: 'POST' })
    expect(ended.status).toBe(202)
    clock.now += 1_000
    const after = await (await call(sim, `${N3}/compute/jobs/${id}/session`, lena)).json()
    expect(after).toMatchObject({ state: 'ended', ended: { reason: 'ended' } })
    expect((await (await call(sim, `${N1}/compute/jobs/${id}`, lena)).json()).state).toBe('succeeded')
    const text = await readFrames(await call(sim, `${N3}/compute/jobs/${id}/session/events`, lena), (seen) => seen.includes('event: ended'))
    expect(text).toContain('data: {"reason":"ended"}')
    const tom = sim.state.issueToken(sim.state.world.people.find((person) => person.name === 'Tom Becker')!)
    expect((await call(sim, `${N3}/compute/jobs/${id}/session`, tom)).status).toBe(404)
  })

  it('ends when idle', async () => {
    const { sim, clock, lena } = simulation()
    const id = await startSession(sim, lena)
    clock.now += 6_000 + 1_800_000
    const state = await (await call(sim, `${N3}/compute/jobs/${id}/session`, lena)).json()
    expect(state).toMatchObject({ state: 'ended', ended: { reason: 'idle' } })
  })
})

describe('sessions of other people', () => {
  it('lists only the caller own and counts what it may not read', async () => {
    const { sim, lena } = simulation()
    const token = (name: string) => sim.state.issueToken(sim.state.world.people.find((person) => person.name === name)!)
    const jonas = token('Jonas Weber')
    const own = (await (await call(sim, `${N3}/compute/jobs`, jonas)).json()).jobs.filter((job: { session_runtime?: string }) => job.session_runtime === 'python-notebook')
    expect(own.map((job: { state: string }) => job.state).sort()).toEqual(['running', 'succeeded'])
    const jonasIds = own.map((job: { job_id: string }) => job.job_id)
    const lenaJobs = (await (await call(sim, `${N3}/compute/jobs`, lena)).json()).jobs.map((job: { job_id: string }) => job.job_id)
    expect(lenaJobs.filter((id: string) => jonasIds.includes(id))).toEqual([])
    const tasks = (await (await call(sim, `${N3}/ga4gh/tes/v1/tasks`, lena)).json()).tasks.map((task: { id: string }) => task.id)
    expect(tasks.filter((id: string) => jonasIds.includes(id))).toEqual([])
    for (const id of jonasIds) expect((await call(sim, `${N3}/compute/jobs/${id}/session`, lena)).status).toBe(404)
    // The node shows a running job in detail to whoever may read what it works on.
    const running = async (bearer: string) => (await call(sim, `${N3}/system/jobs?kind=session`, bearer)).json()
    const forLena = await running(lena)
    expect(forLena.jobs.map((job: { job_id: string }) => job.job_id)).toContain(jonasIds[own.findIndex((job: { state: string }) => job.state === 'running')])
    const forTom = await running(token('Tom Becker'))
    expect([forTom.jobs.length, forTom.hidden]).toEqual([0, forLena.jobs.length])
  })
})

describe('kernel answers', () => {
  it('prepares known patterns', () => {
    expect(cellAnswer('print("hi")', 'python-notebook').outputs).toEqual([{ output_type: 'stream', name: 'stdout', text: 'hi\n' }])
    expect(cellAnswer('(2 + 3) * 4', 'python-notebook').outputs[0]).toMatchObject({ output_type: 'execute_result', data: { 'text/plain': '20' } })
    expect(cellAnswer('df = pd.DataFrame(rows)\ndf.head()', 'python-notebook').outputs[0]).toMatchObject({ data: { 'text/html': expect.stringContaining('<table>') } })
    expect(cellAnswer('1/0', 'python-notebook')).toMatchObject({ error: true, outputs: [{ output_type: 'error', ename: 'ZeroDivisionError' }] })
    expect(cellAnswer('console.log("deno")', 'deno-notebook').outputs[0]).toMatchObject({ text: 'deno\n' })
    expect(cellAnswer('import numpy as np', 'python-notebook').outputs).toEqual([])
    expect(cellAnswer('model.fit(data)', 'python-notebook').outputs[0]).toMatchObject({ text: expect.stringContaining('did not run this code') })
  })
})
