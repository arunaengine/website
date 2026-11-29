// The nodes that host applets for a group: each node of the realm is asked for its applet settings
// with the group, and only one that hosts and has applets on for the group counts. A node that does
// not answer is named and stays unknown, never a node without hosting.
import { ref, shallowRef, watch, type Ref } from 'vue'
import { askNodes, useHostNodes } from '@/components/compute/starts/nodes'
import { sessionEpoch } from '@/composables/aruna/state'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { ChoiceState } from '@/composables/useStudioChoices'
import { getAppletSettings, type AppletSettings } from '@/lib/api/applets'

export interface HostChoice {
  /** Null is the connected node. */
  nodeId: string | null
  /** The node's own id, as an applet's `host_node` names it. */
  peer: string
  name: string
  domain: string
  settings: AppletSettings
}

export function useHosting(groupId: Ref<string>) {
  const askable = useHostNodes()
  const { localNodeId } = useRealmNodes()
  const hosts = shallowRef<HostChoice[]>([])
  const hostState = ref<ChoiceState>('loading')
  const hostsUnread = ref<string[]>([])
  let generation = 0

  async function load() {
    const id = ++generation
    const group = groupId.value
    const epoch = sessionEpoch.value
    hostState.value = 'loading'
    if (!group) return
    try {
      const nodes = askable.value
      const answers = await askNodes(nodes, async (client, _cursor, signal) => ({ items: [await getAppletSettings(group, client, signal)], next_cursor: null, total: null }), { epoch, signal: new AbortController().signal, pages: 1 })
      if (id !== generation || epoch !== sessionEpoch.value) return
      hosts.value = answers.items.flatMap(({ item, nodeId }) => {
        if (!item.hosting || item.feature_on !== true) return []
        const name = nodes.find((node) => node.nodeId === nodeId)?.name ?? 'A node'
        return [{ nodeId, peer: nodeId ?? localNodeId.value ?? '', name, domain: item.hosting.applet_domain, settings: item }]
      })
      hostsUnread.value = answers.failed.map((node) => node.name)
      hostState.value = 'ready'
    } catch {
      if (id === generation) hostState.value = 'failed'
    }
  }

  watch([groupId, sessionEpoch, () => askable.value.map((node) => node.nodeId).join()], () => void load(), { immediate: true })
  return { hosts, hostState, hostsUnread, reload: load }
}
