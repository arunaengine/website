// The failed task of a failed workflow run, with the last lines the node kept of its stderr, read
// from the node that holds the run. Bound to the session and the run asked for; a read that fails
// says so and never turns into a task that wrote nothing.
import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { getTaskLogs, listWorkflowTasks, type WorkflowTask } from '@/lib/api/workflows'

const SHOWN_LINES = 20
// The node keeps at most 64 KiB of a stream and answers at most that much per read.
const MOST_READS = 4
// Words a tool writes on the lines that say why it stopped.
const FAILURE = /\b(error|fatal|failed|failure|exception|traceback|killed|panic|aborted)\b/i

export interface FailedTask {
  task: WorkflowTask
  /** Further failed tasks of the run, shown on its own page. */
  others: number
  lines: Array<{ text: string; failure: boolean }>
}

export type FailedState = 'off' | 'loading' | 'ready' | 'none' | 'error'

export function useFailedTask(target: () => { runId: string; nodeId: string | null } | null) {
  const state = ref<FailedState>('off')
  const found = shallowRef<FailedTask | null>(null)
  let generation = 0

  async function read(runId: string, nodeId: string | null) {
    const id = ++generation
    const epoch = sessionEpoch.value
    const current = () => id === generation && epoch === sessionEpoch.value
    state.value = 'loading'
    found.value = null
    try {
      const client = await nodeClientReady(nodeId, epoch)
      const page = await listWorkflowTasks(runId, { state: 'failed', limit: 1 }, client)
      const task = page.items[0]
      if (!current()) return
      if (!task) {
        state.value = 'none'
        return
      }
      let text = ''
      let offset = 0
      for (let reads = 0; reads < MOST_READS; reads++) {
        const chunk = await getTaskLogs(runId, task.task_id, { stream: 'stderr', offset }, client)
        text += chunk.text
        if (chunk.complete || chunk.next_offset <= offset) break
        offset = chunk.next_offset
      }
      if (!current()) return
      const lines = text.trim() ? text.replace(/\n+$/, '').split('\n').slice(-SHOWN_LINES) : []
      found.value = { task, others: Math.max(0, (page.total ?? 1) - 1), lines: lines.map((line) => ({ text: line, failure: FAILURE.test(line) })) }
      state.value = 'ready'
    } catch {
      if (current()) state.value = 'error'
    }
  }

  watch(() => {
    const asked = target()
    return asked ? `${asked.runId}|${asked.nodeId ?? ''}|${sessionEpoch.value}` : ''
  }, (key) => {
    const asked = target()
    if (key && asked) return void read(asked.runId, asked.nodeId)
    generation++
    state.value = 'off'
    found.value = null
  }, { immediate: true })
  onScopeDispose(() => generation++)

  return { state, found }
}
