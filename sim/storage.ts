// Objects of every bucket: generated on first use from the seed, then kept with writes until reset.
import { binaryRange, concat, contentType, kindOf, textContent } from './content'
import { createRandom, hashParts, makeSecret, makeUlid } from './random'
import type { Bucket } from './world'

export interface ObjectVersion {
  key: string
  versionId: string
  size: number
  lastModifiedMs: number
  etag: string
  contentType: string
  deleteMarker: boolean
  /** Written bytes; null means made up on read from `source`. */
  body: Uint8Array | null
  source: string
  metadata: Record<string, string>
  /** The person who wrote it; generated files name one of the group's admins. */
  createdBy: string
}

export interface ListPage {
  objects: ObjectVersion[]
  prefixes: string[]
  truncated: boolean
  nextToken: string | null
}

interface Multipart {
  bucket: string
  key: string
  contentType: string
  createdBy: string
  parts: Map<number, { body: Uint8Array; etag: string }>
}

const FOLDERS = ['raw', 'processed', 'metadata', 'figures', 'samples', 'archive']
const KIB = 1024
const MIB = 1024 * KIB

export class ObjectStore {
  private buckets = new Map<string, Map<string, ObjectVersion[]>>()
  private uploads = new Map<string, Multipart>()
  private counter = 0

  constructor(
    private readonly seed: number,
    private readonly now: () => number,
  ) {}

  /** Newest first; the bucket's generated files appear on first use. */
  versions(bucket: Bucket, key: string): ObjectVersion[] {
    return this.objects(bucket).get(key) ?? []
  }

  head(bucket: Bucket, key: string, versionId?: string | null): ObjectVersion | null {
    const all = this.versions(bucket, key)
    const found = versionId ? all.find((entry) => entry.versionId === versionId) : all[0]
    return found ?? null
  }

  /** Live objects under `prefix`, folded at `delimiter`, in key order after `after`. */
  list(bucket: Bucket, prefix: string, delimiter: string, after: string, limit: number): ListPage {
    const keys = [...this.objects(bucket).entries()]
      .filter(([key, versions]) => key.startsWith(prefix) && versions[0] && !versions[0].deleteMarker)
      .map(([key]) => key)
      .sort()
    const objects: ObjectVersion[] = []
    const prefixes: string[] = []
    let last = ''
    for (const key of keys) {
      const rest = key.slice(prefix.length)
      const cut = delimiter ? rest.indexOf(delimiter) : -1
      const entry = cut >= 0 ? prefix + rest.slice(0, cut + delimiter.length) : key
      if (entry <= after || entry === last) continue
      if (objects.length + prefixes.length >= limit) return { objects, prefixes, truncated: true, nextToken: last }
      if (cut >= 0) prefixes.push(entry)
      else objects.push(this.versions(bucket, key)[0]!)
      last = entry
    }
    return { objects, prefixes, truncated: false, nextToken: null }
  }

  /** Every version and delete marker under `prefix`, keys in order, newest first per key. */
  listVersions(bucket: Bucket, prefix: string): ObjectVersion[] {
    return [...this.objects(bucket).entries()]
      .filter(([key]) => key.startsWith(prefix))
      .sort(([left], [right]) => (left < right ? -1 : 1))
      .flatMap(([, versions]) => versions)
  }

  liveCount(bucket: Bucket): { objects: number; bytes: number } {
    let objects = 0
    let bytes = 0
    for (const versions of this.objects(bucket).values()) {
      if (!versions[0] || versions[0].deleteMarker) continue
      objects++
      bytes += versions[0].size
    }
    return { objects, bytes }
  }

  put(bucket: Bucket, key: string, body: Uint8Array, type: string, createdBy: string, metadata: Record<string, string> = {}): ObjectVersion {
    return this.add(bucket, { ...this.fresh(key), size: body.length, etag: etagOf(body), contentType: type, body, metadata, createdBy })
  }

  copy(from: ObjectVersion, bucket: Bucket, key: string, createdBy: string): ObjectVersion {
    return this.add(bucket, { ...from, ...this.fresh(key), source: from.source, createdBy })
  }

  /** A plain delete leaves a delete marker, as in a versioned bucket. */
  remove(bucket: Bucket, key: string, createdBy: string): ObjectVersion | null {
    const head = this.head(bucket, key)
    if (!head || head.deleteMarker) return null
    return this.add(bucket, { ...this.fresh(key), size: 0, etag: '', contentType: '', deleteMarker: true, body: null, source: '', metadata: {}, createdBy })
  }

  removeVersion(bucket: Bucket, key: string, versionId: string): boolean {
    const versions = this.versions(bucket, key)
    const kept = versions.filter((entry) => entry.versionId !== versionId)
    if (kept.length === versions.length) return false
    if (kept.length) this.objects(bucket).set(key, kept)
    else this.objects(bucket).delete(key)
    return true
  }

  dropBucket(name: string) {
    this.buckets.set(name, new Map())
  }

