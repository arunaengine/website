// Checks the simulated NFS routes through `handle`, against the answers of the node's nfs.rs.
import { describe, expect, it } from 'vitest'
import { body, groupId, simulation, tokenOf } from '../datasets/testing'
import { bucketsOf, onNode } from '../data/testing'
import { profileOf } from '../data/model'
import { fileArea } from './files'

const sha256 = async (bytes: ArrayBuffer) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('')

/** A fresh Ed25519 key, its public key PEM and a proof over the enrollment text of `userId`. */
async function hostKey(userId: string) {
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const spki = await crypto.subtle.exportKey('spki', pair.publicKey)
  const fingerprint = await sha256(spki)
  const pem = `-----BEGIN PUBLIC KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(spki)))}\n-----END PUBLIC KEY-----`
  const sign = async (text: string) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, new TextEncoder().encode(text)))))
  return { fingerprint, pem, proof: await sign(`aruna-nfs-host-enroll-v1:${userId}:${fingerprint}`), wrong: await sign('another text') }
}

function personId(sim: ReturnType<typeof simulation>, name: string) {
  return sim.state.world.people.find((person) => person.name === name)!.id
}

async function newKey(sim: ReturnType<typeof simulation>, node: string, token: string, group: string) {
  return body(onNode(sim, node, '/access/credentials', { method: 'POST', token, body: JSON.stringify({ group_id: group }) }))
}

describe('enrolled computers', () => {
  it('enrolls only a computer whose key signed the text of the caller', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const key = await hostKey(personId(sim, 'Lena Fischer'))
    const enroll = (proof: string, networks = ['10.20.0.0/16']) =>
      onNode(sim, 'n2', '/data/nfs/hosts', { method: 'POST', token, body: JSON.stringify({ fingerprints: [key.fingerprint], public_key_pem: key.pem, proof, allowed_networks: networks, worker_pool: false }) })
    expect((await enroll(key.wrong)).status).toBe(403)
    expect((await enroll(key.proof, ['10.300.0.0/16'])).status).toBe(400)
    const other = await hostKey(personId(sim, 'Tom Becker'))
    const stolen = await onNode(sim, 'n2', '/data/nfs/hosts', { method: 'POST', token, body: JSON.stringify({ fingerprints: [other.fingerprint], public_key_pem: other.pem, proof: other.proof, allowed_networks: [] }) })
    expect(stolen.status).toBe(403)
    const host = await body(enroll(key.proof))
    expect(host).toMatchObject({ fingerprints: [key.fingerprint], allowed_networks: ['10.20.0.0/16'], revoked_at_ms: null })
    expect(host.owner).toBeUndefined()
    expect((await body(onNode(sim, 'n2', '/data/nfs/hosts', { token }))).items).toHaveLength(1)
    expect((await body(onNode(sim, 'n1', '/data/nfs/hosts', { token }))).items).toEqual([])
    expect((await body(onNode(sim, 'n2', '/data/nfs/hosts', { token: tokenOf(sim, 'Tom Becker') }))).items).toEqual([])
    expect((await onNode(sim, 'n2', `/data/nfs/hosts/${host.host_id}`, { method: 'DELETE', token })).status).toBe(204)
    expect((await onNode(sim, 'n2', `/data/nfs/hosts/${host.host_id}`, { method: 'DELETE', token })).status).toBe(404)
    const [revoked] = (await body(onNode(sim, 'n2', '/data/nfs/hosts', { token }))).items
    expect(revoked.revoked_at_ms).toEqual(expect.any(Number))
  })
})

