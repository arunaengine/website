// Per-bucket reference visibility shared by the data manager and the object
// picker: ONE cursor-following /data/staging/references load per opened bucket
// feeds the row indicators, the preview origin line and the header stats.
import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useAruna } from './useAruna'
import { signedInEpoch } from './aruna/state'
import { aggregateReferences } from '@/lib/references'
import type { StagingReferenceEntry } from '@/lib/api'
import { errorMessage } from '@/lib/utils'

export type StagingReferencesStatus = 'unknown' | 'loading' | 'loaded' | 'error'

// `nodeId`: the node holding the bucket; null or none is the connected node.
export function useStagingReferences(bucket: Ref<string>, active?: Ref<boolean>, nodeId?: Ref<string | null>) {
  const { authToken, listStagingReferences } = useAruna()

  const entries = ref<StagingReferenceEntry[]>([])
  // False when the node may miss referenced files, so counts are a lower bound.
  const complete = ref(true)
  const loading = ref(false)
  const status = ref<StagingReferencesStatus>('unknown')
  const error = ref<string | null>(null)
  let requestId = 0
  let controller: AbortController | undefined

  async function load() {
    const id = ++requestId
    controller?.abort()
    controller = undefined
    entries.value = []
    complete.value = true
    loading.value = false
    status.value = 'unknown'
    error.value = null
    if (!bucket.value || !authToken.value) return
    if (active && !active.value) return
    controller = new AbortController()
    const signal = controller.signal
    loading.value = true
    status.value = 'loading'
    try {
      const result = await listStagingReferences(bucket.value, undefined, signal, nodeId?.value)
      if (id !== requestId) return
      entries.value = result.entries
      complete.value = result.complete
      status.value = 'loaded'
    } catch (caught) {
      if (id !== requestId || signal.aborted) return
      error.value = errorMessage(caught)
      status.value = 'error'
    } finally {
      if (id === requestId) loading.value = false
    }
  }

  watch([bucket, () => active?.value, () => nodeId?.value, signedInEpoch], () => void load(), { immediate: true })
  onScopeDispose(() => controller?.abort())

  const referencedByKey = computed(() => {
    const map = new Map<string, StagingReferenceEntry>()
    for (const entry of entries.value) {
      if (entry.referenced) map.set(entry.key, entry)
    }
    return map
  })

  function keyIsReferenced(key: string): boolean {
    return referencedByKey.value.has(key)
  }

  // Folder rows: some referenced key lives under the folder prefix.
  function prefixHasReferences(prefix: string): boolean {
    for (const key of referencedByKey.value.keys()) {
      if (key.startsWith(prefix)) return true
    }
    return false
  }

  const stats = computed(() => aggregateReferences(entries.value))

  return {
    loading,
    status,
    error,
    entries,
    complete,
    referencedByKey,
    keyIsReferenced,
    prefixHasReferences,
    stats,
    reload: load,
  }
}
