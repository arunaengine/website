// Before a workflow is deleted: the visible automations that start it, wait for its runs or pin it,
// read from every host node for each group the caller sees. A node or read that fails is said, so
// an unchecked list never reads as "no automation uses it".
import { ref, watch, type Ref } from 'vue'
import { askNodes, type AskedNode } from '@/components/compute/starts/nodes'
import { listAutomations, type AutomationSpec } from '@/lib/api/automations'

export interface DeleteTarget {
  workflowId: string
  groupId: string
}

export function useWorkflowDeleteCheck(options: {
  /** The workflow about to be deleted; null while no delete is asked. */
  target: Ref<DeleteTarget | null>
  epoch: Ref<number>
  hostNodes: Ref<AskedNode[]>
  /** The other groups the caller sees, whose automations may use the workflow too. */
  groupIds: Ref<string[]>
  /** The realm has host nodes that were not asked, as in the desktop, which asks only its own. */
  leftOut?: Ref<boolean>
}) {
  const note = ref('')
  const checking = ref(false)

  // Nodes and groups that become known after the dialog opened are asked as well.
  const asked = () => JSON.stringify([options.hostNodes.value.map((node) => node.nodeId), options.groupIds.value, options.leftOut?.value ?? false])
  watch([() => JSON.stringify(options.target.value), options.epoch, asked], async (_, __, cleanup) => {
    const target = options.target.value
    note.value = ''
    checking.value = false
    if (!target) return
    const read = new AbortController()
    cleanup(() => read.abort())
    const workflowId = target.workflowId
    const references = (spec: AutomationSpec) => spec.stages.some((stage) => stage.kind === 'run' && stage.workflow_id === workflowId)
      || spec.triggers.some((trigger) => trigger.kind === 'run_finished' && trigger.workflow_id === workflowId)
      || spec.scope.workflows.some((pin) => pin.workflow_id === workflowId)
    checking.value = true
    note.value = 'Checking visible automations.'
    try {
      const groups = new Set([target.groupId, ...options.groupIds.value])
      const pages = await Promise.all([...groups].map((group) => askNodes(options.hostNodes.value,
        (client, cursor, signal) => listAutomations({ group_id: group, cursor, limit: 200 }, client, signal),
        { epoch: options.epoch.value, signal: read.signal, pages: null })))
      if (read.signal.aborted) return
      const names = new Map<string, string>()
      for (const { items } of pages) for (const { item } of items) {
        if (item.workflow_id === workflowId || references(item.spec) || (item.pending && references(item.pending.spec))) names.set(item.automation_id, item.name)
      }
      note.value = [
        names.size ? `Used by these automations: ${[...names.values()].sort().join(', ')}.` : '',
        pages.some((page) => page.failed.length) ? 'Some automations could not be checked.' : '',
        options.leftOut?.value ? 'Automations on other nodes were not checked.' : '',
      ].filter(Boolean).join(' ')
    } catch {
      if (!read.signal.aborted) note.value = 'Automations could not be checked.'
    } finally {
      if (!read.signal.aborted) checking.value = false
    }
  }, { immediate: true })

  return { note, checking }
}
