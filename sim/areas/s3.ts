// The S3 endpoint of one node, path style: the operations the portal's S3 code sends.
// Signatures are not checked; the access key names the session, its group and its node.
import { concat } from '../content'
import { linkNewBucket, unlinkBucket } from '../data/spread'
import type { S3Grant, SimState } from '../state'
import type { ObjectVersion } from '../storage'
import type { Bucket, WorldNode } from '../world'

const STREAM_CHUNK = 1024 * 1024

export async function handleS3(state: SimState, node: WorldNode, request: Request, rest: string): Promise<Response> {
  const url = new URL(request.url)
  const grant = grantOf(state, request, url)
  if (grant instanceof Response) return grant
  const [bucketName = '', ...keyParts] = rest.replace(/^\//, '').split('/')
  const key = keyParts.map(decodeURIComponent).join('/')
  const method = request.method
  if (!bucketName) return method === 'GET' ? listBuckets(state, node, grant) : s3Error(405, 'MethodNotAllowed', 'The method is not allowed.')
  const name = decodeURIComponent(bucketName)
  // A member with only the viewer role receives a read-only session.
  const readOnly = state.world.groups.find((group) => group.id === grant.groupId)?.viewers.includes(grant.userId)
  if (readOnly && method !== 'GET' && method !== 'HEAD') return s3Error(403, 'AccessDenied', 'Access denied.')
  if (method === 'PUT' && !key && !url.searchParams.has('cors')) return createBucket(state, node, grant, name)
  const bucket = state.world.buckets.find((entry) => entry.name === name)
  if (!bucket) return s3Error(404, 'NoSuchBucket', 'The bucket does not exist.')
  if (bucket.nodeSlug !== node.slug) {
    state.misdirected.push({ path: url.pathname, node: node.slug, owner: bucket.nodeSlug })
    return s3Error(404, 'NoSuchBucket', 'The bucket is held by another node.')
  }
  if (bucket.groupId !== grant.groupId) return s3Error(403, 'AccessDenied', 'Access denied.')
  if (!key) return bucketOperation(state, bucket, grant, request, url)
  return objectOperation(state, bucket, grant, request, url, key)
}

function grantOf(state: SimState, request: Request, url: URL): S3Grant | Response {
  const header = request.headers.get('Authorization') ?? ''
  const credential = /Credential=([^/,\s]+)/.exec(header)?.[1] ?? url.searchParams.get('X-Amz-Credential')?.split('/')[0]
  if (!credential) return s3Error(403, 'AccessDenied', 'Anonymous access is not simulated.')
  const grant = state.s3.get(credential)
  if (!grant) return s3Error(403, 'InvalidAccessKeyId', 'The access key does not exist.')
  if (grant.expiresAtMs <= state.now()) return s3Error(400, 'ExpiredToken', 'The session has expired.')
  return grant
}

function listBuckets(state: SimState, node: WorldNode, grant: S3Grant): Response {
  const buckets = state.world.buckets.filter((bucket) => bucket.groupId === grant.groupId && bucket.nodeSlug === node.slug)
  const items = buckets.map((bucket) => `<Bucket><Name>${xml(bucket.name)}</Name><CreationDate>${iso(bucket.createdAtMs)}</CreationDate></Bucket>`).join('')
  return xmlResponse(`<ListAllMyBucketsResult><Owner><ID>${xml(grant.userId)}</ID></Owner><Buckets>${items}</Buckets></ListAllMyBucketsResult>`)
}

function createBucket(state: SimState, node: WorldNode, grant: S3Grant, name: string): Response {
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name)) return s3Error(400, 'InvalidBucketName', 'The bucket name is not valid.')
  if (state.world.buckets.some((bucket) => bucket.name === name)) return s3Error(409, 'BucketAlreadyExists', 'The bucket name is taken.')
  const bucket: Bucket = { name, groupId: grant.groupId, nodeSlug: node.slug, createdAtMs: state.now(), fileCount: 0 }
  state.world.buckets.push(bucket)
  state.store.dropBucket(name)
  linkNewBucket(state, bucket)
  state.changed()
  return new Response(null, { status: 200, headers: { Location: `/${name}` } })
}

