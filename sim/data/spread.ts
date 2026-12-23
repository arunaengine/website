// The S3 buckets of one Aruna bucket: which one takes new files, when the next one opens and the
// limits a group admin sets for it. Nothing is created outside; opening always succeeds here.
import type { BucketLimits, BucketOverflowResponse } from '../../src/lib/api'
import { readJson, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import type { Bucket } from '../world'
import { bucketAdmin, noContent } from './access'
import { dataArea, profileOf, storedVersions, tallyFiles, wholeLink, type BucketSpread, type SimBackend, type SimImport, type StoredFiles } from './model'

const UNLINKED = 'The bucket is not linked 1:1 to a provider bucket. Link it to a whole provider bucket with a backend import first.'
const FIXED_BUCKET = 'The storage of this bucket has a fixed bucket, so Aruna cannot open more. Link the bucket on an S3 storage without a fixed bucket first.'
const NO_STORAGE = 'The storage of the bucket is missing or disabled.'

export const spreadRoutes: Record<string, Handler> = {
  'GET /data/buckets/{bucket}/storage/overflow': (context) => json(status(context, context.url.searchParams.get('count') === 'true')),
  'PUT /data/buckets/{bucket}/storage/overflow': putLimits,
  'DELETE /data/buckets/{bucket}/storage/overflow': (context) => {
    const bucket = adminBucket(context)
    const spread = openSpread(context.state, bucket)
    if (spread) Object.assign(spread, { limits: null, failure: null })
    context.state.changed()
    return noContent()
  },
}

/** The limits of a request: at least one, none of zero. */
export function checkedLimits(body: BucketLimits): BucketLimits {
  const values = [body.max_objects, body.max_bytes].filter((value) => value !== undefined && value !== null)
  if (!values.length) refuse(400, 'Set a number of files, a number of bytes, or both.')
  if (values.some((value) => !Number.isSafeInteger(value) || value <= 0)) refuse(400, 'A limit must be greater than zero.')
  return { ...(body.max_objects ? { max_objects: body.max_objects } : {}), ...(body.max_bytes ? { max_bytes: body.max_bytes } : {}) }
}

/** The link whose S3 bucket takes the new files of a bucket, after a full one gave way. */
export function openLink(state: SimState, bucket: Bucket): SimImport | null {
  const spread = openSpread(state, bucket)
  return linksOf(state, bucket).find((link) => link.import_id === spread?.open) ?? null
}

/** A new bucket on a storage with a template gets its own S3 bucket and the limits of the group. */
export function linkNewBucket(state: SimState, bucket: Bucket) {
  const area = dataArea(state)
  const rule = area.groupRouting.get(`${bucket.groupId}@${bucket.nodeSlug}`)
  if (!rule?.backendId) return
  profileOf(state, bucket).backendId = rule.backendId
  if (!rule.template) return
  const link = wholeLink(bucket, rule.backendId, rule.template.replaceAll('{bucket}', bucket.name), state.nextId('import'), state.now())
  area.imports.push(link)
  area.spreads.set(bucket.name, { limits: rule.limits, failure: null, open: link.import_id, held: new Map() })
}

/** A deleted bucket leaves its S3 buckets, not their links. */
export function unlinkBucket(state: SimState, bucket: Bucket) {
  const area = dataArea(state)
  area.imports = area.imports.filter((link) => link.bucket !== bucket.name || link.nodeSlug !== bucket.nodeSlug)
  area.spreads.delete(bucket.name)
}

function linksOf(state: SimState, bucket: Bucket): SimImport[] {
  return dataArea(state).imports
    .filter((link) => link.bucket === bucket.name && link.nodeSlug === bucket.nodeSlug && link.key_prefix === '')
    .sort((left, right) => (left.import_id < right.import_id ? -1 : 1))
}

function backendOf(state: SimState, link: SimImport): SimBackend | undefined {
  return dataArea(state).backends.find((backend) => backend.backend_id === link.backend_id)
}

function storeOf(state: SimState, link: SimImport): string {
  return backendOf(state, link)?.public_config.bucket ?? link.backend_prefix.split('/')[0]!
}

function adminBucket(context: Context): Bucket {
  const { bucket } = bucketAdmin(context)
  if (bucket.tables) refuse(409, 'The bucket is a table bucket.', 'table_bucket')
  return bucket
}

function openCount(state: SimState, bucket: Bucket, spread: BucketSpread): StoredFiles {
  const all = tallyFiles(storedVersions(state, bucket))
  const others = [...spread.held].filter(([id]) => id !== spread.open).map(([, files]) => files)
  return {
    objects: Math.max(0, all.objects - others.reduce((sum, files) => sum + files.objects, 0)),
    bytes: Math.max(0, all.bytes - others.reduce((sum, files) => sum + files.bytes, 0)),
  }
}

const pairs = (limits: BucketLimits, files: StoredFiles) =>
  ([[limits.max_objects, files.objects], [limits.max_bytes, files.bytes]] as const).flatMap(([limit, count]) => (limit ? [[limit, count] as const] : []))

/** Reads the state after a full S3 bucket gave way to an older one with room, else to a new one. */
function openSpread(state: SimState, bucket: Bucket): BucketSpread | null {
  const area = dataArea(state)
  const links = linksOf(state, bucket)
  if (!links.length) return null
  let spread = area.spreads.get(bucket.name)
  if (!spread || !links.some((link) => link.import_id === spread!.open)) {
    spread = { limits: null, failure: null, open: links.at(-1)!.import_id, held: new Map() }
    area.spreads.set(bucket.name, spread)
  }
  const { limits } = spread
  const files = openCount(state, bucket, spread)
  if (!limits || !pairs(limits, files).some(([limit, count]) => count >= limit)) return spread
  spread.held.set(spread.open, files)
  const roomy = links.find((link) => link.import_id !== spread.open && pairs(limits, spread.held.get(link.import_id) ?? { objects: 0, bytes: 0 }).every(([limit, count]) => limit - count >= Math.ceil(limit / 10)))
  if (roomy) {
    spread.open = roomy.import_id
    return spread
  }
  const first = links[0]!
  const base = storeOf(state, first)
  const taken = new Set(links.map((link) => storeOf(state, link)))
  let number = 2
  while (taken.has(`${base}-${number}`)) number++
  const next: SimImport = { ...wholeLink(bucket, first.backend_id, `${base}-${number}`, state.nextId('import'), state.now()), ...(first.schedule ? { schedule: first.schedule } : {}), write_pattern: first.write_pattern }
  area.imports.push(next)
  spread.open = next.import_id
  return spread
}

function blockedReason(state: SimState, links: SimImport[]): string | null {
  if (!links.length) return UNLINKED
  const backend = backendOf(state, links.at(-1)!)
  if (!backend || backend.disabled) return NO_STORAGE
  return backend.kind !== 's3' || backend.public_config.bucket ? FIXED_BUCKET : null
}

function status(context: Context, count: boolean): BucketOverflowResponse {
  const { state } = context
  const bucket = adminBucket(context)
  const spread = openSpread(state, bucket)
  const links = linksOf(state, bucket)
  const blocked = blockedReason(state, links)
  const counted = count || Boolean(spread?.limits)
  return {
    bucket: bucket.name,
    ...(spread?.limits ? { limits: spread.limits } : {}),
    ...(spread?.failure ? { failure: spread.failure } : {}),
    ...(blocked ? { blocked } : {}),
    provider_buckets: links.map((link) => {
      const open = link.import_id === spread?.open
      const files = open ? openCount(state, bucket, spread!) : (spread?.held.get(link.import_id) ?? { objects: 0, bytes: 0 })
      return { import_id: link.import_id, backend_id: link.backend_id, bucket: storeOf(state, link), ...(counted ? files : {}), open }
    }),
  }
}

async function putLimits(context: Context): Promise<Response> {
  const { state } = context
  const bucket = adminBucket(context)
  const limits = checkedLimits(await readJson<BucketLimits>(context))
  const blocked = blockedReason(state, linksOf(state, bucket))
  if (blocked) refuse(400, blocked)
  Object.assign(openSpread(state, bucket)!, { limits, failure: null })
  const answer = status(context, false)
  state.changed()
  return json(answer)
}