  read(version: ObjectVersion, start: number, end: number): Uint8Array {
    if (version.body) return version.body.slice(start, end)
    if (kindOf(version.source) === 'binary') return binaryRange(version.source, start, end)
    return textContent(version.source, version.size).slice(start, end)
  }

  startUpload(bucket: Bucket, key: string, type: string, createdBy: string): string {
    const uploadId = makeSecret(32, this.seed, 'upload', ++this.counter)
    this.uploads.set(uploadId, { bucket: bucket.name, key, contentType: type, createdBy, parts: new Map() })
    return uploadId
  }

  upload(uploadId: string): Multipart | undefined {
    return this.uploads.get(uploadId)
  }

  addPart(uploadId: string, part: number, body: Uint8Array): string | null {
    const upload = this.uploads.get(uploadId)
    if (!upload) return null
    const etag = etagOf(body)
    upload.parts.set(part, { body, etag })
    return etag
  }

  finishUpload(bucket: Bucket, uploadId: string, parts: number[]): ObjectVersion | null {
    const upload = this.uploads.get(uploadId)
    if (!upload || parts.some((part) => !upload.parts.has(part))) return null
    this.uploads.delete(uploadId)
    const body = concat(parts.map((part) => upload.parts.get(part)!.body))
    return this.put(bucket, upload.key, body, upload.contentType, upload.createdBy)
  }

  abortUpload(uploadId: string): boolean {
    return this.uploads.delete(uploadId)
  }

  /** Who wrote the generated files of a bucket: set by the state, which knows the groups. */
  writer: (bucket: Bucket) => string = () => ''
  /** Whether the bucket also holds the seeded results of a differential expression run. */
  results: (bucket: Bucket) => boolean = () => false

  private fresh(key: string) {
    const at = this.now()
    return { key, versionId: makeUlid(at, this.seed, 'version', ++this.counter), lastModifiedMs: at, deleteMarker: false, source: `${key}#${this.counter}` }
  }

  private add(bucket: Bucket, version: ObjectVersion): ObjectVersion {
    const objects = this.objects(bucket)
    objects.set(version.key, [version, ...(objects.get(version.key) ?? [])])
    return version
  }

  private objects(bucket: Bucket): Map<string, ObjectVersion[]> {
    let objects = this.buckets.get(bucket.name)
    if (!objects) {
      objects = generate(this.seed, bucket, this.writer(bucket), this.results(bucket))
      this.buckets.set(bucket.name, objects)
    }
    return objects
  }
}

function generate(seed: number, bucket: Bucket, createdBy: string, results: boolean): Map<string, ObjectVersion[]> {
  if (bucket.tables) return new Map()
  const random = createRandom(seed, 'files', bucket.name)
  const objects = new Map<string, ObjectVersion[]>()
  const add = (key: string, size: number) => {
    if (objects.has(key)) return
    const source = `${seed}/${bucket.name}/${key}`
    const kind = kindOf(key)
    const exact = kind === 'json' || kind === 'image' || kind === 'deseq' ? textContent(source, size).length : size
    const lastModifiedMs = bucket.createdAtMs + random.int(60) * 86_400_000 + random.int(86_400_000)
    objects.set(key, [{
      key,
      versionId: makeUlid(lastModifiedMs, seed, bucket.name, key),
      size: exact,
      lastModifiedMs,
      etag: `"${hashParts(source).toString(16).padStart(8, '0')}${hashParts(source, 'tag').toString(16).padStart(8, '0')}"`,
      contentType: contentType(key),
      deleteMarker: false,
      body: null,
      source,
      metadata: {},
      createdBy,
    }])
  }
  add('README.txt', 2 * KIB + random.int(4 * KIB))
  add('metadata/samples.csv', 4 * KIB + random.int(60 * KIB))
  add('metadata/run-info.json', 0)
  for (let index = 0; objects.size < bucket.fileCount; index++) {
    const folder = random.pick(FOLDERS)
    const sample = `S${String((index % 24) + 1).padStart(2, '0')}`
    if (folder === 'raw') add(`raw/${sample}_R${(index % 2) + 1}.fastq`, 20 * KIB + random.int(200 * KIB))
    else if (folder === 'processed') add(`processed/${sample}_counts.tsv`, 8 * KIB + random.int(90 * KIB))
    else if (folder === 'figures') add(`figures/plot-${index + 1}.png`, 0)
    else if (folder === 'samples') add(`samples/${sample}/${sample}_${index}.bam`, 50 * MIB + random.int(1900 * MIB))
    else if (folder === 'archive') add(`archive/batch-${(index % 7) + 1}.tar.gz`, 5 * MIB + random.int(300 * MIB))
    else add(`metadata/notes-${index + 1}.txt`, 1 * KIB + random.int(10 * KIB))
  }
  // After the loop, so every other file stays as it was.
  if (results) add('runs/deseq2/results.tsv', 0)
  return objects
}

function etagOf(body: Uint8Array): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < body.length; index++) hash = Math.imul(hash ^ body[index]!, 0x01000193)
  return `"${(hash >>> 0).toString(16).padStart(8, '0')}${body.length.toString(16).padStart(8, '0')}"`
}
