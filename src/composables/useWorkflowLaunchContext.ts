// The data a workflow run starts from, handed from Data or a dataset to the launch page. It lives
// only in memory, belongs to one workflow and session, and is gone once the launch page takes it
// or the session changes. Each pick keeps its exact version and the node that holds it.
import { effectScope, shallowRef, watch } from 'vue'
import { useAruna } from '@/composables/useAruna'
import type { LaunchItem } from '@/lib/workflows/launchMatch'

export type { LaunchItem } from '@/lib/workflows/launchMatch'

export interface LaunchHandoff {
  workflowId: string
  epoch: number
  origin: 'data' | 'dataset'
  /** The group the data belongs to, when the source names it. */
  groupId: string | null
  items: LaunchItem[]
}

const held = shallowRef<LaunchHandoff | null>(null)
let installed = false

function install() {
  if (installed) return
  installed = true
  effectScope(true).run(() => {
    const { sessionEpoch } = useAruna()
    watch(sessionEpoch, (epoch) => {
      if (held.value && held.value.epoch !== epoch) held.value = null
    })
  })
}

export function useWorkflowLaunchContext() {
  install()
  const { sessionEpoch } = useAruna()

  /** Keeps the picks for the launch of one workflow; a later stash replaces an earlier one. */
  function stash(workflowId: string, items: readonly LaunchItem[], origin: LaunchHandoff['origin'], groupId: string | null = null) {
    held.value = { workflowId, epoch: sessionEpoch.value, origin, groupId, items: items.map((item) => ({ ...item })) }
  }

  /** The picks for this workflow in this session, once; anything held is dropped either way. */
  function take(workflowId: string): LaunchHandoff | null {
    const found = held.value
    held.value = null
    return found && found.workflowId === workflowId && found.epoch === sessionEpoch.value ? found : null
  }

  function clear() {
    held.value = null
  }

  return { held, stash, take, clear }
}
