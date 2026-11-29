// Checks simulated runs through `handle`: seeds, states on the clock, cancel, delete, paging and rights.
import { describe, expect, it } from 'vitest'
import { createSimulation, type Simulation } from '../node'

const ORIGIN = 'http://127.0.0.1:5173'
const START = Date.UTC(2026, 10, 28, 12, 0, 0)
const N3 = `${ORIGIN}/__sim/nodes/n3/api/v1`

function simulation(seed = 7) {
  const clock = { now: START }
  const sim = createSimulation({ seed, now: () => clock.now, wait: async () => undefined })
  return { sim, clock }
}

function tokenOf(sim: Simulation, name: string): string {
  return sim.state.issueToken(sim.state.world.people.find((person) => person.name === name)!)
}

async function call(sim: Simulation, url: string, init: RequestInit & { token?: string } = {}) {
  const headers = new Headers(init.headers)
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`)
  if (init.body) headers.set('Content-Type', 'application/json')
  return sim.handle(new Request(url.startsWith('http') ? url : `${ORIGIN}/api/v1${url}`, { ...init, headers }))
}

function plantBucket(sim: Simulation, slug: string): string {
  const group = sim.state.world.groups.find((entry) => entry.name === 'Plant genomics')!
  return sim.state.world.buckets.find((bucket) => bucket.groupId === group.id && bucket.nodeSlug === slug)!.name
}

function toolTask(sim: Simulation, overrides: Record<string, unknown> = {}) {
  const group = sim.state.world.groups.find((entry) => entry.name === 'Plant genomics')!
  return {
    name: 'Count lines',
    executors: [{ image: 'docker.io/library/alpine:3.20', command: ['wc', '-l', '/inputs/samples.csv'] }],
    inputs: [{ url: `s3://${plantBucket(sim, 'n1')}/metadata/samples.csv`, path: '/inputs/samples.csv' }],
    outputs: [{ url: `s3://${plantBucket(sim, 'n3')}/results/lines.txt`, path: '/outputs/lines.txt' }],
    tags: { 'aruna-engine.org/group': group.id },
    ...overrides,
  }
}

async function submit(sim: Simulation, token: string, task: object): Promise<string> {
  const created = await call(sim, `${N3}/ga4gh/tes/v1/tasks`, { method: 'POST', body: JSON.stringify(task), token })
  expect(created.status).toBe(200)
  return (await created.json()).id
}

async function stateOf(sim: Simulation, token: string, id: string): Promise<string> {
  return (await (await call(sim, `${N3}/ga4gh/tes/v1/tasks/${id}`, { token })).json()).state
}

describe('seeded runs', () => {
  it('repeats per seed', async () => {
    const list = async (seed: number) => {
      const { sim } = simulation(seed)
      return (await call(sim, `${N3}/ga4gh/tes/v1/tasks?view=BASIC`, { token: tokenOf(sim, 'Lena Fischer') })).json()
    }
    const first = await list(7)
    expect(await list(7)).toEqual(first)
    expect(await list(8)).not.toEqual(first)
    const states = new Set(first.tasks.map((task: { state: string }) => task.state))
    expect([...states].sort()).toEqual(['CANCELED', 'COMPLETE', 'EXECUTOR_ERROR', 'PAUSED', 'RUNNING', 'SYSTEM_ERROR', 'UNKNOWN'])
  })

  it('shows failure log', async () => {
    const { sim } = simulation()
    const lena = tokenOf(sim, 'Lena Fischer')
    const list = await (await call(sim, `${N3}/ga4gh/tes/v1/tasks?view=BASIC&state=EXECUTOR_ERROR`, { token: lena })).json()
    const full = await (await call(sim, `${N3}/ga4gh/tes/v1/tasks/${list.tasks[0].id}?view=FULL`, { token: lena })).json()
    expect(full.logs[0].logs[0]).toMatchObject({ exit_code: 1 })
    expect(full.logs[0].logs[0].stderr).toContain('MemoryError')
    expect(full.logs[0].system_logs).toEqual(['The container exited with code 1.'])
    expect(list.tasks[0].logs[0].logs[0].stderr).toBeUndefined()
  })
})

