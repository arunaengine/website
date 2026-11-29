// Which buckets are table buckets: bucket lists name no kind, so each node is asked for the
// table buckets of a group, every page of them. An answer belongs to the session and the request
// that asked: only the newest read of a node and group lands. A bucket whose node has not
// answered, or failed to, has no known kind.
import { ref } from 'vue'
import { nodeClientReady, nodeInfo, sessionEpoch } from '@/composables/aruna/state'
import { ApiError } from '@/lib/api/client'
import { createTableBucket, listTableBuckets, type BucketKind, type TableBucketView } from '@/lib/api/tables'
import { errorMessage } from '@/lib/utils'

type Answer =
  | { state: 'loading' }
  | { state: 'ready'; names: Set<string>; at: number }
  | { state: 'failed'; error: string; at: number }

// An answer older than this is read again the next time a list asks, as the bucket list is.
export const KIND_FRESH_MS = 15_000

// Shared by every list and page of the portal, so a node is asked once per session and group.
const answers = ref(new Map<string, Answer>())
// The newest read of each node and group; an older read that answers late is dropped.
const generations = new Map<string, number>()
// Table buckets this session created, which count as such even before a listing names them.
const created = new Map<string, Set<string>>()

function nodeKey(nodeId: string | null | undefined): string {
  return !nodeId || nodeId === nodeInfo.value?.node.peer_id ? 'local' : nodeId
}

// Another account or API base has another epoch, so it starts with no answers at all.
function keyOf(groupId: string, nodeId: string | null | undefined, epoch = sessionEpoch.value): string {
  return `${epoch}|${groupId}|${nodeKey(nodeId)}`
}

function settle(key: string, epoch: number, generation: number, answer: Answer) {
  if (epoch === sessionEpoch.value && generations.get(key) === generation) answers.value = new Map(answers.value).set(key, answer)
}

async function load(groupId: string, nodeId: string | null | undefined, now: () => number): Promise<void> {
  const epoch = sessionEpoch.value
  const key = keyOf(groupId, nodeId, epoch)
  const generation = (generations.get(key) ?? 0) + 1
  generations.set(key, generation)
  const kept = [...answers.value].filter(([known]) => known.startsWith(`${epoch}|`))
  // A list that was read stays shown while it is read again.
  const known = answers.value.get(key)
  answers.value = new Map(kept).set(key, known?.state === 'ready' ? known : { state: 'loading' })
  try {
    const client = await nodeClientReady(nodeId, epoch)
    const names = new Set<string>()
    let cursor: string | null = null
    do {
      const page = await listTableBuckets(groupId, cursor, client)
      for (const bucket of page.buckets) names.add(bucket.name)
      const next = page.next_cursor ?? null
      if (next !== null && next === cursor) throw new Error('The node answered the same page of table buckets twice.')
      cursor = next
    } while (cursor && epoch === sessionEpoch.value && generations.get(key) === generation)
    settle(key, epoch, generation, { state: 'ready', names, at: now() })
  } catch (error) {
    // A node without the route predates table buckets, so it holds none.
    if (error instanceof ApiError && error.status === 404) return settle(key, epoch, generation, { state: 'ready', names: new Set(), at: now() })
    settle(key, epoch, generation, { state: 'failed', error: errorMessage(error), at: now() })
  }
}

export function useTableBuckets(now: () => number = Date.now) {
  /** Asks the node for the group's table buckets unless a fresh answer is known or on its way. */
  function ensure(groupId: string | null | undefined, nodeId: string | null | undefined) {
    if (!groupId) return
    const known = answers.value.get(keyOf(groupId, nodeId))
    if (known?.state === 'loading') return
    if (!known || now() - known.at >= KIND_FRESH_MS) void load(groupId, nodeId, now)
  }

  /** Reads the node's table buckets again; an answer still on its way is dropped. */
  function reload(groupId: string | null | undefined, nodeId: string | null | undefined): Promise<void> {
    return groupId ? load(groupId, nodeId, now) : Promise.resolve()
  }

  /** Reads every node and group of this session again, as a refresh of the bucket list does. */
  function reloadAll(): Promise<void> {
    const prefix = `${sessionEpoch.value}|`
    const keys = [...answers.value.keys()].filter((key) => key.startsWith(prefix))
    return Promise.all(keys.map((key) => {
      const [, groupId, node] = key.split('|')
      return load(groupId, node === 'local' ? null : node, now)
    })).then(() => undefined)
  }

  /** The bucket's kind on its node, or null while that node has not answered. */
  function kindOf(bucket: string, groupId: string | null | undefined, nodeId: string | null | undefined): BucketKind | null {
    if (!groupId) return null
    const key = keyOf(groupId, nodeId)
    if (created.get(key)?.has(bucket)) return 'table'
    const answer = answers.value.get(key)
    return answer?.state === 'ready' ? (answer.names.has(bucket) ? 'table' : 'ordinary') : null
  }

  /** True once the node named the group's table buckets, so every bucket there has a kind. */
  function known(groupId: string | null | undefined, nodeId: string | null | undefined): boolean {
    return Boolean(groupId) && answers.value.get(keyOf(groupId!, nodeId))?.state === 'ready'
  }

  /** Why the node's table buckets could not be read, or null. */
  function failure(groupId: string | null | undefined, nodeId: string | null | undefined): string | null {
    const answer = groupId ? answers.value.get(keyOf(groupId, nodeId)) : undefined
    return answer?.state === 'failed' ? answer.error : null
  }

  /** Creates a table bucket on the node; it counts as one at once in this session. */
  async function create(groupId: string, nodeId: string | null | undefined, name: string): Promise<TableBucketView> {
    const epoch = sessionEpoch.value
    const answer = await createTableBucket(groupId, name, await nodeClientReady(nodeId, epoch))
    if (epoch !== sessionEpoch.value) return answer
    const key = keyOf(groupId, nodeId, epoch)
    created.set(key, new Set(created.get(key)).add(answer.name))
    // A read that started before the create may not name it; a new read replaces that one.
    void load(groupId, nodeId, now)
    return answer
  }

  return { ensure, reload, reloadAll, kindOf, known, failure, create }
}