async function bucketOperation(state: SimState, bucket: Bucket, grant: S3Grant, request: Request, url: URL): Promise<Response> {
  const query = url.searchParams
  const method = request.method
  if (method === 'HEAD') return new Response(null, { status: 200 })
  if (query.has('cors')) {
    if (method === 'PUT') return new Response(null, { status: 200 })
    return xmlResponse('<CORSConfiguration><CORSRule><AllowedOrigin>*</AllowedOrigin><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod></CORSRule></CORSConfiguration>')
  }
  if (method === 'DELETE') {
    if (state.store.liveCount(bucket).objects) return s3Error(409, 'BucketNotEmpty', 'The bucket is not empty.')
    state.world.buckets = state.world.buckets.filter((entry) => entry !== bucket)
    unlinkBucket(state, bucket)
    state.changed()
    return new Response(null, { status: 204 })
  }
  if (method === 'POST' && query.has('delete')) return deleteObjects(state, bucket, grant, await request.text())
  if (method === 'GET' && query.has('versions')) return listVersions(state, bucket, query)
  if (method === 'GET') return listObjects(state, bucket, query)
  return s3Error(405, 'MethodNotAllowed', 'The method is not allowed.')
}

function listObjects(state: SimState, bucket: Bucket, query: URLSearchParams): Response {
  const prefix = query.get('prefix') ?? ''
  const delimiter = query.get('delimiter') ?? ''
  const limit = Math.min(1000, Number(query.get('max-keys')) || 1000)
  const token = query.get('continuation-token')
  const after = token ? decodeURIComponent(token) : (query.get('start-after') ?? '')
  const page = state.store.list(bucket, prefix, delimiter, after, limit)
  const contents = page.objects.map((entry) => `<Contents><Key>${xml(entry.key)}</Key><LastModified>${iso(entry.lastModifiedMs)}</LastModified><ETag>${xml(entry.etag)}</ETag><Size>${entry.size}</Size><StorageClass>STANDARD</StorageClass></Contents>`).join('')
  const prefixes = page.prefixes.map((entry) => `<CommonPrefixes><Prefix>${xml(entry)}</Prefix></CommonPrefixes>`).join('')
  const next = page.truncated && page.nextToken ? `<NextContinuationToken>${xml(encodeURIComponent(page.nextToken))}</NextContinuationToken>` : ''
  return xmlResponse(`<ListBucketResult><Name>${xml(bucket.name)}</Name><Prefix>${xml(prefix)}</Prefix>${delimiter ? `<Delimiter>${xml(delimiter)}</Delimiter>` : ''}<KeyCount>${page.objects.length + page.prefixes.length}</KeyCount><MaxKeys>${limit}</MaxKeys><IsTruncated>${page.truncated}</IsTruncated>${token ? `<ContinuationToken>${xml(token)}</ContinuationToken>` : ''}${next}${contents}${prefixes}</ListBucketResult>`)
}

