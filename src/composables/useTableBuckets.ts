// Which buckets are table buckets: bucket lists name no kind, so each node is asked for the
// table buckets of a group, every page of them. An answer belongs to the session that asked;
// a bucket whose node has not answered, or failed to, has no known kind.
import { ref } from 'vue'
import { nodeClientReady, nodeInfo, sessionEpoch } from '@/composables/aruna/state'
import { createTableBucket, listTableBuckets, type BucketKind, type TableBucketView } from '@/lib/api/tables'
import { errorMessage } from '@/lib/utils'

type Answer = { state: 'loading' } | { state: 'ready'; names: Set<string> } | { state: 'failed'; error: string }

// Shared by every list and page of the portal, so a node is asked once per session and group.
const answers = ref(new Map<string, Answer>())

function nodeKey(nodeId: string | null | undefined): string {
  return !nodeId || nodeId === nodeInfo.value?.node.peer_id ? 'local' : nodeId
}

// Another account or API base has another epoch, so it starts with no answers at all.
function keyOf(groupId: string, nodeId: string | null | undefined, epoch = sessionEpoch.value): string {
  return `${epoch}|${groupId}|${nodeKey(nodeId)}`
}

function settle(key: string, epoch: number, answer: Answer) {
  if (epoch === sessionEpoch.value) answers.value = new Map(answers.value).set(key, answer)
}

async function load(groupId: string, nodeId: string | null | undefined, key: string) {
  const epoch = sessionEpoch.value
  const kept = [...answers.value].filter(([known]) => known.startsWith(`${epoch}|`))
  answers.value = new Map(kept).set(key, { state: 'loading' })
  try {
    const client = await nodeClientReady(nodeId, epoch)
    const names = new Set<string>()
    let cursor: string | null = null
    do {
      const page = await listTableBuckets(groupId, cursor, client)
      for (const bucket of page.buckets) names.add(bucket.name)
      cursor = page.next_cursor ?? null
    } while (cursor && epoch === sessionEpoch.value)
    settle(key, epoch, { state: 'ready', names })
  } catch (error) {
    settle(key, epoch, { state: 'failed', error: errorMessage(error) })
  }
}

export function useTableBuckets() {
  /** Asks the node once for the group's table buckets; a failed answer is asked again. */
  function ensure(groupId: string | null | undefined, nodeId: string | null | undefined) {
    if (!groupId) return
    const key = keyOf(groupId, nodeId)
    const known = answers.value.get(key)
    if (!known || known.state === 'failed') void load(groupId, nodeId, key)
  }

  function reload(groupId: string | null | undefined, nodeId: string | null | undefined) {
    if (groupId) void load(groupId, nodeId, keyOf(groupId, nodeId))
  }

  /** The bucket's kind on its node, or null while that node has not answered. */
  function kindOf(bucket: string, groupId: string | null | undefined, nodeId: string | null | undefined): BucketKind | null {
    if (!groupId) return null
    const answer = answers.value.get(keyOf(groupId, nodeId))
    return answer?.state === 'ready' ? (answer.names.has(bucket) ? 'table' : 'ordinary') : null
  }

  /** Why the node's table buckets could not be read, or null. */
  function failure(groupId: string | null | undefined, nodeId: string | null | undefined): string | null {
    const answer = groupId ? answers.value.get(keyOf(groupId, nodeId)) : undefined
    return answer?.state === 'failed' ? answer.error : null
  }

  /** Creates a table bucket on the node; it counts as one at once in this session. */
  async function create(groupId: string, nodeId: string | null | undefined, name: string): Promise<TableBucketView> {
    const epoch = sessionEpoch.value
    const created = await createTableBucket(groupId, name, await nodeClientReady(nodeId, epoch))
    const key = keyOf(groupId, nodeId)
    const known = answers.value.get(key)
    if (known?.state === 'ready') settle(key, epoch, { state: 'ready', names: new Set(known.names).add(created.name) })
    else if (epoch === sessionEpoch.value) void load(groupId, nodeId, key)
    return created
  }

  return { ensure, reload, kindOf, failure, create }
}
