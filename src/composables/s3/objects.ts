import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
  UploadPartCommand,
  type CompleteMultipartUploadCommandInput,
  type Part,
  type S3Client,
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import {
  deletedEntries,
  folderVersions,
  keyVersions,
  sortVersions,
  type DeletedObjectEntry,
  type ObjectVersionEntry,
} from '@/lib/objectVersions'
import { toHex } from '@/lib/federation/descriptor'
import { drsDownloadHref, isDrsReference } from '@/lib/tes'
import { useAruna } from '../useAruna'
import { activeGroupId } from '../useGroupSelection'
import { client } from './client'
import { resolveObjectUrl } from './endpoints'
import { BUCKET_LOCKED_HEADER, isS3AuthError, isS3NetworkError, PURGE_IN_PROGRESS_MESSAGE } from './errors'
import { activeSession, contextMismatch, hasActiveKey, referenceForNode, type S3SessionReference } from './session'

export interface ObjectEntry {
  key: string
  name: string
  size?: number
  lastModified?: Date
  etag?: string
}

export interface FolderEntry {
  prefix: string
  name: string
}

export interface ObjectPage {
  objects: ObjectEntry[]
  folders: FolderEntry[]
  nextToken?: string
  /** Entries of the page that are no row, such as the folder's own marker. */
  skipped?: number
  /** Key ranges a copy listed while their coordinator could not answer; they may be behind. */
  staleRanges?: string[]
}

/** The header a node marks an answer with when copies answered for some key ranges. */
const STALE_HEADER = 'x-aruna-stale'

export interface ObjectHead {
  size?: number
  contentType?: string
  etag?: string
  lastModified?: Date
  /** The version this HEAD resolved to; versioning is always on. */
  versionId?: string
  /** User metadata; the SDK strips the x-amz-meta- prefix from the keys. */
  metadata: Record<string, string>
}

export interface UploadHandle {
  promise: Promise<void>
  abort: () => Promise<void>
  /** The multipart upload a failed attempt kept on the node for `resumeUpload`. */
  uploadId: () => string | null
  /** Whether this attempt sent a completion, which the node may have finished. */
  completionSent: () => boolean
}

export interface DeletePrefixResult {
  deleted: number
  errors: { key: string; message: string }[]
}

const { authToken, apiBaseUrl, currentUser, myGroups } = useAruna()

// Small generated artifacts (profile mode/schema/html): a single PutObject,
// no multipart machinery. `base` is the ETag the text replaces, null for a key that
// must be free; the node refuses the write with 412 when something else is there.
export async function putTextObject(
  bucket: string,
  key: string,
  text: string,
  contentType: string,
  nodeId?: string | null,
  reference?: S3SessionReference,
  base?: string | null,
): Promise<{ versionId: string | null; etag?: string }> {
  const response = await client(nodeId, reference).send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: new TextEncoder().encode(text),
      ContentType: contentType,
      IfMatch: base ? `"${base}"` : undefined,
      IfNoneMatch: base === null ? '*' : undefined,
    }),
  )
  return { versionId: response.VersionId ?? null, etag: response.ETag?.replaceAll('"', '') }
}

// `nameStart` narrows the folder to names that start with it; names stay
// relative to the folder. `maxKeys` counts folders and files together.
export async function listObjects(
  bucket: string,
  prefix: string,
  token?: string,
  nodeId?: string | null,
  options: { nameStart?: string; maxKeys?: number; reference?: S3SessionReference } = {},
): Promise<ObjectPage> {
  const command = new ListObjectsV2Command({
    Bucket: bucket,
    Prefix: `${prefix}${options.nameStart ?? ''}` || undefined,
    Delimiter: '/',
    ContinuationToken: token,
    MaxKeys: options.maxKeys ?? 200,
  })
  // The SDK drops headers it does not know, so the stale mark is read from the raw answer.
  let stale = ''
  command.middlewareStack.add(
    (next) => async (args) => {
      const result = await next(args)
      stale = (result.response as { headers?: Record<string, string> }).headers?.[STALE_HEADER] ?? ''
      return result
    },
    { step: 'deserialize' },
  )
  const response = await client(nodeId, options.reference).send(command)
  const folders = (response.CommonPrefixes ?? [])
    .filter((entry) => entry.Prefix)
    .map((entry) => {
      const full = entry.Prefix as string
      return { prefix: full, name: full.slice(prefix.length).replace(/\/$/, '') }
    })
  const objects = (response.Contents ?? [])
    .filter((entry) => entry.Key && entry.Key !== prefix)
    .map((entry) => ({
      key: entry.Key as string,
      name: (entry.Key as string).slice(prefix.length),
      size: entry.Size,
      lastModified: entry.LastModified,
      etag: entry.ETag?.replaceAll('"', ''),
    }))
  return {
    objects,
    folders,
    skipped: (response.Contents ?? []).length - objects.length,
    nextToken: response.IsTruncated ? response.NextContinuationToken : undefined,
    staleRanges: stale ? stale.split(',').map((part) => part.trim().replace(/^range=/, '')) : undefined,
  }
}

