// The applets of a group from every node that hosts applets for it, with pause and resume from a
// row. Each answer is bound to the session, the group and the read that asked for it; a node that
// does not answer stays unknown with its name. A change sends the revision it read to the host.
import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { askNodes, useHostNodes, type AskedNode } from '@/components/compute/starts/nodes'
import { nodeClientReady, nodeInfo, sessionEpoch } from '@/composables/aruna/state'
import { changeApplet, listApplets, type Applet } from '@/lib/api/applets'
import { appletFailure } from '@/lib/applets/outcome'

export type RowChange = 'pause' | 'resume'

export interface ChangeResult {
  ok: boolean
  text: string
  /** The node did not confirm the change; the list was read again. */
  unconfirmed?: boolean
}

const PAGE = 200

export function useHostedApplets(groupId: Ref<string>) {
  const nodes = useHostNodes()
  const items = shallowRef<Applet[]>([])
  const failed = ref<AskedNode[]>([])
  const loaded = ref(false)
  const loading = ref(false)
  const acting = ref('')
  let generation = 0
  let controller: AbortController | null = null

  async function reload() {
    controller?.abort()
    const id = ++generation
    const group = groupId.value
    const epoch = sessionEpoch.value
    if (!group) {
      items.value = []
      failed.value = []
      loaded.value = false
      return
    }
    const active = new AbortController()
    controller = active
    loading.value = true
    try {
      const found = await askNodes(nodes.value, (client, cursor, signal) => listApplets({ group_id: group, cursor, limit: PAGE }, client, signal), { epoch, signal: active.signal, pages: null })
      if (id !== generation) return
      // Another node may answer an older copy; the host node's answer wins over it.
      const here = nodeInfo.value?.node.peer_id ?? null
      const kept = new Map<string, Applet>()
      for (const { item, nodeId } of found.items) {
        if (!kept.has(item.applet_id) || (nodeId ?? here) === item.host_node) kept.set(item.applet_id, item)
      }
      items.value = [...kept.values()]
      failed.value = found.failed
      loaded.value = true
    } catch {
      // The session ended or a newer read took over; that read decides what shows.
    } finally {
      if (id === generation) loading.value = false
    }
  }

  watch([groupId, sessionEpoch, () => nodes.value.map((node) => node.nodeId).join()], () => {
    items.value = []
    failed.value = []
    loaded.value = false
    void reload()
  }, { immediate: true })

  onScopeDispose(() => {
    generation++
    controller?.abort()
  })

  /** Pauses or resumes on the host node; a change without an answer is read again, never resent. */
  async function change(target: Applet, what: RowChange): Promise<ChangeResult> {
    const epoch = sessionEpoch.value
    const group = groupId.value
    acting.value = target.applet_id
    try {
      const client = await nodeClientReady(target.host_node, epoch)
      const next = await changeApplet(target.applet_id, what, target.revision, client)
      if (epoch === sessionEpoch.value && group === groupId.value) items.value = items.value.map((item) => (item.applet_id === next.applet_id ? next : item))
      return { ok: true, text: what === 'pause' ? `${target.name} is paused. It serves nothing until it is resumed.` : `${target.name} is live again.` }
    } catch (error) {
      const failure = appletFailure(error)
      if (epoch === sessionEpoch.value) void reload()
      return { ok: false, text: failure.text, unconfirmed: failure.unconfirmed }
    } finally {
      acting.value = ''
    }
  }

  return { items, failed, loaded, loading, acting, reload, change }
}
