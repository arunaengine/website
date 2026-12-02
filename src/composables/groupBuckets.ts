// The node that holds a bucket of the group in the top bar, as the assistant's tools ask for it.
import { isHiddenBucket } from '@/lib/workspaces'
import { useAruna } from './useAruna'
import { listBuckets } from './useBucketCount'
import { activeGroupId } from './useGroupSelection'

/** The node that holds `bucket` in the group of the top bar (null is the connected node), or why not. */
export async function bucketNode(bucket: string): Promise<{ node: string | null } | string> {
  const { sessionEpoch, searchBuckets } = useAruna()
  const id = activeGroupId.value
  if (!id) return 'Choose a group in the top bar first.'
  const epoch = sessionEpoch.value
  try {
    const listing = await listBuckets(searchBuckets, id, () => epoch === sessionEpoch.value && activeGroupId.value === id)
    const hit = listing.hits.find((entry) => entry.group_id === id && entry.bucket === bucket && !isHiddenBucket(entry.bucket))
    return hit ? { node: hit.node_id ?? null } : `${bucket} is no bucket of this group that this person can read.`
  } catch {
    return 'The buckets of the group could not be listed. Try again later.'
  }
}