describe('run lifecycle', () => {
  it('moves with clock', async () => {
    const { sim, clock } = simulation()
    const lena = tokenOf(sim, 'Lena Fischer')
    const id = await submit(sim, lena, toolTask(sim))
    expect(await stateOf(sim, lena, id)).toBe('QUEUED')
    clock.now += 3_500
    expect(await stateOf(sim, lena, id)).toBe('INITIALIZING')
    clock.now += 4_000
    expect(await stateOf(sim, lena, id)).toBe('RUNNING')
    clock.now += 30_000
    expect(await stateOf(sim, lena, id)).toBe('COMPLETE')
    const job = await (await call(sim, `${N3}/compute/jobs/${id}`, { token: lena })).json()
    expect(job.family.execution_list[0].executor_node_id).toBe(sim.state.node('n3').id)
    const samples = sim.state.store.head(sim.state.bucket(plantBucket(sim, 'n1')), 'metadata/samples.csv')!
    expect(job.family.placement.estimated_transfer_bytes).toBe(samples.size)
    const [output] = job.family.outputs
    expect(output).toMatchObject({ bucket: plantBucket(sim, 'n3'), key: 'results/lines.txt' })
    const origin = await (await call(sim, `${N3}/data/buckets/${output.bucket}/objects/origin?key=results/lines.txt&version_id=${output.version_id}`, { token: lena })).json()
    expect(origin.origin).toEqual({ kind: 'job', run_id: id, started_by: sim.state.world.people.find((person) => person.name === 'Lena Fischer')!.id })
  })

  it('fails on raise', async () => {
    const { sim, clock } = simulation()
    const lena = tokenOf(sim, 'Lena Fischer')
    const bucket = sim.state.bucket(plantBucket(sim, 'n1'))
    sim.state.store.put(bucket, 'scripts/broken.py', new TextEncoder().encode('print("start")\nraise RuntimeError("stop")\n'), 'text/x-python', 'someone')
    const id = await submit(sim, lena, toolTask(sim, { inputs: [{ url: `s3://${bucket.name}/scripts/broken.py`, path: '/inputs/script.py' }] }))
    clock.now += 60_000
    const full = await (await call(sim, `${N3}/ga4gh/tes/v1/tasks/${id}?view=FULL`, { token: lena })).json()
    expect(full.state).toBe('EXECUTOR_ERROR')
    expect(full.logs[0].logs[0].stdout).toContain('start')
    expect(full.logs[0].outputs).toEqual([])
  })

  it('cancels then deletes', async () => {
    const { sim, clock } = simulation()
    const lena = tokenOf(sim, 'Lena Fischer')
    const id = await submit(sim, lena, toolTask(sim))
    clock.now += 8_000
    expect((await call(sim, `${N3}/compute/jobs/${id}`, { method: 'DELETE', token: lena })).status).toBe(409)
    expect((await call(sim, `${N3}/ga4gh/tes/v1/tasks/${id}:cancel`, { method: 'POST', body: '{}', token: lena })).status).toBe(200)
    expect(await stateOf(sim, lena, id)).toBe('CANCELING')
    clock.now += 5_000
    expect(await stateOf(sim, lena, id)).toBe('CANCELED')
    const stopped = await (await call(sim, `${N3}/ga4gh/tes/v1/tasks/${id}?view=FULL`, { token: lena })).json()
    expect(stopped.logs[0].logs[0].stdout).not.toContain('Wrote')
    const again = await call(sim, `${N3}/compute/jobs/${id}/cancel`, { method: 'POST', token: lena })
    expect(again.status).toBe(200)
    expect((await call(sim, `/compute/jobs/${id}`, { method: 'DELETE', token: lena })).status).toBe(404)
    expect((await call(sim, `${N3}/compute/jobs/${id}`, { method: 'DELETE', token: lena })).status).toBe(204)
    expect((await call(sim, `${N3}/compute/jobs/${id}`, { token: lena })).status).toBe(404)
    expect((await call(sim, `${N3}/compute/jobs/${id}`, { method: 'DELETE', token: lena })).status).toBe(404)
  })

  it('cancels before claim', async () => {
    const { sim, clock } = simulation()
    const lena = tokenOf(sim, 'Lena Fischer')
    const id = await submit(sim, lena, toolTask(sim))
    const cancelled = await call(sim, `${N3}/compute/jobs/${id}/cancel`, { method: 'POST', token: lena })
    expect(cancelled.status).toBe(202)
    clock.now += 10_000
    const job = await (await call(sim, `${N3}/compute/jobs/${id}`, { token: lena })).json()
    expect(job).toMatchObject({ state: 'cancelled', attempts: 0 })
    expect(job.started_at).toBeUndefined()
    expect(job.family.execution_list).toEqual([])
  })
})

