// Sign-ins and keys live on the node that made them, so each realm node is asked for its own,
// as ConnectTools asks for keys. A node that does not answer stays named: its rows are unknown.
import { computed, ref, watch, type Ref } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { THIS_COMPUTER, useRealmNodes } from '@/composables/useRealmNodes'
import { apiErrorMessage, type ApiClientOptions } from '@/lib/api'
import { isDesktop } from '@/lib/desktop'

export interface ListNode {
  nodeId: string
  label: string
  title?: string
  /** The node this portal is connected to. */
  local: boolean
  client: ApiClientOptions
}

/** The realm nodes the browser can ask; without a realm list, the connected node alone. */
export function useListNodes() {
  const { apiBaseUrl, authToken } = useAruna()
  const { nodes } = useRealmNodes()
  return computed<ListNode[]>(() => {
    const realm = nodes.value
      .filter((node) => node.kind !== 'user' && (node.isLocal || node.apiBase))
      .map((node) => ({
        nodeId: node.nodeId,
        label: node.label,
        title: node.title,
        local: node.isLocal,
        client: { baseUrl: node.isLocal ? apiBaseUrl.value : node.apiBase!, token: authToken.value },
      }))
    if (realm.some((node) => node.local)) return realm
    return [{ nodeId: '', label: isDesktop() ? THIS_COMPUTER : 'This node', local: true, client: { baseUrl: apiBaseUrl.value, token: authToken.value } }, ...realm]
  })
}

export interface NodeRow<T> {
  node: ListNode
  item: T
}

/** Lists of the nodes in `nodes` except the connected one, which its own panel reads. */
export function useNodeLists<T>(nodes: Ref<ListNode[]>, read: (client: ApiClientOptions) => Promise<T[]>) {
  const { currentUser } = useAruna()
  const lists = ref<Record<string, T[]>>({}) as Ref<Record<string, T[]>>
  const errors = ref<Record<string, string>>({})
  const others = computed(() => nodes.value.filter((node) => !node.local))
  let generation = 0

  async function readNode(node: ListNode, mine: number): Promise<void> {
    try {
      const found = await read(node.client)
      if (mine !== generation) return
      lists.value = { ...lists.value, [node.nodeId]: found }
      const { [node.nodeId]: _gone, ...rest } = errors.value
      errors.value = rest
    } catch (cause) {
      if (mine !== generation) return
      errors.value = { ...errors.value, [node.nodeId]: apiErrorMessage(cause) }
    }
  }

  async function load(): Promise<void> {
    const mine = ++generation
    lists.value = {}
    errors.value = {}
    if (!currentUser.value) return
    await Promise.all(others.value.map((node) => readNode(node, mine)))
  }

  /** Reads one node again and keeps the others. */
  function reload(nodeId: string): Promise<void> {
    const node = others.value.find((entry) => entry.nodeId === nodeId)
    return node ? readNode(node, generation) : Promise.resolve()
  }

  watch([() => others.value.map((node) => `${node.nodeId}@${node.client.baseUrl}`).join(' '), () => currentUser.value?.id], () => void load(), { immediate: true })

  const rows = computed<NodeRow<T>[]>(() => others.value.flatMap((node) => (lists.value[node.nodeId] ?? []).map((item) => ({ node, item }))))
  const failed = computed(() => others.value.filter((node) => errors.value[node.nodeId]))
  const loaded = computed(() => others.value.every((node) => lists.value[node.nodeId] || errors.value[node.nodeId]))
  return { rows, failed, loaded, load, reload }
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names: readonly string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '')
}