function listVersions(state: SimState, bucket: Bucket, query: URLSearchParams): Response {
  const prefix = query.get('prefix') ?? ''
  const delimiter = query.get('delimiter') ?? ''
  const limit = Math.min(1000, Number(query.get('max-keys')) || 1000)
  const keyMarker = query.get('key-marker') ?? ''
  const versionMarker = query.get('version-id-marker') ?? ''
  let all = state.store.listVersions(bucket, prefix)
  const prefixes = new Set<string>()
  if (delimiter) {
    all = all.filter((entry) => {
      const cut = entry.key.slice(prefix.length).indexOf(delimiter)
      if (cut >= 0) prefixes.add(entry.key.slice(0, prefix.length + cut + delimiter.length))
      return cut < 0
    })
  }
  let start = 0
  if (keyMarker) {
    const marked = all.findIndex((entry) => entry.key === keyMarker && (!versionMarker || entry.versionId === versionMarker))
    start = marked >= 0 ? marked + 1 : all.findIndex((entry) => entry.key > keyMarker)
    if (start < 0) start = all.length
  }
  const page = all.slice(start, start + limit)
  const truncated = start + limit < all.length
  const heads = new Set<string>()
  const rows = page.map((entry) => {
    const latest = state.store.head(bucket, entry.key)?.versionId === entry.versionId
    heads.add(entry.key)
    const common = `<Key>${xml(entry.key)}</Key><VersionId>${entry.versionId}</VersionId><IsLatest>${latest}</IsLatest><LastModified>${iso(entry.lastModifiedMs)}</LastModified>`
    return entry.deleteMarker ? `<DeleteMarker>${common}</DeleteMarker>` : `<Version>${common}<ETag>${xml(entry.etag)}</ETag><Size>${entry.size}</Size><StorageClass>STANDARD</StorageClass></Version>`
  }).join('')
  const last = page.at(-1)
  const next = truncated && last ? `<NextKeyMarker>${xml(last.key)}</NextKeyMarker><NextVersionIdMarker>${last.versionId}</NextVersionIdMarker>` : ''
  const common = [...prefixes].map((entry) => `<CommonPrefixes><Prefix>${xml(entry)}</Prefix></CommonPrefixes>`).join('')
  return xmlResponse(`<ListVersionsResult><Name>${xml(bucket.name)}</Name><Prefix>${xml(prefix)}</Prefix><MaxKeys>${limit}</MaxKeys><IsTruncated>${truncated}</IsTruncated>${next}${rows}${start === 0 ? common : ''}</ListVersionsResult>`)
}

function deleteObjects(state: SimState, bucket: Bucket, grant: S3Grant, body: string): Response {
  const entries = [...body.matchAll(/<Object>([\s\S]*?)<\/Object>/g)].map((match) => ({
    key: unxml(/<Key>([\s\S]*?)<\/Key>/.exec(match[1]!)?.[1] ?? ''),
    versionId: /<VersionId>([\s\S]*?)<\/VersionId>/.exec(match[1]!)?.[1] ?? null,
  }))
  const deleted = entries.map((entry) => {
    if (entry.versionId) state.store.removeVersion(bucket, entry.key, entry.versionId)
    else state.store.remove(bucket, entry.key, grant.userId)
    return `<Deleted><Key>${xml(entry.key)}</Key>${entry.versionId ? `<VersionId>${entry.versionId}</VersionId>` : ''}</Deleted>`
  })
  state.changed()
  return xmlResponse(`<DeleteResult>${deleted.join('')}</DeleteResult>`)
}

async function objectOperation(state: SimState, bucket: Bucket, grant: S3Grant, request: Request, url: URL, key: string): Promise<Response> {
  const query = url.searchParams
  const method = request.method
  const uploadId = query.get('uploadId')
  if (method === 'POST' && query.has('uploads')) {
    const id = state.store.startUpload(bucket, key, request.headers.get('Content-Type') ?? 'application/octet-stream', grant.userId)
    return xmlResponse(`<InitiateMultipartUploadResult><Bucket>${xml(bucket.name)}</Bucket><Key>${xml(key)}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`)
  }
  if (uploadId) return multipart(state, bucket, grant, request, query, key, uploadId)
  if (method === 'PUT' && request.headers.has('x-amz-copy-source')) return copyObject(state, bucket, grant, request, key)
  if (method === 'PUT') {
    const body = await readBody(request)
    const version = state.store.put(bucket, key, body, request.headers.get('Content-Type') ?? 'application/octet-stream', grant.userId, metadataOf(request))
    uploaded(state, bucket, grant, key)
    return new Response(null, { status: 200, headers: { ETag: version.etag, 'x-amz-version-id': version.versionId } })
  }
  if (method === 'DELETE') {
    const versionId = query.get('versionId')
    if (versionId) {
      state.store.removeVersion(bucket, key, versionId)
      state.changed()
      return new Response(null, { status: 204, headers: { 'x-amz-version-id': versionId } })
    }
    const marker = state.store.remove(bucket, key, grant.userId)
    state.changed()
    return new Response(null, { status: 204, headers: marker ? { 'x-amz-delete-marker': 'true', 'x-amz-version-id': marker.versionId } : {} })
  }
  const version = state.store.head(bucket, key, query.get('versionId'))
  if (!version) return s3Error(404, 'NoSuchKey', 'The key does not exist.', method === 'HEAD')
  if (version.deleteMarker) {
    const marked = new Headers({ 'x-amz-delete-marker': 'true', 'x-amz-version-id': version.versionId })
    if (query.get('versionId')) return new Response(null, { status: 405, headers: marked })
    return new Response(method === 'HEAD' ? null : errorXml('NoSuchKey', 'The key does not exist.'), { status: 404, headers: marked })
  }
  if (method === 'HEAD' || method === 'GET') return readObject(state, version, request, query)
  return s3Error(405, 'MethodNotAllowed', 'The method is not allowed.')
}

