// The ordinary buckets of a group on one node: a table job's workspace, an ingest's source and a
// SQL result must be one. They come from that node's own S3 bucket list, every page of it,
// through a session of that node and group; only buckets the node names as ordinary count.
import { computed, getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue'
import { sessionEpoch } from '@/composables/aruna/state'
import { listGroupBuckets } from '@/composables/s3/buckets'
import { referenceForNode } from '@/composables/s3/session'
import { guard } from '@/composables/useTableExplorer'
import { useTableBuckets } from '@/composables/useTableBuckets'
import { failureText } from '@/lib/api/client'

export function useNodeBuckets(groupId: Ref<string | null>, nodeId: Ref<string | null>, enabled: Ref<boolean>) {
  const listed = ref<string[] | null>(null)
  const listError = ref<string | null>(null)
  const tableBuckets = useTableBuckets()
  const start = guard(() => `${groupId.value}|${nodeId.value ?? ''}`)
  // Bumped by every list read and by disposal; a confirmation of an older one writes nothing.
  let reads = 0
  let disposed = false
  if (getCurrentScope()) onScopeDispose(() => {
    disposed = true
    reads++
    start()
  })

  async function read(group: string, node: string | null): Promise<string[]> {
    const reference = await referenceForNode(node, group)
    return (await listGroupBuckets(reference)).map((entry) => entry.name)
  }

  async function load() {
    reads++
    const current = start()
    listed.value = null
    listError.value = null
    const group = groupId.value
    const node = nodeId.value
    if (!group || !enabled.value) return
    tableBuckets.ensure(group, node)
    try {
      const names = await read(group, node)
      if (current()) listed.value = [...new Set(names)].sort()
    } catch (cause) {
      if (current()) listError.value = failureText(cause)
    }
  }

  watch([groupId, nodeId, enabled, sessionEpoch], () => void load(), { immediate: true })

  // Null until the node named both its buckets and which of them hold tables.
  const names = computed(() => {
    if (listed.value === null || !tableBuckets.known(groupId.value, nodeId.value)) return null
    return listed.value.filter((name) => tableBuckets.kindOf(name, groupId.value, nodeId.value) === 'ordinary')
  })
  const error = computed(() => {
    const kinds = tableBuckets.failure(groupId.value, nodeId.value)
    return listError.value ?? (kinds ? `The node did not name its table buckets: ${kinds}` : null)
  })

  /**
   * Reads the node's buckets and their kinds again right before a request names `name`; the
   * reason it may not be named, or null while it still is an ordinary bucket of the group there.
   */
  async function confirm(name: string): Promise<string | null> {
    const group = groupId.value
    const node = nodeId.value
    const [epoch, asked] = [sessionEpoch.value, reads]
    if (!group) return 'No group is chosen.'
    // Another account, group or node, a newer list or a closed owner: nothing of it is used.
    const current = () => !disposed && epoch === sessionEpoch.value && asked === reads && group === groupId.value && node === nodeId.value
    try {
      const [fresh] = await Promise.all([read(group, node), tableBuckets.reload(group, node)])
      if (!current()) return 'The session or the bucket changed meanwhile.'
      listed.value = [...new Set(fresh)].sort()
      if (!fresh.includes(name)) return `${name} is no longer a bucket of the group on this node.`
      if (tableBuckets.kindOf(name, group, node) !== 'ordinary') return `${name} is not known as an ordinary bucket on this node.`
      return null
    } catch (cause) {
      return current() ? failureText(cause) : 'The session or the bucket changed meanwhile.'
    }
  }

  return { names, error, reload: load, confirm }
}
