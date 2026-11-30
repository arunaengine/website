// Asks every node of the realm that can host workflows. A workflow and its runs live only on the node
// that made them and no node relays, so a group's list is the sum of all answers. A node that does
// not answer stays unknown, with its name, and never counts as a node without entries.
import { computed } from 'vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { ApiClientOptions } from '@/lib/api'
import type { CursorPage } from '@/lib/api/workflows'
import { isDesktop } from '@/lib/desktop'

export interface AskedNode {
  /** Null is the connected node. */
  nodeId: string | null
  name: string
}

export interface NodeAnswers<T> {
  items: Array<{ item: T; nodeId: string | null }>
  failed: AskedNode[]
  /** Nodes that hold more than the pages read. */
  truncated: AskedNode[]
  /** Where each node that holds more goes on; null is the connected node. */
  cursors: Map<string | null, string>
}

/** The connected node and every other server of the realm with a published API, as the runs list asks them. */
export function useHostNodes() {
  const { targets, displayName, localNodeId } = useRealmNodes()
  const desktop = isDesktop()
  return computed<AskedNode[]>(() => [
    { nodeId: null, name: displayName(localNodeId.value) },
    ...(desktop ? [] : targets.value.filter((node) => !node.isLocal && node.apiBase).map((node) => ({ nodeId: node.nodeId, name: node.name ?? node.label }))),
  ])
}

/**
 * Reads each node's pages; `pages` null reads until the node has no more. A failed node leaves its
 * items out and is named in `failed`. Throws only when the session ended or the signal aborted.
 */
export async function askNodes<T>(
  nodes: AskedNode[],
  read: (client: ApiClientOptions, cursor: string | undefined, signal: AbortSignal) => Promise<CursorPage<T>>,
  options: { epoch: number; signal: AbortSignal; pages: number | null; from?: Map<string | null, string> },
): Promise<NodeAnswers<T>> {
  // With `from`, only the nodes that hold more are asked, each from its own cursor.
  const asked = options.from ? nodes.filter((node) => options.from!.has(node.nodeId)) : nodes
  const answers = await Promise.all(asked.map(async (node) => {
    try {
      const client = await nodeClientReady(node.nodeId, options.epoch, options.signal)
      const items: T[] = []
      let cursor: string | undefined = options.from?.get(node.nodeId)
      let count = 0
      do {
        const page = await read(client, cursor, options.signal)
        items.push(...page.items)
        cursor = page.next_cursor ?? undefined
        count++
      } while (cursor && (options.pages === null || count < options.pages))
      return { node, items, cursor }
    } catch (error) {
      if (options.signal.aborted) throw error
      return { node, items: null, cursor: options.from?.get(node.nodeId) }
    }
  }))
  const cursors = new Map(answers.filter((answer) => answer.cursor).map((answer) => [answer.node.nodeId, answer.cursor!] as const))
  return {
    items: answers.flatMap((answer) => (answer.items ?? []).map((item) => ({ item, nodeId: answer.node.nodeId }))),
    failed: answers.filter((answer) => !answer.items).map((answer) => answer.node),
    truncated: answers.filter((answer) => answer.items && answer.cursor).map((answer) => answer.node),
    cursors,
  }
}