// Flat (no-delimiter) walk of everything under a prefix, for folder-level
// staging. Returns at most `max` objects plus a truncation marker so callers
// can refuse oversized folders instead of silently dropping files. A move asks
// for the folder markers too, so empty folders travel with it.
export async function listObjectsRecursive(
  bucket: string,
  prefix: string,
  max: number,
  nodeId?: string | null,
  options: { markers?: boolean; reference?: S3SessionReference } = {},
): Promise<{ objects: ObjectEntry[]; truncated: boolean }> {
  const objects: ObjectEntry[] = []
  let token: string | undefined
  for (;;) {
    const response = await client(nodeId, options.reference).send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix || undefined,
        ContinuationToken: token,
        MaxKeys: Math.min(1000, max + 1 - objects.length),
      }),
    )
    for (const entry of response.Contents ?? []) {
      // Zero-byte folder markers are plumbing, not stageable files.
      if (!entry.Key || (entry.Key.endsWith('/') && !options.markers)) continue
      if (objects.length === max) return { objects, truncated: true }
      objects.push({
        key: entry.Key,
        name: entry.Key.slice(prefix.length),
        size: entry.Size,
        lastModified: entry.LastModified,
        etag: entry.ETag?.replaceAll('"', ''),
      })
    }
    if (!response.IsTruncated || !response.NextContinuationToken) return { objects, truncated: false }
    token = response.NextContinuationToken
  }
}

// Files larger than one part are uploaded via S3 multipart with parallel
// parts; abort() tells the node to drop the parts already written.
export const UPLOAD_PART_SIZE = 16 * 1024 * 1024
const UPLOAD_CONCURRENCY = 3
const MAX_UPLOAD_PARTS = 10_000
const MIB = 1024 * 1024

/** Parts grow in whole MiB above the default so any file fits the S3 limit of 10,000 parts. */
export function uploadPartSize(bytes: number): number {
  return Math.max(UPLOAD_PART_SIZE, Math.ceil(bytes / MAX_UPLOAD_PARTS / MIB) * MIB)
}

// Hashing a multi-GB object after its parts are assembled keeps the node busy for minutes,
// and a proxy in between may drop the connection first. A repeated completion only joins
// the running one, so it is repeated for as long as the node lets a completion run.
const COMPLETION_WINDOW_MS = 2 * 60 * 60 * 1000
const COMPLETION_BACKOFF_MS = 2000
const COMPLETION_BACKOFF_CAP_MS = 30 * 1000

// One failed part makes lib-storage abort the whole upload, so a transient
// part failure is repeated first. A part number may be uploaded again safely.
const PART_ATTEMPTS = 4
const PART_BACKOFF_MS = 2000

// Faults that a repeated completion can never clear. Everything else is judged
// by transport: a lost request, a timeout or a 5xx may be repeated, a 4xx not.
const TERMINAL_COMPLETION_CODES = new Set([
  'AbortError',
  'EntityTooSmall',
  'InvalidPart',
  'InvalidPartOrder',
  'MalformedXML',
  'NoSuchBucket',
  'NoSuchKey',
  'NoSuchUpload',
])

// The node answers a completion that is already running with OperationAborted,
// and a retry then joins it or returns the finished object.
function retryableCompletion(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const error = err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } }
  const code = error.Code ?? error.name
  if (code && TERMINAL_COMPLETION_CODES.has(code)) return false
  if (code === 'OperationAborted') return true
  if (isS3AuthError(err)) return false
  const status = error.$metadata?.httpStatusCode
  // A 2xx body that could not be read, such as a cut-off keepalive, leaves the outcome unknown.
  if (status !== undefined && status < 300) return !error.Code
  if (status !== undefined) return status >= 500
  return isS3NetworkError(err) || code === 'TimeoutError'
}

interface CompletionRecorder {
  client: S3Client
  completion: () => CompleteMultipartUploadCommandInput | null
  uploadId: () => string | null
  /** Aborts the kept multipart upload, if any, so its parts leave the node. */
  discard: () => Promise<void>
}