describe('job lists', () => {
  it('pages and filters', async () => {
    const { sim } = simulation()
    const lena = tokenOf(sim, 'Lena Fischer')
    const first = await (await call(sim, `${N3}/compute/jobs?limit=3`, { token: lena })).json()
    expect(first.jobs).toHaveLength(3)
    const second = await (await call(sim, `${N3}/compute/jobs?limit=3&cursor=${first.next_cursor}`, { token: lena })).json()
    expect(second.jobs[0].job_id).not.toBe(first.jobs[0].job_id)
    const failed = await (await call(sim, `${N3}/compute/jobs?state=failed`, { token: lena })).json()
    expect(failed.jobs.length).toBeGreaterThan(0)
    expect(failed.jobs.every((job: { state: string }) => job.state === 'failed')).toBe(true)
    const waiting = await (await call(sim, `${N3}/compute/jobs?state=awaiting_key`, { token: lena })).json()
    expect(waiting.jobs[0]).toMatchObject({ waiting_for: 'bucket_key', awaiting_keys: [{ bucket: plantBucket(sim, 'n2') }] })
    expect((await call(sim, `${N3}/compute/jobs?state=not_run`, { token: lena })).status).toBe(400)
    expect((await call(sim, `${N3}/compute/jobs?cursor=nonsense`, { token: lena })).status).toBe(400)
    expect((await call(sim, `${N3}/compute/jobs?workflow_run=01JABCDEF0123456789ABCDEFG`, { token: lena })).status).toBe(501)
  })

  it('lists at home only', async () => {
    const { sim } = simulation()
    const lena = tokenOf(sim, 'Lena Fischer')
    const id = await submit(sim, lena, toolTask(sim))
    const home = await (await call(sim, `${N3}/compute/jobs`, { token: lena })).json()
    const other = await (await call(sim, '/compute/jobs', { token: lena })).json()
    expect(home.jobs.map((job: { job_id: string }) => job.job_id)).toContain(id)
    expect(other.jobs.map((job: { job_id: string }) => job.job_id)).not.toContain(id)
    expect((await call(sim, `/compute/jobs/${id}`, { token: lena })).status).toBe(200)
  })
})

