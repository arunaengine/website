// Renames realm nodes and devices. The name lives in the replicated realm configuration, so the realm
// listing is read again afterwards; other nodes learn it a moment later.
import { authToken, request } from '@/composables/aruna/state'
import { apiRequest } from '@/lib/api'
import { useAruna } from '@/composables/useAruna'

const devicePath = (nodeId: string) => `/access/users/me/devices/${encodeURIComponent(nodeId)}`

export function useNodeNames() {
  const { loadInfo, realmInfo } = useAruna()

  async function save(path: string, name: string | null) {
    await request(path, { method: 'PATCH', body: JSON.stringify({ display_name: name }) })
    await loadInfo().catch(() => undefined)
  }

  // The silent connected node cannot list the realm again, so the new name is set in the list at hand.
  async function saveOn(baseUrl: string, nodeId: string, name: string | null) {
    await apiRequest(devicePath(nodeId), { method: 'PATCH', body: JSON.stringify({ display_name: name }) }, { baseUrl, token: authToken.value })
    const info = realmInfo.value
    if (info) realmInfo.value = { ...info, nodes: info.nodes.map((node) => (node.node_id === nodeId ? { ...node, display_name: name } : node)) }
  }

  return {
    /** A realm admin names any node; null resets it to the node's own name. */
    renameNode: (nodeId: string, name: string | null) => save(`/system/realm/nodes/${encodeURIComponent(nodeId)}`, name),
    /** The owner names an enrolled device, addressed by its node id, on another node when the connected one is silent. */
    renameDevice: (nodeId: string, name: string | null, baseUrl?: string) => (baseUrl ? saveOn(baseUrl, nodeId, name) : save(devicePath(nodeId), name)),
  }
}
