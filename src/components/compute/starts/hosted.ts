// The workflows of a group that start by themselves, from every node that hosts them, with pause,
// resume and delete. Each answer is bound to the session, the group and the read that asked for it;
// a change sends the revision it read and keeps the record the node answered.
import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { changeAutomation, deleteAutomation, listAutomations, type Automation } from '@/lib/api/automations'
import { failureOf } from '@/lib/automations/outcome'
import { askNodes, useHostNodes, type AskedNode } from './nodes'

export type HostedChange = 'pause' | 'resume' | 'delete'

export interface ChangeResult {
  ok: boolean
  text: string
}

const PAGE = 200

export function useHostedWorkflows(groupId: Ref<string>) {
  const nodes = useHostNodes()
  const items = shallowRef<Automation[]>([])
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
      const found = await askNodes(nodes.value, (client, cursor, signal) => listAutomations({ group_id: group, cursor, limit: PAGE }, client, signal), { epoch, signal: active.signal, pages: null })
      if (id !== generation) return
      const seen = new Set<string>()
      items.value = found.items.map((entry) => entry.item).filter((item) => item.lifecycle !== 'removed' && !seen.has(item.automation_id) && Boolean(seen.add(item.automation_id)))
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

  function replace(next: Automation) {
    items.value = items.value.map((item) => (item.automation_id === next.automation_id ? next : item))
  }

  /** Pauses, resumes or deletes on the hosting node; a change without an answer is read again, never resent. */
  async function change(target: Automation, what: HostedChange): Promise<ChangeResult> {
    const epoch = sessionEpoch.value
    const group = groupId.value
    acting.value = target.automation_id
    try {
      const client = await nodeClientReady(target.host_node, epoch)
      if (what === 'delete') {
        await deleteAutomation(target.automation_id, client)
        if (epoch === sessionEpoch.value && group === groupId.value) items.value = items.value.filter((item) => item.automation_id !== target.automation_id)
        return { ok: true, text: `${target.name} is deleted.` }
      }
      const next = await changeAutomation(target.automation_id, what, target.revision, client)
      if (epoch === sessionEpoch.value && group === groupId.value) replace(next)
      return { ok: true, text: what === 'pause' ? `${target.name} is paused. It starts nothing until it is resumed.` : `${target.name} is on again.` }
    } catch (error) {
      const failure = failureOf(error, 'workflow')
      if (epoch === sessionEpoch.value) void reload()
      return { ok: false, text: failure.text }
    } finally {
      acting.value = ''
    }
  }

  return { items, failed, loaded, loading, acting, reload, change }
}