function readObject(state: SimState, version: ObjectVersion, request: Request, query: URLSearchParams): Response {
  const headers = new Headers({
    'Content-Type': version.contentType,
    ETag: version.etag,
    'Last-Modified': new Date(version.lastModifiedMs).toUTCString(),
    'Accept-Ranges': 'bytes',
    'x-amz-version-id': version.versionId,
  })
  for (const [name, value] of Object.entries(version.metadata)) headers.set(`x-amz-meta-${name}`, value)
  const disposition = query.get('response-content-disposition')
  if (disposition) headers.set('Content-Disposition', disposition)
  let start = 0
  let end = version.size
  let status = 200
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') ?? '')
  if (range) {
    if (range[1]) {
      start = Number(range[1])
      end = range[2] ? Math.min(version.size, Number(range[2]) + 1) : version.size
    } else {
      start = Math.max(0, version.size - Number(range[2]))
    }
    if (start >= version.size && version.size > 0) {
      return new Response(errorXml('InvalidRange', 'The range is not satisfiable.'), { status: 416, headers: { 'Content-Range': `bytes */${version.size}` } })
    }
    status = 206
    headers.set('Content-Range', `bytes ${start}-${Math.max(start, end - 1)}/${version.size}`)
  }
  headers.set('Content-Length', String(end - start))
  if (request.method === 'HEAD') return new Response(null, { status, headers })
  let at = start
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      if (at >= end) return controller.close()
      const next = Math.min(end, at + STREAM_CHUNK)
      controller.enqueue(state.store.read(version, at, next))
      at = next
    },
  })
  return new Response(body, { status, headers })
}