// lib-storage sends every request through the client, so wrapping send()
// captures the upload id and the completion it assembled without reading its internals.
function recordCompletion(
  s3: S3Client,
  canceled: { value: boolean },
  target: { Bucket: string; Key: string },
  initialUploadId: string | null = null,
): CompletionRecorder {
  let completion: CompleteMultipartUploadCommandInput | null = null
  let uploadId = initialUploadId
  const send = s3.send.bind(s3) as unknown as (command: unknown) => Promise<unknown>
  const recorded = new Proxy(s3, {
    get(target, property) {
      if (property !== 'send') return Reflect.get(target, property)
      return (command: unknown) => {
        if (command instanceof CompleteMultipartUploadCommand) completion = command.input
        if (command instanceof UploadPartCommand) {
          return signPayload(command).then(() => sendPart(send, command, canceled))
        }
        if (command instanceof CreateMultipartUploadCommand) {
          return send(command).then((created) => {
            uploadId = (created as { UploadId?: string }).UploadId ?? null
            return created
          })
        }
        return send(command)
      }
    },
  })
  return {
    client: recorded,
    completion: () => completion,
    uploadId: () => uploadId,
    discard: async () => {
      const kept = uploadId
      uploadId = null
      if (kept) await abortMultipart(recorded, { ...target, UploadId: kept })
    },
  }
}

// Before signing, the SDK hashes a part of 8 MiB or more in plain JavaScript on the main thread,
// which freezes the page. WebCrypto hashes it off that thread, and the signer takes this digest.
const PAYLOAD_HASH = 'arunaPayloadHash'
async function signPayload(command: UploadPartCommand): Promise<void> {
  const body = command.input.Body
  const subtle = globalThis.crypto?.subtle
  if (!subtle || !ArrayBuffer.isView(body)) return
  const hash = toHex(new Uint8Array(await subtle.digest('SHA-256', body as Uint8Array<ArrayBuffer>)))
  command.middlewareStack.add(
    (next) => (args) => {
      const request = args.request as { headers?: Record<string, string> } | undefined
      if (request?.headers) request.headers['x-amz-content-sha256'] = hash
      return next(args)
    },
    { step: 'build', name: PAYLOAD_HASH, override: true },
  )
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// A part is judged by the same transport rules as a completion.
async function sendPart(
  send: (command: unknown) => Promise<unknown>,
  command: UploadPartCommand,
  canceled: { value: boolean },
): Promise<unknown> {
  let delay = PART_BACKOFF_MS
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await send(command)
    } catch (err) {
      if (attempt >= PART_ATTEMPTS || canceled.value || !retryableCompletion(err)) throw err
      await pause(delay)
      if (canceled.value) throw err
      delay *= 2
    }
  }
}

// Best effort: the original failure is what the caller must see, and a node
// that already forgot the upload answers NoSuchUpload.
async function abortMultipart(
  s3: S3Client,
  completion: CompleteMultipartUploadCommandInput,
): Promise<void> {
  try {
    await s3.send(
      new AbortMultipartUploadCommand({
        Bucket: completion.Bucket,
        Key: completion.Key,
        UploadId: completion.UploadId,
      }),
    )
  } catch {
    return
  }
}

async function retryCompletion(
  s3: S3Client,
  completion: CompleteMultipartUploadCommandInput,
  first: unknown,
  canceled: { value: boolean },
  onRetry?: (attempt: number, error: unknown) => void,
): Promise<void> {
  const deadline = Date.now() + COMPLETION_WINDOW_MS
  let failure = first
  let delay = COMPLETION_BACKOFF_MS
  let attempt = 1
  while (retryableCompletion(failure) && !canceled.value && Date.now() + delay <= deadline) {
    attempt += 1
    onRetry?.(attempt, failure)
    await pause(delay)
    if (canceled.value) break
    try {
      const result = await s3.send(new CompleteMultipartUploadCommand(completion))
      if (result.ETag) return
      failure = missingResult()
    } catch (err) {
      failure = err
    }
    delay = Math.min(delay * 2, COMPLETION_BACKOFF_CAP_MS)
  }
  throw failure
}

// A 200 without a completion result, such as a proxy page, proves nothing; repeating joins the node.
function missingResult(): Error {
  return Object.assign(new Error('The node answered the completion without a result.'), {
    $metadata: { httpStatusCode: 200 },
  })
}

async function settleCompletion(
  recorder: CompletionRecorder,
  completion: CompleteMultipartUploadCommandInput,
  first: unknown,
  canceled: { value: boolean },
  resumable: boolean,
  onRetry?: (attempt: number, error: unknown) => void,
): Promise<void> {
  try {
    await retryCompletion(recorder.client, completion, first, canceled, onRetry)
  } catch (exhausted) {
    // Only a permanent failure justifies dropping the parts: a completion the
    // node may still be running has to outlive the retry window. A refused session ends
    // only this attempt: a resumable upload completes its stored parts with the next one.
    const kept = retryableCompletion(exhausted) || (resumable && isS3AuthError(exhausted))
    if (!canceled.value && !kept) await recorder.discard()
    throw exhausted
  }
}

