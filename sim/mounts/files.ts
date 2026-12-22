// The node's NFS administration as frontends/api/src/routes/storage/nfs.rs answers it: enrolled computers
// with proof of possession, mount bindings, and the retained writes a bucket admin publishes or discards.
import type { HostEnroll, HostProof, MountCreate, NfsHost, NfsMount, PublishRequest, RetainedWrite } from '../../src/lib/api/mounts'
import { keyFingerprint, readPem } from '../../src/lib/mounts/certificate'
import { accessArea } from '../access/store'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { profileOf } from '../data/model'
import { noContent } from '../data/access'
import { makeUlid } from '../random'
import { json, Refusal, refuse } from '../router'
import type { SimState } from '../state'
import { writersOf, type Bucket, type Person } from '../world'

interface SimHost extends NfsHost {
  owner: string
  nodeSlug: string
}

interface SimMount extends NfsMount {
  owner: string
  nodeSlug: string
}

interface SimStage extends RetainedWrite {
  bucket: string
}

interface FileArea {
  hosts: SimHost[]
  mounts: SimMount[]
  stages: SimStage[]
}

const PAGE = 256
const CHALLENGE = 'aruna-nfs-host-enroll-v1'

export const fileRoutes: Record<string, Handler> = {
  // The storage node has no HTTPS tunnel for SMB, as an older node, so both ways to connect can be seen.
  'HEAD /data/vfs/smb/tunnel': (context) => (signedIn(context), new Response(null, { status: context.node.slug === 'n2' ? 404 : 204 })),
  'POST /data/nfs/hosts': enrollHost,
  'GET /data/nfs/hosts': (context) => page(context, ownHosts(context).map(hostView), 'host_id'),
  'PUT /data/nfs/hosts/{host_id}': rotateHost,
  'DELETE /data/nfs/hosts/{host_id}': revokeHost,
  'POST /data/nfs/mounts': createMount,
  'GET /data/nfs/mounts': (context) => {
    const host = context.url.searchParams.get('host_id')
    return page(context, ownMounts(context).filter((mount) => !host || mount.host_id === host).map(mountView), 'mount_id')
  },
  'DELETE /data/nfs/mounts/{mount_id}': deleteMount,
  'GET /data/buckets/{bucket}/nfs/stages': (context) => {
    const bucket = stageAdmin(context, context.url.searchParams.get('access_key'))
    const stages = fileArea(context.state).stages.filter((stage) => stage.bucket === bucket.name)
    return page(context, stages.map(({ bucket: _bucket, ...stage }) => stage), 'stage_id')
  },
  'POST /data/buckets/{bucket}/nfs/stages/{stage_id}/publish': publishStage,
  'DELETE /data/buckets/{bucket}/nfs/stages/{stage_id}': discardStage,
}

export function fileArea(state: SimState): FileArea {
  return state.area('files', () => ({ hosts: [], mounts: [], stages: seedStages(state) }))
}

// The first bucket of each core group on one node keeps a few writes the file server could not publish.
function seedStages(state: SimState): SimStage[] {
  const reasons: Array<RetainedWrite['reason']> = ['displaced', 'unlinked', 'lost_life', 'unlinked']
  const keys = ['README.txt', 'metadata/samples.csv', 'metadata/run-info.json', 'notes/draft.txt']
  return state.world.groups.slice(0, 2).flatMap((group, at) => {
    const bucket = state.world.buckets.find((entry) => entry.groupId === group.id && profileOf(state, entry).replica === null)
    if (!bucket) return []
    return keys.map((key, index) => {
      const updated = state.world.epochMs + (20 + index + at) * 86_400_000
      return {
        bucket: bucket.name,
        stage_id: makeUlid(updated, state.seed, 'stage', `${bucket.name}/${key}`),
        key,
        generation: 1 + index,
        logical_size: 512 * (index + 1),
        owner: writersOf(group)[index % writersOf(group).length]!,
        reason: reasons[index]!,
        foreign_life: reasons[index] === 'lost_life' ? makeUlid(updated, state.seed, 'life', key) : null,
        updated_at_ms: updated,
      }
    })
  })
}

function page<T extends Record<K, string>, K extends string>(context: Context, items: T[], id: K): Response {
  const after = context.url.searchParams.get('cursor')
  const limit = Math.min(PAGE, Math.max(1, Number(context.url.searchParams.get('limit')) || PAGE))
  const sorted = [...items].sort((left, right) => (left[id] < right[id] ? -1 : 1))
  const rest = after ? sorted.filter((item) => item[id] > after) : sorted
  const shown = rest.slice(0, limit)
  const next = rest.length > limit ? shown[shown.length - 1]![id] : null
  return json({ items: shown, next_cursor: next })
}

// The stored rows without what only the simulation keeps.
function hostView({ owner: _owner, nodeSlug: _node, ...host }: SimHost): NfsHost {
  return host
}

function mountView({ owner: _owner, nodeSlug: _node, ...mount }: SimMount): NfsMount {
  return mount
}

