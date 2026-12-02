// The portal's side of create_notebook: the buckets of the group in the top bar, the Desk's selection,
// and one write through the storage session of the node that holds the bucket.
import { useDeskSelection } from '@/components/workbench/selection'
import type { NotebookHost } from '@/lib/assistant/notebookCreate'
import { isHiddenBucket } from '@/lib/workspaces'
import { headObject, putTextObject } from './s3/objects'
import { referenceForNode } from './s3/session'
import { useAruna } from './useAruna'
import { listBuckets } from './useBucketCount'
import { activeGroupId } from './useGroupSelection'
import { missingObject, NOTEBOOK_CONTENT_TYPE } from './useNotebook'
import { emitPortalEvent } from './usePortalEvents'
import { usePortalFeatures } from './usePortalFeatures'

export function notebookHost(): NotebookHost {
  const { sessionEpoch, searchBuckets } = useAruna()
  const selection = useDeskSelection()
  const features = usePortalFeatures()
  const groupId = () => activeGroupId.value || null
  return {
    refusal: () => (features.shown('notebooks') ? null : 'Notebooks are off in this portal.'),
    groupId,
    bucketNode: async (bucket) => {
      const id = groupId()
      if (!id) return 'Choose a group in the top bar first.'
      const epoch = sessionEpoch.value
      try {
        const listing = await listBuckets(searchBuckets, id, () => epoch === sessionEpoch.value && activeGroupId.value === id)
        const hit = listing.hits.find((entry) => entry.group_id === id && entry.bucket === bucket && !isHiddenBucket(entry.bucket))
        return hit ? { node: hit.node_id ?? null } : `${bucket} is no bucket of this group that this person can read.`
      } catch {
        return 'The buckets of the group could not be listed. Try again later.'
      }
    },
    exists: async (bucket, key, node) => {
      try {
        await headObject(bucket, key, node, undefined, await referenceForNode(node, groupId() ?? ''))
        return true
      } catch (error) {
        if (missingObject(error)) return false
        throw error
      }
    },
    write: async (bucket, key, text, node) => {
      await putTextObject(bucket, key, text, NOTEBOOK_CONTENT_TYPE, node, await referenceForNode(node, groupId() ?? ''))
    },
    selection: () => selection.files.value.map((file) => ({ bucket: file.bucket, key: file.key })),
    changed: () => emitPortalEvent(['notebooks', 'objects', 'usage']),
  }
}
