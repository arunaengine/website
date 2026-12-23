// Checks how a simulated bucket goes on in further S3 buckets: limits, counts, roles and new buckets.
import { describe, expect, it } from 'vitest'
import { body, groupId, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from './testing'
import type { Simulation } from '../node'

const GROUP = 'Climate models'
const pathOf = (bucket: { name: string }) => `/data/buckets/${bucket.name}/storage/overflow`

function start(name = GROUP) {
  const sim = simulation()
  const bucket = bucketsOf(sim, name)[0]!
  return { sim, bucket, token: tokenOf(sim, 'Maria Keller') }
}

async function put(sim: Simulation, bucket: { name: string; nodeSlug: string }, token: string, limits: object) {
  return onNode(sim, bucket.nodeSlug, pathOf(bucket), { method: 'PUT', token, body: JSON.stringify(limits) })
}

describe('S3 buckets of a bucket', () => {
  it('names each with its files, which add up to the files of the bucket', async () => {
    const { sim, bucket, token } = start()
    const answer = await body(onNode(sim, bucket.nodeSlug, pathOf(bucket), { token }))
    expect(answer.provider_buckets.map((entry: any) => [entry.bucket, entry.objects, entry.open])).toEqual([
      ['aruna-climate-models-raw', 100, false], ['aruna-climate-models-raw-2', 100, false], ['aruna-climate-models-raw-3', 60, true],
    ])
    const listed = await body(onNode(sim, bucket.nodeSlug, `/data/groups/${groupId(sim, GROUP)}/storage/buckets`, { token }))
    expect(listed.buckets.find((entry: any) => entry.bucket === bucket.name)).toMatchObject({ provider_bucket: 'aruna-climate-models-raw-3', import_id: answer.provider_buckets[2].import_id })
  })

  it('opens the next one at once when the open one is full', async () => {
    const { sim, bucket, token } = start()
    const answer = await body(put(sim, bucket, token, { max_objects: 40 }))
    expect(answer.limits).toEqual({ max_objects: 40 })
    expect(answer.provider_buckets.at(-1)).toMatchObject({ bucket: 'aruna-climate-models-raw-4', objects: 0, open: true })
    expect(answer.provider_buckets.filter((entry: any) => entry.open)).toHaveLength(1)
  })

  it('goes back to an older one with a tenth free', async () => {
    const { sim, bucket, token } = start()
    await put(sim, bucket, token, { max_objects: 40 })
    await put(sim, bucket, token, { max_objects: 120 })
    sim.state.store.put(sim.state.bucket(bucket.name), 'more/a.txt', new Uint8Array(1), 'text/plain', 'x')
    const answer = await body(put(sim, bucket, token, { max_objects: 1 }))
    expect(answer.provider_buckets.find((entry: any) => entry.open).bucket).toBe('aruna-climate-models-raw-5')
    const roomy = await body(put(sim, bucket, token, { max_objects: 120 }))
    expect(roomy.provider_buckets).toHaveLength(5)
  })

  it('counts without limits only when asked, and clears limits', async () => {
    const { sim, bucket, token } = start()
    expect((await onNode(sim, bucket.nodeSlug, pathOf(bucket), { method: 'DELETE', token })).status).toBe(204)
    const plain = await body(onNode(sim, bucket.nodeSlug, pathOf(bucket), { token }))
    expect(plain.limits).toBeUndefined()
    expect(plain.provider_buckets[0].objects).toBeUndefined()
    expect((await body(onNode(sim, bucket.nodeSlug, `${pathOf(bucket)}?count=true`, { token }))).provider_buckets[2].objects).toBe(60)
  })

  it('refuses members, empty limits and buckets without their own S3 bucket', async () => {
    const { sim, bucket, token } = start()
    expect((await onNode(sim, bucket.nodeSlug, pathOf(bucket), { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(403)
    expect((await put(sim, bucket, tokenOf(sim, 'Maria Keller'), {})).status).toBe(400)
    expect((await put(sim, bucket, token, { max_bytes: 0 })).status).toBe(400)
    const other = bucketsOf(sim, GROUP)[1]!
    expect((await body(onNode(sim, other.nodeSlug, pathOf(other), { token }))).blocked).toContain('not linked')
    expect((await put(sim, other, token, { max_objects: 5 })).status).toBe(400)
  })

  it('refuses a table bucket', async () => {
    const { sim, token } = start()
    const table = bucketsOf(sim, 'Soil microbiome').find((entry) => entry.tables)!
    const answer = await onNode(sim, table.nodeSlug, pathOf(table), { token })
    expect([answer.status, (await answer.json()).code]).toEqual([409, 'table_bucket'])
  })

  it('keeps, replaces and clears the limits of new buckets', async () => {
    const { sim, bucket, token } = start()
    const path = `/data/groups/${groupId(sim, GROUP)}/storage/routing`
    const stored = await body(onNode(sim, bucket.nodeSlug, path, { token }))
    const save = (extra: object) => body(onNode(sim, bucket.nodeSlug, path, { method: 'PUT', token, body: JSON.stringify({ default_target: stored.default_target, bucket_template: 'lab-{bucket}', ...extra }) }))
    expect((await save({})).bucket_limits).toEqual(stored.bucket_limits)
    expect((await save({ bucket_limits: { max_objects: 9 } })).bucket_limits).toEqual({ max_objects: 9 })
    expect((await save({ bucket_limits: {} })).bucket_limits).toBeUndefined()
  })
})