function ownHosts(context: Context): SimHost[] {
  const person = signedIn(context)
  return fileArea(context.state).hosts.filter((host) => host.owner === person.id && host.nodeSlug === context.node.slug)
}

function ownMounts(context: Context): SimMount[] {
  const person = signedIn(context)
  return fileArea(context.state).mounts.filter((mount) => mount.owner === person.id && mount.nodeSlug === context.node.slug)
}

function badNetworks(list: unknown): boolean {
  if (!Array.isArray(list)) return true
  return list.some((entry) => {
    const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(String(entry))
    if (v4) return v4.slice(1, 5).some((part) => Number(part) > 255) || Number(v4[5]) > 32
    const v6 = /^[0-9a-f:]*:[0-9a-f:]*\/(\d{1,3})$/i.exec(String(entry))
    return !(v6 && Number(v6[1]) <= 128)
  })
}

/** The key the proof names, checked as `proven_key`: its fingerprint must be listed and its signature verify. */
async function provenKey(person: Person, body: HostProof): Promise<string[]> {
  const fingerprints = Array.isArray(body.fingerprints) ? body.fingerprints.map((entry) => String(entry).trim().toLowerCase()) : []
  if (!fingerprints.length || fingerprints.some((entry) => !/^[0-9a-f]{64}$/.test(entry))) refuse(400, 'fingerprints must be one or more hex SHA-256 digests')
  if (Boolean(body.public_key_pem) === Boolean(body.certificate_pem)) refuse(400, 'send exactly one of public_key_pem and certificate_pem')
  const pem = readPem(body.public_key_pem ?? body.certificate_pem ?? '')
  if (!pem) refuse(400, body.certificate_pem ? 'certificate_pem is no valid certificate' : 'public_key_pem is no PEM public key')
  const fingerprint = await keyFingerprint(pem.spki)
  let signature: Uint8Array
  try {
    signature = Uint8Array.from(atob(String(body.proof ?? '').trim()), (char) => char.charCodeAt(0))
  } catch {
    return refuse(400, 'proof is no base64 Ed25519 signature')
  }
  if (signature.length !== 64) refuse(400, 'proof is no base64 Ed25519 signature')
  let key: CryptoKey
  try {
    key = await crypto.subtle.importKey('spki', pem.spki as BufferSource, { name: 'Ed25519' }, false, ['verify'])
  } catch {
    return refuse(400, 'the key is no Ed25519 key')
  }
  const challenge = new TextEncoder().encode(`${CHALLENGE}:${person.id}:${fingerprint}`)
  if (!(await crypto.subtle.verify('Ed25519', key, signature as BufferSource, challenge))) refuse(403, 'Forbidden')
  if (!fingerprints.includes(fingerprint)) refuse(403, 'Forbidden')
  return fingerprints
}

async function enrollHost(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<HostEnroll>(context)
  const fingerprints = await provenKey(person, body)
  if (badNetworks(body.allowed_networks ?? [])) refuse(400, 'allowed_networks holds no network in CIDR notation')
  const host: SimHost = {
    host_id: context.state.nextId('host'),
    fingerprints,
    allowed_networks: body.allowed_networks ?? [],
    worker_pool: Boolean(body.worker_pool),
    created_at_ms: context.state.now(),
    revoked_at_ms: null,
    owner: person.id,
    nodeSlug: context.node.slug,
  }
  fileArea(context.state).hosts.push(host)
  context.state.changed()
  return json(hostView(host), 201)
}

function liveHost(context: Context, id: string): SimHost {
  const person = signedIn(context)
  const host = fileArea(context.state).hosts.find((entry) => entry.host_id === id && entry.nodeSlug === context.node.slug && !entry.revoked_at_ms)
  if (!host) return refuse(404, 'No such live host')
  if (host.owner !== person.id) refuse(403, 'Forbidden')
  return host
}

async function rotateHost(context: Context): Promise<Response> {
  const host = liveHost(context, context.params.host_id!)
  const body = await readJson<HostProof>(context)
  host.fingerprints = await provenKey(signedIn(context), body)
  context.state.changed()
  return json(hostView(host))
}

function revokeHost(context: Context): Response {
  const host = liveHost(context, context.params.host_id!)
  host.revoked_at_ms = context.state.now()
  context.state.changed()
  return noContent()
}

/** The bucket the request names, on this node; a call to another node is recorded as misdirected. */
function localBucket(context: Context, name: string): Bucket {
  const bucket = context.state.world.buckets.find((entry) => entry.name === name) ?? refuse(404, 'Not found')
  context.state.requireOwner(bucket, context.node, context.url.pathname)
  if (profileOf(context.state, bucket).replica !== null) throw new Refusal(422, 'distributed buckets are not served by the file servers', 'distributed_bucket')
  return bucket
}

