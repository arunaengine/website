// The sync relationships that touch one bucket, outgoing and incoming. The
// backend lists only the relationships the caller created. The node that holds
// a bucket keeps both directions of its syncs, so a bucket hosted elsewhere is
// asked only there; the connected node would answer for its own same-named bucket.
import { computed, ref, type Ref } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { SyncRelationship } from '@/lib/api'
import { errorMessage } from '@/lib/utils'

export interface SyncRow {
  relationship: SyncRelationship
  direction: 'outgoing' | 'incoming'
}

export function useBucketSyncs(bucket: Ref<string>, nodeId: Ref<string | null>) {
  const { listSyncRelationships } = useAruna()
  const realmNodes = useRealmNodes()

  const outgoing = ref<SyncRelationship[]>([])
  const incoming = ref<SyncRelationship[]>([])
  /** Relationship id to hosting node id, for rows only a remote listing returned. */
  const hostedOn = ref<Record<string, string>>({})
  const loading = ref(false)
  const error = ref<string | null>(null)
  let sequence = 0

  const remoteApiBase = computed(() =>
    nodeId.value ? (realmNodes.nodeById(nodeId.value)?.apiBase ?? null) : null,
  )
  const rows = computed<SyncRow[]>(() => [
    ...outgoing.value.map((relationship) => ({ relationship, direction: 'outgoing' as const })),
    ...incoming.value.map((relationship) => ({ relationship, direction: 'incoming' as const })),
  ])

  /** Base-url override for a row the node holding the bucket answered for. */
  function hostOpts(relationshipId: string): { baseUrl?: string } {
    return hostedOn.value[relationshipId] && remoteApiBase.value
      ? { baseUrl: remoteApiBase.value }
      : {}
  }

  async function load(silent = false): Promise<number> {
    const request = ++sequence
    if (!silent) {
      loading.value = true
      error.value = null
    }
    const remote = nodeId.value && !realmNodes.isLocalNode(nodeId.value) ? nodeId.value : null
    const baseUrl = remote ? remoteApiBase.value : undefined
    try {
      if (remote && !baseUrl) throw new Error('no published API base')
      const response = await listSyncRelationships({ bucket: bucket.value, direction: 'both' }, baseUrl ? { baseUrl } : {})
      if (request !== sequence) return request
      outgoing.value = response.outgoing
      incoming.value = response.incoming
      const listed = [...response.outgoing, ...response.incoming]
      hostedOn.value = remote ? Object.fromEntries(listed.map((entry) => [entry.id, remote])) : {}
    } catch (err) {
      if (request !== sequence || silent) return request
      const asked = remote && !(err instanceof DOMException && err.name === 'AbortError')
      error.value = asked ? `Could not ask ${realmNodes.displayName(remote)} for its sync relationships` : errorMessage(err)
    } finally {
      if (request === sequence) loading.value = false
    }
    return request
  }

  function cancel() {
    sequence += 1
  }

  return {
    outgoing,
    incoming,
    rows,
    hostedOn,
    loading,
    error,
    remoteApiBase,
    hostOpts,
    load,
    cancel,
  }
}
