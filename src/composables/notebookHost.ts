// The portal's side of create_notebook: the buckets of the group in the top bar, the Desk's selection,
// and one write through the storage session of the node that holds the bucket.
import { useDeskSelection } from '@/components/workbench/selection'
import type { NotebookHost } from '@/lib/assistant/notebookCreate'
import { headObject, putTextObject } from './s3/objects'
import { referenceForNode } from './s3/session'
import { bucketNode } from './groupBuckets'
import { activeGroupId } from './useGroupSelection'
import { missingObject, NOTEBOOK_CONTENT_TYPE } from './useNotebook'
import { emitPortalEvent } from './usePortalEvents'
import { usePortalFeatures } from './usePortalFeatures'

export function notebookHost(): NotebookHost {
  const selection = useDeskSelection()
  const features = usePortalFeatures()
  const groupId = () => activeGroupId.value || null
  return {
    refusal: () => (features.shown('notebooks') ? null : 'Notebooks are off in this portal.'),
    groupId,
    bucketNode,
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
      // Null asks for a free name, since somebody may have taken it while the person decided.
      await putTextObject(bucket, key, text, NOTEBOOK_CONTENT_TYPE, node, await referenceForNode(node, groupId() ?? ''), null)
    },
    selection: () => selection.files.value.map((file) => ({ bucket: file.bucket, key: file.key })),
    changed: () => emitPortalEvent(['notebooks', 'objects', 'usage']),
  }
}
