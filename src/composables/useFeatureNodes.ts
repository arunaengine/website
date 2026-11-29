// The features in effect on every node of the realm for one group, or at realm level. A node that
// did not answer stays a null cell; devices are left out.
import { computed, ref, watch } from 'vue'
import type { EffectiveFeatures, FeatureKey, FeatureState } from '@/lib/api'
import type { NodeView } from '@/lib/featurePolicy'
import { featureAnswer, featureLoad, loadFeatures, reloadFeatures, type FeatureLoad } from './aruna/effectiveFeatures'
import { nodeInfo, sessionEpoch } from './aruna/state'
import { useRealmNodes } from './useRealmNodes'

export interface FeatureNode {
  id: string
  name: string
  answer: EffectiveFeatures | null
  load: FeatureLoad
}

/** Counts saved policies, so every view reads the nodes again after one. */
export const policySaves = ref(0)

export function useFeatureNodes(group: () => string | null) {
  const { nodes } = useRealmNodes()
  const ids = computed(() => {
    const listed = nodes.value.filter((node) => node.kind !== 'user').map((node) => node.nodeId)
    const local = nodeInfo.value?.node.peer_id
    return listed.length ? listed : local ? [local] : []
  })
  const nameOf = (id: string) => nodes.value.find((node) => node.nodeId === id)?.label ?? 'This node'

  watch([() => ids.value.join(), group, sessionEpoch], () => ids.value.forEach((id) => void loadFeatures(group(), id)), { immediate: true })
  watch(policySaves, () => ids.value.forEach((id) => void reloadFeatures(group(), id)))

  const list = computed<FeatureNode[]>(() =>
    ids.value.map((id) => ({ id, name: nameOf(id), answer: featureAnswer(group(), id), load: featureLoad(group(), id) })),
  )
  /** Nodes whose read failed; a node without the route is older, not silent. */
  const silent = computed(() => list.value.filter((node) => node.load === 'failed'))
  const loading = computed(() => list.value.some((node) => node.load === 'loading' || node.load === 'idle'))

  function cells(key: FeatureKey): (FeatureState | null)[] {
    return list.value.map((node) => node.answer?.features[key] ?? null)
  }

  /** Each node's own off list, or null while it cannot read the realm settings or did not answer. */
  const views = computed<NodeView[]>(() =>
    list.value.map((node) => {
      const states = Object.entries(node.answer?.features ?? {})
      const readable = node.answer && !states.some(([, state]) => state.state === 'unknown')
      return { id: node.id, name: node.name, off: readable ? states.filter(([, state]) => state.reason === 'node').map(([key]) => key as FeatureKey) : null }
    }),
  )

  function retry() {
    for (const node of silent.value) void reloadFeatures(group(), node.id)
  }

  return { list, silent, loading, cells, views, retry }
}
