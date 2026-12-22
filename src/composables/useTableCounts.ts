// How many tables each listed table bucket holds, asked of the node that holds it and kept for the
// session. A catalog that did not answer in full has no count, so a part is never shown as the whole.
import { ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { listNamespaces, listTables } from '@/lib/api/tables'

// An answer older than this is read again the next time a list asks, as the kinds of buckets are.
const FRESH_MS = 15_000
const NAMESPACE_READS = 6

const counts = ref(new Map<string, number | null>())
const asked = new Map<string, number>()

const keyOf = (bucket: string, nodeId: string | null, epoch = sessionEpoch.value) => `${epoch}|${nodeId ?? ''}|${bucket}`

async function read(bucket: string, nodeId: string | null): Promise<number | null> {
  try {
    const client = await nodeClientReady(nodeId, sessionEpoch.value)
    const names = await listNamespaces(bucket, client)
    let total = 0
    for (let offset = 0; offset < names.length; offset += NAMESPACE_READS) {
      const lists = await Promise.all(names.slice(offset, offset + NAMESPACE_READS).map((name) => listTables(bucket, name, client)))
      total += lists.reduce((sum, list) => sum + list.length, 0)
    }
    return total
  } catch {
    return null
  }
}

export function useTableCounts(now: () => number = Date.now) {
  /** Asks for the count of a table bucket unless a fresh one is known or on its way. */
  function ensure(bucket: string, nodeId: string | null) {
    const epoch = sessionEpoch.value
    const key = keyOf(bucket, nodeId, epoch)
    const at = now()
    if (at - (asked.get(key) ?? -Infinity) < FRESH_MS) return
    asked.set(key, at)
    void read(bucket, nodeId).then((count) => {
      if (epoch !== sessionEpoch.value || asked.get(key) !== at) return
      counts.value = new Map([...counts.value].filter(([known]) => known.startsWith(`${epoch}|`))).set(key, count)
    })
  }

  /** The number of tables, null when the node did not name it, undefined until it answered. */
  const countOf = (bucket: string, nodeId: string | null) => counts.value.get(keyOf(bucket, nodeId))

  return { ensure, countOf }
}
