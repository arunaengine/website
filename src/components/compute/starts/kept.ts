// The events the node keeps for a workflow, read from the node that hosts it when `wanted` holds, so
// Run again can tell whether the event of a start is still there. Null while unknown or not read.
import { onScopeDispose, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { listKeptEvents, type KeptEvent } from '@/lib/api/automations'

export function useKeptEvents(automationId: Ref<string | null>, nodeId: Ref<string | null>, wanted: Ref<boolean>) {
  const kept = shallowRef<KeptEvent[] | null>(null)
  let generation = 0

  watch([automationId, nodeId, wanted, sessionEpoch], async () => {
    const id = ++generation
    kept.value = null
    const asked = automationId.value
    if (!asked || !wanted.value) return
    const epoch = sessionEpoch.value
    try {
      const found = await listKeptEvents(asked, await nodeClientReady(nodeId.value, epoch))
      if (id === generation) kept.value = found
    } catch {
      // Unknown stays unknown: no Run again and no line about the event.
    }
  }, { immediate: true })
  onScopeDispose(() => generation++)

  return kept
}