async function finishUpload(
  upload: Upload,
  recorder: CompletionRecorder,
  canceled: { value: boolean },
  resumable: boolean,
  onRetry?: (attempt: number, error: unknown) => void,
): Promise<void> {
  let failure: unknown
  try {
    const result = await upload.done()
    const completion = recorder.completion()
    if (!completion || (result as { ETag?: string }).ETag) return
    failure = missingResult()
  } catch (err) {
    // A canceled upload was aborted by the handle.
    if (canceled.value) throw err
    if (!recorder.completion()) {
      // A part failed after its own retries; only a resumable upload keeps the stored parts.
      if (!resumable) await recorder.discard()
      throw err
    }
    failure = err
  }
  const completion = recorder.completion()
  if (completion) await settleCompletion(recorder, completion, failure, canceled, resumable, onRetry)
}

export function uploadObject(
  bucket: string,
  key: string,
  file: File,
  onProgress?: (loaded: number, total: number) => void,
  nodeId?: string | null,
  sessionReference?: S3SessionReference,
  onCompletionRetry?: (attempt: number, error: unknown) => void,
  resumable = false,
): UploadHandle {
  const canceled = { value: false }
  const recorder = recordCompletion(client(nodeId, sessionReference), canceled, {
    Bucket: bucket,
    Key: key,
  })
  const upload = new Upload({
    client: recorder.client,
    params: {
      Bucket: bucket,
      Key: key,
      Body: file,
      ContentType: file.type || 'application/octet-stream',
    },
    partSize: uploadPartSize(file.size),
    queueSize: UPLOAD_CONCURRENCY,
    // The recorder owns the parts: it keeps them for a resume or discards them.
    leavePartsOnError: true,
  })
  if (onProgress) {
    upload.on('httpUploadProgress', (progress) => {
      onProgress(progress.loaded ?? 0, progress.total ?? file.size)
    })
  }
  return {
    promise: finishUpload(upload, recorder, canceled, resumable, onCompletionRetry),
    abort: async () => {
      canceled.value = true
      await upload.abort()
      await recorder.discard()
    },
    uploadId: recorder.uploadId,
    completionSent: () => recorder.completion() !== null,
  }
}

async function storedParts(
  s3: S3Client,
  target: { Bucket: string; Key: string; UploadId: string },
): Promise<Map<number, Part>> {
  const parts = new Map<number, Part>()
  let marker: string | undefined
  for (;;) {
    const page = await s3.send(new ListPartsCommand({ ...target, PartNumberMarker: marker }))
    for (const part of page.Parts ?? []) if (part.PartNumber) parts.set(part.PartNumber, part)
    if (!page.IsTruncated || !page.NextPartNumberMarker) return parts
    marker = page.NextPartNumberMarker
  }
}

/**
 * Continues a multipart upload a failed attempt kept on the node. Stored parts of the expected
 * size are reused and only the missing ones are sent. NoSuchUpload means the node dropped it.
 */
