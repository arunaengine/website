// What a person may do with a workflow that starts by itself, and doing it once on its host node:
// ask for approval, pause, resume and delete. A call without an answer is never sent again by itself.
import { computed, ref, type Ref } from 'vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { automationRefusal, changeAutomation, deleteAutomation, type Automation } from '@/lib/api/automations'
import { refusalText } from '@/lib/automations/refusals'
import { mayDelete, mayPause, mayRequest, mayResume, type Access, type Features } from '@/lib/automations/rights'

export type LifecycleStep = 'request-approval' | 'pause' | 'resume'

const DONE: Record<LifecycleStep, (name: string) => string> = {
  'request-approval': (name) => `${name} waits for approval.`,
  pause: (name) => `Paused ${name}. It starts nothing until it is resumed.`,
  resume: (name) => `Resumed ${name}.`,
}

export function useWorkflowLifecycle(automation: Ref<Automation | null>, access: Ref<Access>, features: Ref<Features>, dirty: Ref<boolean>) {
  const acting = ref(false)
  const error = ref<string | null>(null)
  const found = () => automation.value

  const mayAsk = computed(() => Boolean(found()) && !dirty.value && mayRequest(found()!, access.value, features.value))
  const mayStop = computed(() => Boolean(found()) && mayPause(found()!, access.value))
  const mayGoOn = computed(() => Boolean(found()) && mayResume(found()!, access.value, features.value))
  const mayRemove = computed(() => Boolean(found()) && mayDelete(found()!, access.value))

  function failed(cause: unknown, what: string) {
    const refused = automationRefusal(cause)
    error.value = refused ? refusalText(refused, 'workflow') : `The node did not answer, so ${what} is not confirmed. Look at the workflow again before you try once more.`
  }

  /** One step of its life; answers the node's record and one line that says what happened. */
  async function step(kind: LifecycleStep): Promise<{ automation: Automation; note: string } | null> {
    const subject = found()
    if (!subject || acting.value) return null
    acting.value = true
    error.value = null
    try {
      const answer = await changeAutomation(subject.automation_id, kind, subject.revision, await nodeClientReady(subject.host_node || null))
      return { automation: answer, note: DONE[kind](answer.name) }
    } catch (cause) {
      failed(cause, 'this')
      return null
    } finally {
      acting.value = false
    }
  }

  /** Deletes it on its host node; true once the node said so. */
  async function remove(): Promise<boolean> {
    const subject = found()
    if (!subject || acting.value) return false
    acting.value = true
    error.value = null
    try {
      await deleteAutomation(subject.automation_id, await nodeClientReady(subject.host_node || null))
      return true
    } catch (cause) {
      failed(cause, 'the delete')
      return false
    } finally {
      acting.value = false
    }
  }

  return { acting, error, mayAsk, mayStop, mayGoOn, mayRemove, step, remove }
}
