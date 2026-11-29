// Every workflow of one group, read page by page from the connected node, so the Workflows list can
// count its states and find rows without asking again. Bound to the session, group and read.
import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { apiErrorMessage } from '@/lib/api'
import { deleteWorkflow, listWorkflows, type WorkflowSummary } from '@/lib/api/workflows'

/** The node names the workflow that starts by itself and holds this one (wire.rs `automation_id`). */
export type GroupWorkflow = WorkflowSummary & { automation_id?: string | null }

const PAGE = 200

// `everyGroup` lists every workflow the caller may read, the public ones of other groups too.
export function useGroupCatalog(groupId: Ref<string>, enabled: () => boolean, everyGroup = false) {
  const items = shallowRef<GroupWorkflow[]>([])
  const loaded = ref(false)
  const error = ref<string | null>(null)
  const removing = ref('')
  const removeError = ref<string | null>(null)
  let generation = 0
  let controller: AbortController | null = null

  async function reload() {
    controller?.abort()
    const id = ++generation
    const group = groupId.value
    const epoch = sessionEpoch.value
    error.value = null
    if ((!group && !everyGroup) || !enabled()) return
    const active = new AbortController()
    controller = active
    try {
      const client = await nodeClientReady(null, epoch, active.signal)
      const found: GroupWorkflow[] = []
      let cursor: string | undefined
      do {
        const page = await listWorkflows({ group_id: everyGroup ? undefined : group, cursor, limit: PAGE }, client, active.signal)
        found.push(...page.items)
        cursor = page.next_cursor ?? undefined
      } while (cursor)
      if (id !== generation) return
      items.value = found
      loaded.value = true
    } catch (cause) {
      if (id !== generation || active.signal.aborted) return
      error.value = apiErrorMessage(cause)
    }
  }

  watch([groupId, sessionEpoch, enabled], () => {
    items.value = []
    loaded.value = false
    void reload()
  }, { immediate: true })

  onScopeDispose(() => {
    generation++
    controller?.abort()
  })

  async function remove(workflow: WorkflowSummary) {
    removing.value = workflow.workflow_id
    removeError.value = null
    try {
      await deleteWorkflow(workflow.workflow_id, await nodeClientReady(null))
      await reload()
    } catch (cause) {
      removeError.value = apiErrorMessage(cause)
    } finally {
      removing.value = ''
    }
  }

  return { items, loaded, error, reload, remove, removing, removeError }
}