export function resumeUpload(
  bucket: string,
  key: string,
  file: File,
  uploadId: string,
  onProgress?: (loaded: number, total: number) => void,
  nodeId?: string | null,
  sessionReference?: S3SessionReference,
  onCompletionRetry?: (attempt: number, error: unknown) => void,
): UploadHandle {
  const canceled = { value: false }
  const target = { Bucket: bucket, Key: key, UploadId: uploadId }
  const recorder = recordCompletion(client(nodeId, sessionReference), canceled, target, uploadId)
  const run = async () => {
    const partSize = uploadPartSize(file.size)
    const count = Math.max(1, Math.ceil(file.size / partSize))
    const stop = () => {
      if (canceled.value) throw new DOMException('The upload was canceled.', 'AbortError')
    }
    const stored = await storedParts(recorder.client, target)
    stop()
    const etags = new Map<number, string>()
    const missing: number[] = []
    let loaded = 0
    for (let number = 1; number <= count; number += 1) {
      const size = Math.min(partSize, file.size - (number - 1) * partSize)
      const part = stored.get(number)
      if (part?.ETag && part.Size === size) {
        etags.set(number, part.ETag)
        loaded += size
      } else {
        missing.push(number)
      }
    }
    onProgress?.(loaded, file.size)
    let failed = false
    const worker = async () => {
      try {
        for (let number = missing.shift(); number !== undefined && !failed; number = missing.shift()) {
          stop()
          const start = (number - 1) * partSize
          const body = file.slice(start, Math.min(start + partSize, file.size))
          const sent = await recorder.client.send(
            new UploadPartCommand({ ...target, PartNumber: number, Body: body }),
          )
          if (!sent.ETag) throw new Error(`The node returned no ETag for part ${number}.`)
          etags.set(number, sent.ETag)
          loaded += body.size
          onProgress?.(loaded, file.size)
        }
      } catch (err) {
        failed = true
        throw err
      }
    }
    // One failed part stops the others from starting more; the attempt ends once all have settled.
    const settled = await Promise.allSettled(Array.from({ length: UPLOAD_CONCURRENCY }, worker))
    const rejected = settled.find((result) => result.status === 'rejected')
    if (rejected) throw rejected.reason
    stop()
    const completion: CompleteMultipartUploadCommandInput = {
      ...target,
      MultipartUpload: {
        Parts: [...etags]
          .sort(([left], [right]) => left - right)
          .map(([PartNumber, ETag]) => ({ PartNumber, ETag })),
      },
    }
    let failure: unknown
    try {
      const result = await recorder.client.send(new CompleteMultipartUploadCommand(completion))
      if (result.ETag) return
      failure = missingResult()
    } catch (err) {
      if (canceled.value) throw err
      failure = err
    }
    await settleCompletion(recorder, completion, failure, canceled, true, onCompletionRetry)
  }
  return {
    promise: run(),
    abort: async () => {
      canceled.value = true
      await recorder.discard()
    },
    uploadId: recorder.uploadId,
    completionSent: () => recorder.completion() !== null,
  }
}

/** Drops a multipart upload a failed attempt kept, so its parts leave the node. */
export async function discardUpload(
  bucket: string,
  key: string,
  uploadId: string,
  nodeId?: string | null,
  sessionReference?: S3SessionReference,
): Promise<void> {
  await abortMultipart(client(nodeId, sessionReference), {
    Bucket: bucket,
    Key: key,
    UploadId: uploadId,
  })
}

// S3 folder convention: a zero-byte object whose key ends in '/'.
export async function createFolder(
  bucket: string,
  prefix: string,
  name: string,
  nodeId?: string | null,
  reference?: S3SessionReference,
): Promise<void> {
  await client(nodeId, reference).send(
    new PutObjectCommand({ Bucket: bucket, Key: `${prefix}${name}/`, Body: new Uint8Array(0) }),
  )
}

export async function deleteObject(
  bucket: string,
  key: string,
  nodeId?: string | null,
  reference?: S3SessionReference,
): Promise<void> {
  await client(nodeId, reference).send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
}

// One page holds 1000 rows and one key rarely has more. A listing stops after this many rows and
// hands back where the next one starts, so a long history is read in parts, never all at once.
const VERSION_PAGE_SIZE = 1000
const VERSION_LIMIT = 1000

/** Where a version listing goes on: the key and version markers S3 handed back. */
export interface VersionCursor {
  keyMarker?: string
  versionMarker?: string
}

/** IsTruncated says whether more follow; the markers say from where, when the node names them. */
function continuation(page: { IsTruncated?: boolean; NextKeyMarker?: string; NextVersionIdMarker?: string }) {
  const truncated = page.IsTruncated === true
  const next = truncated && (page.NextKeyMarker || page.NextVersionIdMarker)
    ? { keyMarker: page.NextKeyMarker, versionMarker: page.NextVersionIdMarker }
    : null
  return { truncated, next }
}

export interface ObjectVersionList {
  versions: ObjectVersionEntry[]
  truncated: boolean
  /** Where the next part starts; null when the node said there is no more or named no marker. */
  next: VersionCursor | null
}

/** The versions and delete markers of one key from `from` on, newest first. */
export async function listObjectVersions(
  bucket: string,
  key: string,
  nodeId?: string | null,
  from: VersionCursor = {},
): Promise<ObjectVersionList> {
  const versions: ObjectVersionEntry[] = []
  let keyMarker = from.keyMarker
  let versionMarker = from.versionMarker
  for (;;) {
    const page = await client(nodeId).send(
      new ListObjectVersionsCommand({
        Bucket: bucket,
        Prefix: key,
        KeyMarker: keyMarker,
        VersionIdMarker: versionMarker,
        MaxKeys: VERSION_PAGE_SIZE,
      }),
    )
    versions.push(...keyVersions(page, key))
    const { truncated, next } = continuation(page)
    if (next?.keyMarker && next.keyMarker !== key) return { versions: sortVersions(versions), truncated: false, next: null }
    if (!next || versions.length >= VERSION_LIMIT) return { versions: sortVersions(versions), truncated, next }
    keyMarker = next.keyMarker
    versionMarker = next.versionMarker
  }
}

