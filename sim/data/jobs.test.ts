// Checks simulated staging and permanent deletes through `handle`, read back as compute jobs.
import { describe, expect, it } from 'vitest'
import { createSimulation } from '../node'
import { body, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from './testing'

function clocked() {
  const clock = { now: Date.UTC(2026, 10, 28, 12, 0, 0) }
  const sim = createSimulation({ seed: 7, now: () => clock.now, wait: async () => undefined })
  return { sim, clock }
}

describe('staging jobs', () => {
  it('lists the seeded jobs with their connectors', async () => {
    const { sim } = clocked()
    const listed = await body(onNode(sim, 'n1', '/data/staging/jobs', { token: tokenOf(sim, 'Lena Fischer') }))
    expect(listed.jobs.map((job: any) => job.state).sort()).toEqual(['done', 'failed'])
    expect(listed.jobs.every((job: any) => job.connector_id && job.bucket)).toBe(true)
    expect((await body(onNode(sim, 'n2', '/data/staging/jobs', { token: tokenOf(sim, 'Lena Fischer') }))).jobs).toEqual([])
  })

  it('fails a job whose source cannot be read', async () => {
    const { sim, clock } = clocked()
    const bucket = bucketsOf(sim, 'Plant genomics')[0]!
    const token = tokenOf(sim, 'Lena Fischer')
    const [connector] = (await body(onNode(sim, bucket.nodeSlug, `/data/groups/${bucket.groupId}/connectors`, { token }))).connectors
    const request = { group_id: bucket.groupId, connector_id: connector.connector_id, bucket: bucket.name, strategy: 'snapshot', items: [{ source_path: 'run1/a.fastq', target_key: 'raw/a.fastq' }] }
    const other = bucketsOf(sim, 'Plant genomics').find((entry) => entry.nodeSlug !== bucket.nodeSlug)!
    const elsewhere = await onNode(sim, other.nodeSlug, '/data/staging/jobs', { method: 'POST', token, body: JSON.stringify({ ...request, bucket: other.name }) })
    expect((await elsewhere.json()).code).toBe('connector_not_found')
    const submitted = await onNode(sim, bucket.nodeSlug, '/data/staging/jobs', { method: 'POST', token, body: JSON.stringify(request) })
    expect(submitted.status).toBe(202)
    const { job_id: jobId } = await submitted.json()
    clock.now += 10_000
    const job = await body(onNode(sim, bucket.nodeSlug, `/data/staging/jobs/${jobId}`, { token }))
    expect(job).toMatchObject({ state: 'failed', connector_id: connector.connector_id, error: 'The source connector could not be read.' })
    expect((await onNode(sim, bucket.nodeSlug, `/compute/jobs/${jobId}`, { token })).status).toBe(200)
  })
})

describe('permanent deletes', () => {
  it('removes every version and reports the job', async () => {
    const { sim, clock } = clocked()
    const bucket = bucketsOf(sim, 'Plant genomics')[1]!
    const admin = tokenOf(sim, 'Jonas Weber')
    const scope = { kind: 'file', bucket: bucket.name, key: 'README.txt' }
    const request = JSON.stringify({ scope, idempotency_key: 'purge-readme' })
    expect((await onNode(sim, bucket.nodeSlug, '/data/storage/purge/jobs', { method: 'POST', token: tokenOf(sim, 'Lena Fischer'), body: request })).status).toBe(403)
    const submitted = await body(onNode(sim, bucket.nodeSlug, '/data/storage/purge/jobs', { method: 'POST', token: admin, body: request }))
    expect(submitted.created).toBe(true)
    expect(sim.state.store.versions(bucket, 'README.txt')).toEqual([])
    const again = await body(onNode(sim, bucket.nodeSlug, '/data/storage/purge/jobs', { method: 'POST', token: admin, body: request }))
    expect(again).toMatchObject({ job_id: submitted.job_id, created: false })
    clock.now += 10_000
    const status = await body(onNode(sim, bucket.nodeSlug, `/compute/jobs/${submitted.job_id}`, { token: admin }))
    expect(status).toMatchObject({ kind: 'storage_purge', state: 'succeeded' })
    expect(status.result.versions_removed).toBe(1)
    expect((await onNode(sim, bucket.nodeSlug, `/data/storage/purge/jobs/${submitted.job_id}/pause`, { method: 'POST', token: admin })).status).toBe(409)
  })
})
