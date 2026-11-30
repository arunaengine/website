// The starts of a group's workflows from every node that hosts them, newest first: the first page of
// each node, as the runs list reads workflow runs. Bound to the session, the group and the read.
import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { sessionEpoch } from '@/composables/aruna/state'
import { listAutomationRuns, type AutomationRun } from '@/lib/api/automations'
import { askNodes, useHostNodes, type AskedNode } from './nodes'

/** A start and the node that answered for it, which is where its page reads it. */
export type HeldStart = AutomationRun & { holder: string | null }

const PAGE = 50

export function useHostedStarts(groupId: Ref<string>) {
  const nodes = useHostNodes()
  const items = shallowRef<HeldStart[]>([])
  const failed = ref<AskedNode[]>([])
  const truncated = ref<AskedNode[]>([])
  const loaded = ref(false)
  let generation = 0
  let controller: AbortController | null = null
  // Each node's own cursor of starts, for the next part.
  let cursors = new Map<string | null, string>()

  async function reload() {
    controller?.abort()
    const id = ++generation
    const group = groupId.value
    if (!group) {
      items.value = []
      failed.value = []
      truncated.value = []
      return
    }
    const active = new AbortController()
    controller = active
    try {
      const found = await askNodes(nodes.value, (client, cursor, signal) => listAutomationRuns({ group_id: group, cursor, limit: PAGE }, client, signal), { epoch: sessionEpoch.value, signal: active.signal, pages: 1 })
      if (id !== generation) return
      const seen = new Set<string>()
      items.value = found.items
        .filter((entry) => !seen.has(entry.item.firing_id) && Boolean(seen.add(entry.item.firing_id)))
        .map((entry) => ({ ...entry.item, holder: entry.nodeId }))
      failed.value = found.failed
      truncated.value = found.truncated
      cursors = found.cursors
      loaded.value = true
    } catch {
      // The session ended or a newer read took over.
    }
  }

  /** Reads the next page of every node that holds more, after the starts listed. */
  async function more() {
    const group = groupId.value
    if (!group || !cursors.size) return
    const id = generation
    const active = new AbortController()
    try {
      const found = await askNodes(nodes.value, (client, cursor, signal) => listAutomationRuns({ group_id: group, cursor, limit: PAGE }, client, signal), { epoch: sessionEpoch.value, signal: active.signal, pages: 1, from: cursors })
      if (id !== generation || group !== groupId.value) return
      const seen = new Set(items.value.map((entry) => entry.firing_id))
      items.value = [...items.value, ...found.items.filter((entry) => !seen.has(entry.item.firing_id) && Boolean(seen.add(entry.item.firing_id))).map((entry) => ({ ...entry.item, holder: entry.nodeId }))]
      cursors = found.cursors
      truncated.value = nodes.value.filter((node) => cursors.has(node.nodeId))
    } catch {
      // The session ended or a newer read took over.
    }
  }

  watch([groupId, sessionEpoch, () => nodes.value.map((node) => node.nodeId).join()], () => {
    items.value = []
    failed.value = []
    truncated.value = []
    loaded.value = false
    void reload()
  }, { immediate: true })

  onScopeDispose(() => {
    generation++
    controller?.abort()
  })

  return { items, failed, truncated, loaded, reload, more }
}
