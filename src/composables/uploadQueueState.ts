import { ref } from 'vue'
import type { S3SessionReference } from './s3/session'

export type UploadItemState = 'queued' | 'uploading' | 'done' | 'error' | 'canceled'

export const UPLOAD_FINISHING_MESSAGE = 'Finishing upload, this can take a while for large files'

/** The origin a finished upload's signal names, so the tab's own listing skips it. */
export const UPLOAD_ORIGIN = 'upload'

export interface UploadQueueItem {
  id: number
  bucket: string
  key: string
  name: string
  size: number
  state: UploadItemState
  progress: number // 0-100
  // Every byte is on the node and the multipart completion is still running.
  finishing?: boolean
  error?: string
  quotaExceeded?: boolean
  // Group backing the temporary session at enqueue time. It remains fixed
  // when the user opens another group or node.
  groupId: string | null
  // Node hosting the target bucket; null = the connected node.
  nodeId: string | null
  // The target key already existed in the caller's listing at enqueue time,
  // so completing this upload overwrites an existing object.
  overwrite: boolean
  // Exact node/group/session attribution at enqueue time. Refresh rotates the
  // secret and token under the same access key, so new parts use the refreshed
  // material while already signed requests finish with their original values.
  session: S3SessionReference | null
  pausedForSession?: boolean
  // The multipart upload a failed attempt kept on the node; Retry continues it.
  uploadId?: string
  // A completion was sent for the kept upload, so the node may have stored the object.
  completionSent?: boolean
}

export const uploadQueueItems = ref<UploadQueueItem[]>([])
/** The last upload that finished; its node is null for the connected node. */
export const lastUpload = ref<{ bucket: string; key: string; nodeId: string | null; at: number } | null>(null)
