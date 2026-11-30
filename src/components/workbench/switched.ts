// The line an address shows when it names a part of the Workbench whose feature is off for the group:
// what is off and who turned it off, in the words of the page a feature that is off opens.
import { computed, type ComputedRef } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { nodeInfo } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { activeGroupId } from '@/composables/useGroupSelection'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { reasonWords } from '@/lib/featurePolicy'
import { featureInfo, featureVerb, type PortalFeature } from '@/lib/features'

/** The words for a feature the address asks for that is off; null while it is on or not known. */
export function useOffWords(key: () => PortalFeature | null): ComputedRef<string | null> {
  const { stateOf } = usePortalFeatures()
  const { displayName } = useRealmNodes()
  const { myGroups } = useAruna()
  return computed(() => {
    const wanted = key()
    const info = wanted ? featureInfo(wanted) : undefined
    const state = info ? stateOf(info.key) : null
    if (!info || state?.state !== 'off') return null
    const group = myGroups.value.find((entry) => entry.id === activeGroupId.value)?.name ?? null
    return `${info.label} ${featureVerb(info)} off. ${reasonWords(info, state, displayName(nodeInfo.value?.node.peer_id), group)}`
  })
}

/**
 * The Monitor section of a feature, while the section shows there or the Monitor can say that the
 * feature is off; null while the person's own settings hide it, so no link leads to nothing.
 */
export function useSectionLink(key: PortalFeature, hash: string): ComputedRef<RouteLocationRaw | null> {
  const { shown, stateOf } = usePortalFeatures()
  return computed(() => (shown(key) || stateOf(key)?.state === 'off' ? { name: 'compute', query: { tab: 'monitor' }, hash } : null))
}
