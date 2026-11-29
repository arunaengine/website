// GA4GH DRS reads of one stored version, named by its versioned object ARN.
// The simulated store keeps no BLAKE3 digests, so a content-hash id finds nothing and only SHA-256 is given.
import { nodeAddress, type Context, type Handler } from '../context'
import { json, Refusal, refuse } from '../router'
import type { ObjectVersion } from '../storage'
import type { Person, WorldNode } from '../world'

const DIGEST_LIMIT = 16 * 1024 * 1024
const ARN = /^arn:aruna:([^:]+):([^:]+):s3\/([^/]+)\/(.+)@([0-9A-HJKMNP-TV-Z]{26})$/

/** DRS refusals use `{status_code, msg}`. */
function drs(handler: Handler): Handler {
  return async (context) => {
    try {
      return await handler(context)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      return json({ status_code: error.status, msg: error.message }, error.status)
    }
  }
}

export const drsRoutes: Record<string, Handler> = {
  'GET /ga4gh/drs/v1/objects/{object_id}': drs(async (context) => {
    const id = context.params.object_id!
    const { version, holder } = resolve(context, id)
    const pinned = `${nodeAddress(context.origin, holder.slug).api}/ga4gh/drs/v1/download?object_id=${encodeURIComponent(id)}&here=true`
    return json({
      id,
      self_uri: `drs://${new URL(context.origin).host}/${encodeURIComponent(id)}`,
      name: version.key.split('/').pop() ?? version.key,
      description: null,
      size: version.size,
      checksums: await checksums(context, version),
      mime_type: version.contentType || null,
      aliases: [],
      access_methods: [{ access_id: 'https', type: 'https', region: null, access_url: { url: pinned, headers: {} } }],
      contents: null,
      ...(holder.slug === context.node.slug ? { is_part_of: { datasets: [], more: false, complete: false } } : {}),
    })
  }),
  'GET /ga4gh/drs/v1/download': drs((context) => {
    const id = context.url.searchParams.get('object_id') ?? refuse(400, 'object_id is required')
    const { version, holder } = resolve(context, id)
    if (holder.slug !== context.node.slug) {
      if (context.url.searchParams.get('here') === 'true') refuse(503, 'this pinned holder cannot serve the object')
      const location = `${nodeAddress(context.origin, holder.slug).api}/ga4gh/drs/v1/download?object_id=${encodeURIComponent(id)}&here=true`
      return new Response(null, { status: 307, headers: { Location: location, 'Cache-Control': 'no-store' } })
    }
    const bytes = context.state.store.read(version, 0, version.size)
    return new Response(bytes.slice().buffer as ArrayBuffer, { headers: { 'Content-Length': String(version.size) } })
  }),
}

/** The version an id names, readable by the caller; anonymous callers get 404 like a missing one. */
function resolve(context: Context, id: string): { version: ObjectVersion; holder: WorldNode } {
  let person: Person | null = null
  try {
    person = context.state.actor(context.request)
  } catch {
    refuse(403, 'Forbidden')
  }
  if (/^[0-9a-f]{64}$/i.test(id.replace(/^https:\/\/w3id\.org\/aruna\/data\//, '')) || /:ch\/[0-9a-f]{64}$/i.test(id)) refuse(404, 'DRS object not found')
  const found = ARN.exec(id) ?? refuse(400, 'the identifier is not a versioned object ARN')
  const [, realm, nodeId, bucketName, encodedKey, versionId] = found
  if (realm !== context.state.world.realmId) refuse(404, 'DRS object not found')
  const holder = context.state.world.nodes.find((node) => node.id === nodeId) ?? refuse(404, 'DRS object not found')
  const bucket = context.state.world.buckets.find((entry) => entry.name === bucketName && entry.nodeSlug === holder.slug) ?? refuse(404, 'DRS object not found')
  let key: string
  try {
    key = encodedKey!.split('/').map(decodeURIComponent).join('/')
  } catch {
    return refuse(400, 'the key encoding is malformed')
  }
  const version = context.state.store.head(bucket, key, versionId)
  if (!version || version.deleteMarker) refuse(404, 'DRS object not found')
  const group = context.state.world.groups.find((entry) => entry.id === bucket.groupId)
  if (!person) refuse(404, 'DRS object not found')
  if (!group?.members.includes(person.id)) refuse(403, 'Forbidden')
  return { version, holder }
}

async function checksums(context: Context, version: ObjectVersion) {
  if (version.size > DIGEST_LIMIT) return []
  const bytes = context.state.store.read(version, 0, version.size)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice().buffer as ArrayBuffer))
  return [{ type: 'sha-256', checksum: [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('') }]
}
