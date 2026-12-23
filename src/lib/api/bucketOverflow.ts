// The limits at which a bucket goes on in a further S3 bucket, and the S3 buckets it has now.
// Group ADMIN, on the node that holds the bucket. Nodes without the route answer 404.
import { apiRequest, type ApiClientOptions } from './client'

/** When one S3 bucket is full: at the first limit its files reach. */
export interface BucketLimits {
  max_objects?: number | null
  max_bytes?: number | null
}

export interface OverflowBucket {
  import_id: string
  backend_id: string
  /** Its name at the provider. */
  bucket: string
  /** Absent when the files were not counted. */
  objects?: number | null
  bytes?: number | null
  /** New files go here; it need not be the newest one. */
  open: boolean
}

export interface BucketOverflowResponse {
  bucket: string
  limits?: BucketLimits | null
  /** The last try to open an S3 bucket, if it failed. */
  failure?: { reason: string; at_ms: number } | null
  /** Why the bucket takes no limits; a PUT would answer 400 with the same text. */
  blocked?: string | null
  /** The S3 buckets linked whole to the bucket, oldest first. */
  provider_buckets: OverflowBucket[]
}

// The node counts the files inside the request, about two seconds for each million.
const COUNT_TIMEOUT_MS = 10 * 60_000

const overflowPath = (bucket: string) => `/data/buckets/${encodeURIComponent(bucket)}/storage/overflow`

/** With `count` the node also counts the files of a bucket without limits. */
export function getBucketOverflow(bucket: string, client: ApiClientOptions, count = false): Promise<BucketOverflowResponse> {
  return apiRequest(overflowPath(bucket), { query: { count: count || undefined }, ...(count ? { timeoutMs: COUNT_TIMEOUT_MS } : {}) }, client)
}

/** Replaces both limits. The first ones count every file; a request cut off stores nothing. */
export function putBucketOverflow(bucket: string, limits: BucketLimits, client: ApiClientOptions): Promise<BucketOverflowResponse> {
  return apiRequest(overflowPath(bucket), { method: 'PUT', body: JSON.stringify(limits), timeoutMs: COUNT_TIMEOUT_MS }, client)
}

/** The S3 buckets opened so far stay in use. */
export function deleteBucketOverflow(bucket: string, client: ApiClientOptions): Promise<void> {
  return apiRequest(overflowPath(bucket), { method: 'DELETE' }, client)
}