/** One of the caller's own live keys that this node issued. */
function ownKey(context: Context, id: string | null | undefined) {
  const person = signedIn(context)
  const now = context.state.now()
  const key = accessArea(context.state).credentials.find((entry) => entry.access_key_id === id && entry.nodeSlug === context.node.slug)
  const live = key && !key.revoked_at && !(key.expires_at && Date.parse(key.expires_at) < now)
  if (!key || !live || key.userId !== person.id) return refuse(403, 'Forbidden')
  return { person, key }
}

async function createMount(context: Context): Promise<Response> {
  const body = await readJson<MountCreate>(context)
  if (typeof body.mode !== 'number' || body.mode > 0o7777) refuse(400, 'mode holds permission bits only, at most 0o7777')
  if (badNetworks(body.allowed_networks ?? [])) refuse(400, 'allowed_networks holds no network in CIDR notation')
  if (!body.bucket) refuse(400, 'specify exactly one of bucket or job_id')
  const bucket = localBucket(context, body.bucket)
  const { person, key } = ownKey(context, body.access_key)
  const group = context.state.group(bucket.groupId)
  if (key.group_id !== group.id || body.group_id !== group.id || !group.members.includes(person.id)) refuse(403, 'Forbidden')
  const host = fileArea(context.state).hosts.find((entry) => entry.host_id === body.host_id && entry.nodeSlug === context.node.slug && !entry.revoked_at_ms)
  if (!host) refuse(404, 'No such bucket or live host')
  if (host.owner !== person.id) refuse(403, 'Forbidden')
  const prefix = body.prefix?.replace(/^\/+/, '') || null
  const mount: SimMount = {
    mount_id: context.state.nextId('mount'),
    host_id: host.host_id,
    access_key: key.access_key_id,
    group_id: group.id,
    kind: prefix ? 'folder' : 'bucket',
    bucket: bucket.name,
    prefix: prefix && !prefix.endsWith('/') ? `${prefix}/` : prefix,
    job_id: null,
    read_only: Boolean(body.read_only),
    allowed_networks: body.allowed_networks ?? [],
    display_uid: body.display_uid,
    display_gid: body.display_gid,
    mode: body.mode,
    created_at_ms: context.state.now(),
    owner: person.id,
    nodeSlug: context.node.slug,
  }
  fileArea(context.state).mounts.push(mount)
  context.state.changed()
  return json(mountView(mount), 201)
}

function deleteMount(context: Context): Response {
  const person = signedIn(context)
  const area = fileArea(context.state)
  const mount = area.mounts.find((entry) => entry.mount_id === context.params.mount_id && entry.nodeSlug === context.node.slug && entry.owner === person.id)
  if (!mount) return refuse(404, 'No such binding of the caller')
  area.mounts.splice(area.mounts.indexOf(mount), 1)
  context.state.changed()
  return noContent()
}

/** A bucket admin acting through one of the caller's own live keys of this node, as `stage_admin`. */
function stageAdmin(context: Context, accessKey: string | null | undefined): Bucket {
  if (!accessKey) refuse(400, 'Missing access_key')
  const { person, key } = ownKey(context, accessKey)
  const bucket = localBucket(context, context.params.bucket!)
  const group = context.state.group(bucket.groupId)
  if (key.group_id !== group.id || !group.admins.includes(person.id)) refuse(403, 'Forbidden')
  return bucket
}

function stageOf(context: Context, bucket: Bucket): SimStage {
  const stage = fileArea(context.state).stages.find((entry) => entry.stage_id === context.params.stage_id && entry.bucket === bucket.name)
  return stage ?? refuse(404, 'No such bucket or retained stage')
}

async function publishStage(context: Context): Promise<Response> {
  const body = await readJson<PublishRequest>(context)
  const bucket = stageAdmin(context, body.access_key)
  const stage = stageOf(context, bucket)
  if (stage.generation !== body.generation) throw new Refusal(409, 'the stage generation changed', 'conflict')
  const key = body.destination_key?.trim() || stage.key
  const head = context.state.store.head(bucket, key)
  const live = head && !head.deleteMarker ? head : null
  if ((live?.versionId ?? null) !== (body.expected_head ?? null)) throw new Refusal(409, 'the destination head changed', 'conflict')
  const text = `Retained write of ${stage.key}, published by the simulated file server.\n`
  const bytes = new TextEncoder().encode(text.padEnd(stage.logical_size, '.'))
  const version = context.state.store.put(bucket, key, bytes, 'application/octet-stream', signedIn(context).id)
  const area = fileArea(context.state)
  area.stages.splice(area.stages.indexOf(stage), 1)
  context.state.changed()
  return json({ version_id: version.versionId, key })
}

function discardStage(context: Context): Response {
  const bucket = stageAdmin(context, context.url.searchParams.get('access_key'))
  const stage = stageOf(context, bucket)
  if (String(stage.generation) !== context.url.searchParams.get('generation')) throw new Refusal(409, 'the stage generation changed', 'conflict')
  const area = fileArea(context.state)
  area.stages.splice(area.stages.indexOf(stage), 1)
  context.state.changed()
  return noContent()
}