async function copyObject(state: SimState, bucket: Bucket, grant: S3Grant, request: Request, key: string): Promise<Response> {
  const source = decodeURIComponent(request.headers.get('x-amz-copy-source') ?? '').replace(/^\//, '')
  const [path, versionPart] = source.split('?versionId=')
  const [sourceBucketName = '', ...sourceKey] = (path ?? '').split('/')
  const sourceBucket = state.world.buckets.find((entry) => entry.name === sourceBucketName)
  if (!sourceBucket || sourceBucket.nodeSlug !== bucket.nodeSlug) return s3Error(404, 'NoSuchBucket', 'The source bucket does not exist here.')
  if (sourceBucket.groupId !== grant.groupId) return s3Error(403, 'AccessDenied', 'Access denied.')
  const from = state.store.head(sourceBucket, sourceKey.join('/'), versionPart)
  if (!from || from.deleteMarker) return s3Error(404, 'NoSuchKey', 'The source key does not exist.')
  const copied = state.store.copy(from, bucket, key, grant.userId)
  state.changed()
  return xmlResponse(`<CopyObjectResult><LastModified>${iso(copied.lastModifiedMs)}</LastModified><ETag>${xml(copied.etag)}</ETag></CopyObjectResult>`, 200, { 'x-amz-version-id': copied.versionId })
}

async function multipart(state: SimState, bucket: Bucket, grant: S3Grant, request: Request, query: URLSearchParams, key: string, uploadId: string): Promise<Response> {
  const upload = state.store.upload(uploadId)
  if (!upload || upload.bucket !== bucket.name || upload.key !== key) return s3Error(404, 'NoSuchUpload', 'The upload does not exist.')
  const method = request.method
  if (method === 'PUT') {
    const etag = state.store.addPart(uploadId, Number(query.get('partNumber')), await readBody(request))
    return new Response(null, { status: 200, headers: { ETag: etag ?? '' } })
  }
  if (method === 'DELETE') {
    state.store.abortUpload(uploadId)
    return new Response(null, { status: 204 })
  }
  if (method === 'GET') {
    const parts = [...upload.parts.entries()].sort(([left], [right]) => left - right)
      .map(([number, part]) => `<Part><PartNumber>${number}</PartNumber><ETag>${xml(part.etag)}</ETag><Size>${part.body.length}</Size></Part>`).join('')
    return xmlResponse(`<ListPartsResult><Bucket>${xml(bucket.name)}</Bucket><Key>${xml(key)}</Key><UploadId>${uploadId}</UploadId><IsTruncated>false</IsTruncated>${parts}</ListPartsResult>`)
  }
  const numbers = [...(await request.text()).matchAll(/<PartNumber>(\d+)<\/PartNumber>/g)].map((match) => Number(match[1]))
  const version = state.store.finishUpload(bucket, uploadId, numbers)
  if (!version) return s3Error(400, 'InvalidPart', 'A part is missing.')
  uploaded(state, bucket, grant, key)
  return xmlResponse(`<CompleteMultipartUploadResult><Bucket>${xml(bucket.name)}</Bucket><Key>${xml(key)}</Key><ETag>${xml(version.etag)}</ETag></CompleteMultipartUploadResult>`, 200, { 'x-amz-version-id': version.versionId })
}

// A watch on the upload's path tells its owner, as the node's data_uploaded watches do.
function uploaded(state: SimState, bucket: Bucket, grant: S3Grant, key: string) {
  const path = `s3/${bucket.groupId}/${state.node(bucket.nodeSlug).id}/${bucket.name}/${key}`
  for (const watch of state.watches.values()) {
    if (!watch.events.includes('data_uploaded') || !path.startsWith(watch.path_prefix)) continue
    state.notify({ userId: watch.userId, kind: 'data_uploaded', category: 'data', groupId: bucket.groupId, bucket: bucket.name, key, actorUserId: grant.userId })
  }
  state.changed()
}

function metadataOf(request: Request): Record<string, string> {
  const metadata: Record<string, string> = {}
  request.headers.forEach((value, name) => {
    if (name.startsWith('x-amz-meta-')) metadata[name.slice(11)] = value
  })
  return metadata
}

// The SDK may send a streaming body in aws-chunked framing; its chunks are joined here.
async function readBody(request: Request): Promise<Uint8Array> {
  const raw = new Uint8Array(await request.arrayBuffer())
  const encoding = request.headers.get('Content-Encoding') ?? ''
  const hash = request.headers.get('x-amz-content-sha256') ?? ''
  if (!encoding.includes('aws-chunked') && !hash.startsWith('STREAMING-')) return raw
  const parts: Uint8Array[] = []
  let at = 0
  while (at < raw.length) {
    let lineEnd = at
    while (lineEnd < raw.length - 1 && !(raw[lineEnd] === 13 && raw[lineEnd + 1] === 10)) lineEnd++
    const size = parseInt(new TextDecoder().decode(raw.subarray(at, lineEnd)).split(';')[0]!, 16)
    if (!size) break
    parts.push(raw.subarray(lineEnd + 2, lineEnd + 2 + size))
    at = lineEnd + 2 + size + 2
  }
  return concat(parts)
}

function s3Error(status: number, code: string, message: string, headOnly = false): Response {
  return new Response(headOnly ? null : errorXml(code, message), { status, headers: { 'Content-Type': 'application/xml' } })
}

function errorXml(code: string, message: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${xml(message)}</Message></Error>`
}

function xmlResponse(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>${body.replace(/^<(\w+)/, '<$1 xmlns="http://s3.amazonaws.com/doc/2006-03-01/"')}`, { status, headers: { 'Content-Type': 'application/xml', ...headers } })
}

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

function xml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function unxml(text: string): string {
  return text.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&')
}
