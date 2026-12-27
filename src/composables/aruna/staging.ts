import {
  type CreateStagingJobResponse,
  type ListStagingJobsResponse,
  type StageBlobResponse,
  type StageBlobSubmission,
  type StagingBatchRequest,
  type StagingBatchResponse,
  type StagingJob,
  type StagingReferenceEntry,
  type StagingReferencesResponse,
} from '@/lib/api'
import { request } from './state'

// Synchronous one-shot staging: the node pulls source_path from the connector
// and materializes it as bucket/key (201 on success). Slow for big blobs;
// callers must show a running state. The axum route is literally "/data/staging".
export async function stageBlob(input: StageBlobSubmission): Promise<StageBlobResponse> {
  return request<StageBlobResponse>('/data/staging', { method: 'POST', body: JSON.stringify(input) })
}

// Batch staging (agreed contract): many items/prefixes through one connector in
// one call. Older nodes answer 404/501; callers fall back to per-item staging.
export async function stageBatch(input: StagingBatchRequest, nodeId?: string | null): Promise<StagingBatchResponse> {
  return request<StagingBatchResponse>('/data/staging/batch', { method: 'POST', body: JSON.stringify(input) }, nodeId)
}

/** The staging jobs of one node, this one unless named; `bucket` keeps those that write into it. */
export async function listStagingJobs(cursor?: string, limit = 50, nodeId?: string | null, bucket?: string): Promise<ListStagingJobsResponse> {
  return request<ListStagingJobsResponse>('/data/staging/jobs', { query: { limit, cursor, bucket } }, nodeId)
}

/** Starts a staging job on the node holding the bucket, this one unless named. */
export async function createStagingJob(input: StagingBatchRequest, nodeId?: string | null): Promise<CreateStagingJobResponse> {
  return request<CreateStagingJobResponse>('/data/staging/jobs', {
    method: 'POST',
    body: JSON.stringify(input),
  }, nodeId)
}

export async function getStagingJob(jobId: string, nodeId?: string | null): Promise<StagingJob> {
  return request<StagingJob>(`/data/staging/jobs/${encodeURIComponent(jobId)}`, {}, nodeId)
}

// Reference-backed keys of a bucket (agreed contract, see api.ts). Follows
// next_cursor until the listing is exhausted; one page that may miss objects
// makes the whole listing a lower bound.
export async function listStagingReferences(
  bucket: string,
  prefix?: string,
  signal?: AbortSignal,
  nodeId?: string | null,
): Promise<{ entries: StagingReferenceEntry[]; complete: boolean }> {
  const entries: StagingReferenceEntry[] = []
  let complete = true
  let cursor: string | undefined
  do {
    const page = await request<StagingReferencesResponse>('/data/staging/references', {
      signal,
      query: { bucket, prefix: prefix || undefined, limit: 500, cursor },
    }, nodeId)
    entries.push(...(page.entries ?? []).filter((entry) => entry.referenced))
    complete = complete && page.complete !== false
    cursor = page.next_cursor
  } while (cursor)
  return { entries, complete }
}