export interface DeletedObjectList {
  deleted: DeletedObjectEntry[]
  truncated: boolean
  next: VersionCursor | null
}

/**
 * Keys directly under `prefix` whose head is a delete marker. ListObjectsV2
 * hides them, so this is the only way the browser can offer them back.
 */
export async function listDeletedObjects(
  bucket: string,
  prefix: string,
  nodeId?: string | null,
  from: VersionCursor = {},
): Promise<DeletedObjectList> {
  const deleted: DeletedObjectEntry[] = []
  let keyMarker = from.keyMarker
  let versionMarker = from.versionMarker
  for (;;) {
    const page = await client(nodeId).send(
      new ListObjectVersionsCommand({
        Bucket: bucket,
        Prefix: prefix || undefined,
        Delimiter: '/',
        KeyMarker: keyMarker,
        VersionIdMarker: versionMarker,
        MaxKeys: VERSION_PAGE_SIZE,
      }),
    )
    deleted.push(...deletedEntries(page, prefix))
    const { truncated, next } = continuation(page)
    if (!next || deleted.length >= VERSION_LIMIT) return { deleted, truncated, next }
    keyMarker = next.keyMarker
    versionMarker = next.versionMarker
  }
}

export interface FolderVersionList {
  versions: ObjectVersionEntry[]
  truncated: boolean
}

/** The stored versions of the keys directly under `prefix`, so a listed file can name its version. */
export async function listFolderVersions(
  bucket: string,
  prefix: string,
  nodeId?: string | null,
): Promise<FolderVersionList> {
  const versions: ObjectVersionEntry[] = []
  let keyMarker: string | undefined
  let versionMarker: string | undefined
  for (;;) {
    const page = await client(nodeId).send(
      new ListObjectVersionsCommand({
        Bucket: bucket,
        Prefix: prefix || undefined,
        Delimiter: '/',
        KeyMarker: keyMarker,
        VersionIdMarker: versionMarker,
        MaxKeys: VERSION_PAGE_SIZE,
      }),
    )
    versions.push(...folderVersions(page, prefix))
    const { truncated, next } = continuation(page)
    if (!next || versions.length >= VERSION_LIMIT) return { versions, truncated }
    keyMarker = next.keyMarker
    versionMarker = next.versionMarker
  }
}

// A hard delete of exactly one version, marker included. When it was the head
// the head moves to the newest remaining version, so deleting a delete marker
// restores the object. Node-local: no other node is told.
export async function deleteObjectVersion(
  bucket: string,
  key: string,
  versionId: string,
  nodeId?: string | null,
): Promise<void> {
  await client(nodeId).send(
    new DeleteObjectCommand({ Bucket: bucket, Key: key, VersionId: versionId }),
  )
}

// A key in a copy source: every segment encoded, so '?' or '#' in a name can
// never read as a version query, while '/' keeps the folders.
export function copySourceKey(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/')
}

// Makes an older version current by copying it onto the key, which mints a new
// version. The source version keeps its bytes until it is deleted.
export async function copyObjectVersion(
  bucket: string,
  key: string,
  versionId: string,
  nodeId?: string | null,
): Promise<{ versionId: string | null }> {
  const response = await client(nodeId).send(
    new CopyObjectCommand({
      Bucket: bucket,
      Key: key,
      CopySource: `${encodeURIComponent(bucket)}/${copySourceKey(key)}?versionId=${encodeURIComponent(versionId)}`,
      MetadataDirective: 'COPY',
    }),
  )
  return { versionId: response.VersionId ?? null }
}

// Server-side copy of the current version of one object onto another key,
// in the same or another bucket on this node.
export async function copyObject(
  source: { bucket: string; key: string },
  bucket: string,
  key: string,
  nodeId?: string | null,
  reference?: S3SessionReference,
): Promise<void> {
  await client(nodeId, reference).send(
    new CopyObjectCommand({
      Bucket: bucket,
      Key: key,
      CopySource: `${encodeURIComponent(source.bucket)}/${copySourceKey(source.key)}`,
      MetadataDirective: 'COPY',
    }),
  )
}

// Applies version-less deletes to every current key under `prefix`, including
// the zero-byte "folder/" marker that listObjectsRecursive deliberately skips,
// in DeleteObjects batches of up to 1000 keys. In a versioned bucket this
// creates delete markers and preserves historical versions. Per-key failures
// are collected instead of aborting the walk so one locked object does not
// strand the rest.
const MISSING_KEY_CODES = new Set(['NoSuchKey', 'NoSuchVersion', 'NotFound'])