describe('authorization', () => {
  it('hides other submitters', async () => {
    const { sim } = simulation()
    const id = await submit(sim, tokenOf(sim, 'Lena Fischer'), toolTask(sim))
    const tom = tokenOf(sim, 'Tom Becker')
    expect((await call(sim, `${N3}/compute/jobs/${id}`, { token: tom })).status).toBe(404)
    expect((await call(sim, `${N3}/ga4gh/tes/v1/tasks/${id}`, { token: tom })).status).toBe(404)
    expect((await call(sim, `${N3}/ga4gh/tes/v1/tasks/${id}:cancel`, { method: 'POST', body: '{}', token: tom })).status).toBe(404)
    expect((await call(sim, `${N3}/ga4gh/tes/v1/tasks`))).toMatchObject({ status: 401 })
  })

  it('needs group rights', async () => {
    const { sim } = simulation()
    const tom = tokenOf(sim, 'Tom Becker')
    const refused = await call(sim, `${N3}/ga4gh/tes/v1/tasks`, { method: 'POST', body: JSON.stringify(toolTask(sim)), token: tom })
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ status_code: 403 })
    const untagged = await call(sim, `${N3}/ga4gh/tes/v1/tasks`, { method: 'POST', body: JSON.stringify(toolTask(sim, { tags: {} })), token: tom })
    expect(untagged.status).toBe(400)
  })

  it('grades node jobs', async () => {
    const { sim } = simulation()
    const visitor = await (await call(sim, `${N3}/system/jobs`)).json()
    expect(visitor.jobs.length).toBeGreaterThan(0)
    expect(visitor.jobs.every((job: object) => !('job_id' in job))).toBe(true)
    const admin = await (await call(sim, `${N3}/system/jobs`, { token: tokenOf(sim, 'Maria Keller') })).json()
    expect(admin.hidden).toBe(0)
    const tom = await (await call(sim, `${N3}/system/jobs`, { token: tokenOf(sim, 'Tom Becker') })).json()
    expect(tom.jobs.length + tom.hidden).toBe(admin.jobs.length)
    expect(tom.hidden).toBeGreaterThan(0)
    expect((await call(sim, `${N3}/system/jobs?kind=nonsense`)).status).toBe(400)
    const realm = await (await call(sim, '/system/realm')).json()
    expect(realm.nodes[2].info.utilization.jobs_running).toBe(admin.jobs.length)
  })

  it('keeps settings admin', async () => {
    const { sim } = simulation()
    expect((await call(sim, '/compute/config', { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(403)
    const maria = tokenOf(sim, 'Maria Keller')
    const config = await (await call(sim, '/compute/config', { token: maria })).json()
    expect((await call(sim, '/compute/config', { method: 'PUT', body: JSON.stringify({ ...config, witness_base_delay_ms: 0 }), token: maria })).status).toBe(400)
    const stored = await call(sim, '/compute/config', { method: 'PUT', body: JSON.stringify({ ...config, session_idle_after_ms: 600_000 }), token: maria })
    expect((await stored.json()).session_idle_after_ms).toBe(600_000)
    const drained = await (await call(sim, `${N3}/compute/drain`, { method: 'POST', body: JSON.stringify({ draining: true }), token: maria })).json()
    expect(drained).toEqual({ draining: true, changed: true })
    const snapshot = await (await call(sim, '/compute/snapshots', { token: maria })).json()
    expect(snapshot.nodes[2]).toMatchObject({ compute_draining: true, telemetry: 'fresh' })
  })
})

describe('data reads', () => {
  it('serves DRS versions', async () => {
    const { sim } = simulation()
    const lena = tokenOf(sim, 'Lena Fischer')
    const name = plantBucket(sim, 'n2')
    const version = sim.state.store.head(sim.state.bucket(name), 'metadata/samples.csv')!
    const id = `arn:aruna:${sim.state.world.realmId}:${sim.state.node('n2').id}:s3/${name}/metadata/samples.csv@${version.versionId}`
    const object = await (await call(sim, `/ga4gh/drs/v1/objects/${encodeURIComponent(id)}`, { token: lena })).json()
    expect(object).toMatchObject({ id, size: version.size, checksums: [{ type: 'sha-256' }] })
    const moved = await call(sim, `/ga4gh/drs/v1/download?object_id=${encodeURIComponent(id)}`, { token: lena })
    expect(moved.status).toBe(307)
    const bytes = await call(sim, moved.headers.get('Location')!, { token: lena })
    expect((await bytes.arrayBuffer()).byteLength).toBe(version.size)
    expect((await call(sim, `/ga4gh/drs/v1/objects/${encodeURIComponent(id)}`, { token: tokenOf(sim, 'Tom Becker') })).status).toBe(403)
    expect((await call(sim, `/ga4gh/drs/v1/objects/${encodeURIComponent(id)}`)).status).toBe(404)
  })
})