describe('mounts', () => {
  it('binds a bucket of this node through a live key of the caller and lists it', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const group = groupId(sim, 'Plant genomics')
    const bucket = bucketsOf(sim, 'Plant genomics').find((entry) => profileOf(sim.state, entry).replica === null)!
    const key = await hostKey(personId(sim, 'Lena Fischer'))
    const host = await body(onNode(sim, bucket.nodeSlug, '/data/nfs/hosts', { method: 'POST', token, body: JSON.stringify({ fingerprints: [key.fingerprint], public_key_pem: key.pem, proof: key.proof, allowed_networks: ['10.0.0.0/8'] }) }))
    const { access_key_id } = await newKey(sim, bucket.nodeSlug, token, group)
    const request = { host_id: host.host_id, access_key: access_key_id, group_id: group, bucket: bucket.name, prefix: 'raw', read_only: true, allowed_networks: [], display_uid: 1000, display_gid: 1000, mode: 0o555 }
    const elsewhere = bucket.nodeSlug === 'n1' ? 'n2' : 'n1'
    expect((await onNode(sim, elsewhere, '/data/nfs/mounts', { method: 'POST', token, body: JSON.stringify(request) })).status).toBe(404)
    expect(sim.state.misdirected).toHaveLength(1)
    expect((await onNode(sim, bucket.nodeSlug, '/data/nfs/mounts', { method: 'POST', token, body: JSON.stringify({ ...request, access_key: 'AKNONE' }) })).status).toBe(403)
    expect((await onNode(sim, bucket.nodeSlug, '/data/nfs/mounts', { method: 'POST', token, body: JSON.stringify({ ...request, mode: 0o17777 }) })).status).toBe(400)
    const mount = await body(onNode(sim, bucket.nodeSlug, '/data/nfs/mounts', { method: 'POST', token, body: JSON.stringify(request) }))
    expect(mount).toMatchObject({ kind: 'folder', prefix: 'raw/', read_only: true, access_key: access_key_id })
    expect((await body(onNode(sim, bucket.nodeSlug, '/data/nfs/mounts', { token }))).items.map((entry: any) => entry.mount_id)).toEqual([mount.mount_id])
    expect((await onNode(sim, bucket.nodeSlug, `/data/nfs/mounts/${mount.mount_id}`, { method: 'DELETE', token: tokenOf(sim, 'Jonas Weber') })).status).toBe(404)
    expect((await onNode(sim, bucket.nodeSlug, `/data/nfs/mounts/${mount.mount_id}`, { method: 'DELETE', token })).status).toBe(204)
  })

  it('refuses a distributed bucket with its own code', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const bucket = bucketsOf(sim, 'Plant genomics')[0]!
    profileOf(sim.state, bucket).replica = 'n3'
    const refused = await onNode(sim, bucket.nodeSlug, '/data/nfs/mounts', { method: 'POST', token, body: JSON.stringify({ host_id: 'H', access_key: 'AK', group_id: bucket.groupId, bucket: bucket.name, read_only: false, allowed_networks: [], display_uid: 0, display_gid: 0, mode: 0o755 }) })
    expect(refused.status).toBe(422)
    expect((await refused.json()).code).toBe('distributed_bucket')
  })
})

describe('retained writes', () => {
  it('shows them to bucket admins only and fences publish by generation and head', async () => {
    const sim = simulation()
    const stage = fileArea(sim.state).stages[0]!
    const bucket = sim.state.world.buckets.find((entry) => entry.name === stage.bucket)!
    const path = `/data/buckets/${bucket.name}/nfs/stages`
    const member = tokenOf(sim, sim.state.world.people.find((person) => sim.state.group(bucket.groupId).members.includes(person.id) && !sim.state.group(bucket.groupId).admins.includes(person.id))!.name)
    const memberKey = await newKey(sim, bucket.nodeSlug, member, bucket.groupId)
    expect((await onNode(sim, bucket.nodeSlug, `${path}?access_key=${memberKey.access_key_id}`, { token: member })).status).toBe(403)
    const admin = tokenOf(sim, sim.state.world.people.find((person) => sim.state.group(bucket.groupId).admins.includes(person.id))!.name)
    const { access_key_id: key } = await newKey(sim, bucket.nodeSlug, admin, bucket.groupId)
    const listed = await body(onNode(sim, bucket.nodeSlug, `${path}?access_key=${key}`, { token: admin }))
    expect(listed.items.length).toBeGreaterThan(1)
    const first = listed.items.find((entry: any) => entry.stage_id === stage.stage_id)
    const publish = (change: object) => onNode(sim, bucket.nodeSlug, `${path}/${first.stage_id}/publish`, { method: 'POST', token: admin, body: JSON.stringify({ access_key: key, generation: first.generation, ...change }) })
    expect((await publish({ generation: first.generation + 1, destination_key: 'recovered/a.txt' })).status).toBe(409)
    const head = sim.state.store.head(bucket, first.key)
    expect((await publish(head ? {} : { expected_head: 'V0' })).status).toBe(409)
    const done = await body(publish({ destination_key: 'recovered/a.txt' }))
    expect(done.key).toBe('recovered/a.txt')
    expect(sim.state.store.head(bucket, 'recovered/a.txt')?.versionId).toBe(done.version_id)
    const second = listed.items.find((entry: any) => entry.stage_id !== first.stage_id)
    const discard = (generation: number) => onNode(sim, bucket.nodeSlug, `${path}/${second.stage_id}?access_key=${key}&generation=${generation}`, { method: 'DELETE', token: admin })
    expect((await discard(second.generation + 5)).status).toBe(409)
    expect((await discard(second.generation)).status).toBe(204)
    expect((await body(onNode(sim, bucket.nodeSlug, `${path}?access_key=${key}`, { token: admin }))).items).toHaveLength(listed.items.length - 2)
  })
})