export async function deletePrefix(
  bucket: string,
  prefix: string,
  nodeId?: string | null,
  reference?: S3SessionReference,
): Promise<DeletePrefixResult> {
  const s3 = client(nodeId, reference)
  let deleted = 0
  const errors: DeletePrefixResult['errors'] = []
  // The zero-byte "folder/" marker object is deleted explicitly even when the
  // listing never returns it (some stores fold it into CommonPrefixes only).
  // Only trailing-slash prefixes have a marker; a bare prefix must never make
  // us delete a real object that merely shares the name.
  const markerKey = prefix.endsWith('/') ? prefix : null
  let markerBatched = false

  const deleteBatch = async (keys: string[]) => {
    const response = await s3.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: keys.map((key) => ({ Key: key })), Quiet: false },
      }),
    )
    const failed = response.Errors ?? []
    deleted += keys.length - failed.length
    for (const failure of failed) {
      // The marker often does not exist as a real object, so only that reason
      // is skipped; every other failure on it is a real folder-delete failure.
      if (markerKey && failure.Key === markerKey && MISSING_KEY_CODES.has(failure.Code ?? '')) {
        continue
      }
      errors.push({
        key: failure.Key ?? '(unknown key)',
        message:
          failure.Code === 'PurgeInProgress'
            ? PURGE_IN_PROGRESS_MESSAGE
            : failure.Message ?? failure.Code ?? 'delete failed',
      })
    }
  }

  let token: string | undefined
  for (;;) {
    const page = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix || undefined,
        ContinuationToken: token,
        MaxKeys: 1000,
      }),
    )
    const keys = new Set(
      (page.Contents ?? [])
        .map((entry) => entry.Key)
        .filter((key): key is string => Boolean(key)),
    )
    const lastPage = !page.IsTruncated || !page.NextContinuationToken
    if (markerKey && !markerBatched && (keys.has(markerKey) || lastPage)) {
      keys.add(markerKey)
      markerBatched = true
    }
    // The marker comes on top of a full page, and a request takes 1000 keys at most.
    const batch = [...keys]
    for (let start = 0; start < batch.length; start += 1000) await deleteBatch(batch.slice(start, start + 1000))
    if (lastPage) break
    token = page.NextContinuationToken
  }

  return { deleted, errors }
}

// Single-object HEAD, mainly for the user metadata: reference-backed objects
// expose aruna-last-refresh / aruna-source-etag there (lib/references.ts).
export async function headObject(
  bucket: string,
  key: string,
  nodeId?: string | null,
  versionId?: string,
  reference?: S3SessionReference,
): Promise<ObjectHead> {
  const response = await client(nodeId, reference).send(
    new HeadObjectCommand({ Bucket: bucket, Key: key, VersionId: versionId }),
  )
  return {
    size: response.ContentLength,
    contentType: response.ContentType,
    etag: response.ETag?.replaceAll('"', ''),
    lastModified: response.LastModified,
    versionId: response.VersionId,
    metadata: response.Metadata ?? {},
  }
}

// A version id belongs in the signed request, never appended afterwards: the
// query string is part of what SigV4 signs. `filename` makes the node answer
// with a Content-Disposition, which is what carries the name across origins;
// a preview reads the bytes itself and passes none.
export async function downloadUrl(
  bucket: string,
  key: string,
  nodeId?: string | null,
  versionId?: string,
  filename?: string,
  reference?: S3SessionReference,
): Promise<string> {
  return getSignedUrl(
    client(nodeId, reference),
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      VersionId: versionId,
      ResponseContentDisposition: filename
        ? `attachment; filename="${filename.replaceAll('"', '')}"`
        : undefined,
    }),
    { expiresIn: 900 },
  )
}

// Fetch an object's bytes in the browser through a short-lived presigned GET so
// previews can read content directly. A cross-origin fetch needs the bucket to
// allow this portal's origin (CORS); when it does not the browser rejects with
// a TypeError, which the caller treats as the known CORS gap.
async function fetchObject(
  bucket: string,
  key: string,
  nodeId?: string | null,
  versionId?: string,
  reference?: S3SessionReference,
): Promise<Response> {
  const url = await downloadUrl(bucket, key, nodeId, versionId, undefined, reference)
  const response = await fetch(url)
  if (!response.ok) {
    throw Object.assign(new Error(`The file could not be fetched (HTTP ${response.status}).`), {
      $metadata: { httpStatusCode: response.status },
      bucketLocked: response.status === 403 && response.headers.get(BUCKET_LOCKED_HEADER) === 'true',
    })
  }
  return response
}

const PROBE_TIMEOUT_MS = 10_000

// Reads one byte through a signed URL, so a locked bucket is seen before a viewer or a
// download is offered. A failed, cancelled, slow or unclear probe never blocks: `unknown`.
export async function probeObjectAccess(
  url: string,
  signal?: AbortSignal,
): Promise<'open' | 'locked' | 'unknown'> {
  if (!/^https?:/i.test(url) || signal?.aborted) return 'unknown'
  const controller = new AbortController()
  const stop = () => controller.abort()
  const timer = globalThis.setTimeout(stop, PROBE_TIMEOUT_MS)
  signal?.addEventListener('abort', stop, { once: true })
  try {
    const response = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal: controller.signal })
    void response.body?.cancel().catch(() => undefined)
    if (response.status === 403 && response.headers.get(BUCKET_LOCKED_HEADER) === 'true') return 'locked'
    return response.ok ? 'open' : 'unknown'
  } catch {
    return 'unknown'
  } finally {
    globalThis.clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}

export async function getObjectText(
  bucket: string,
  key: string,
  nodeId?: string | null,
  versionId?: string,
  reference?: S3SessionReference,
): Promise<string> {
  return (await fetchObject(bucket, key, nodeId, versionId, reference)).text()
}

export async function getObjectBlob(
  bucket: string,
  key: string,
  nodeId?: string | null,
  versionId?: string,
  reference?: S3SessionReference,
): Promise<Blob> {
  return (await fetchObject(bucket, key, nodeId, versionId, reference)).blob()
}

// One profile artifact (or a pasted document itself) fetched as text. A URL that
// maps to a bucket on one of this realm's nodes is read through an authenticated
// presigned GetObject, the same signed path the profiles view uses, so it works
// even when the object is not anonymously public or its bucket predates the
// public-read CORS rule. A portal DRS id (a w3id data URL or content-hash ARN,
// not the GA4GH drs:// scheme) resolves through the connected node's own
// download endpoint rather than following an anonymous w3id.org redirect that
// drops CORS. Anything else is a genuinely external host, fetched directly by
// the browser and subject to that host's CORS policy. Shared by the crate
// importer and the SHACL attach block (via useArtifactFetch) and by
// loadRoCrate when resolving externalized profile artifacts.
export async function fetchUrlText(target: string, options: { groupId?: string } = {}): Promise<string> {
  const object = resolveObjectUrl(target)
  const sameGroup = !options.groupId || activeSession.value?.groupId === options.groupId
  if (object && hasActiveKey.value && !contextMismatch(object.nodeId) && sameGroup) {
    return getObjectText(object.bucket, object.key, object.nodeId, object.versionId)
  }
  // Otherwise a signed-in reader gets a temporary session of that node and the owning group
  // (or the portal group); the active context stays as it is.
  const reference = object ? await readerSession(object.nodeId, options.groupId) : null
  if (object && reference) {
    // A group session may not reach a public file of another group; the visitor read still can.
    const text = await getObjectText(object.bucket, object.key, object.nodeId, object.versionId, reference).catch(() => null)
    if (text !== null) return text
  }
  if (isDrsReference(target) && !/^drs:\/\//i.test(target)) return fetchDrsText(target)
  // Published profile artifacts keep their URL across updates, so revalidate
  // instead of trusting the HTTP cache's heuristic freshness.
  const response = await fetch(target, { cache: 'no-cache' })
  if (!response.ok) throw new Error(`Fetch failed (${response.status} ${response.statusText}).`)
  return response.text()
}

async function readerSession(nodeId: string | null, groupId?: string): Promise<S3SessionReference | null> {
  if (!authToken.value || !currentUser.value) return null
  const candidate = groupId || activeGroupId.value || myGroups.value[0]?.id
  if (!candidate) return null
  return referenceForNode(nodeId, candidate).catch(() => null)
}

// Resolve a portal DRS id through the connected node's GA4GH download endpoint,
// carrying the bearer token so non-public objects resolve too. The endpoint
// redirects to a presigned object URL the browser then reads; a remote host that
// still refuses cross-origin reads surfaces as a TypeError, the same honest CORS
// gap a raw fetch would hit, so callers can advise download-and-upload.
async function fetchDrsText(id: string): Promise<string> {
  const base = apiBaseUrl.value
  if (!base) throw new Error('Resolving that DRS id needs the node API endpoint, which is not known yet.')
  const response = await fetch(drsDownloadHref(base, id), {
    headers: authToken.value ? { Authorization: `Bearer ${authToken.value}` } : {},
  })
  if (!response.ok) throw new Error(`DRS resolve failed (${response.status} ${response.statusText}).`)
  return response.text()
}
