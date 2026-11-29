// One start of a workflow, read from the node that hosts it, with its workflow, and the changes a
// person makes to it. Answers stay bound to the session, the run and the read; a change whose answer
// does not come is said to be unconfirmed, the run is read again, and nothing is sent twice.
import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import {
  automationRefusal,
  cancelAutomationRun,
  decideRunStage,
  getAutomation,
  getAutomationRun,
  resolveRunStage,
  resumeAutomationRun,
  type Automation,
  type AutomationRun,
} from '@/lib/api/automations'
import { failureOf } from '@/lib/automations/outcome'
import { refusalText } from '@/lib/automations/refusals'
import { runEnded, runRejected } from '@/lib/automations/states'
import { follow, onWake } from '@/lib/poll'

export type RunChange = { kind: 'cancel' } | { kind: 'resume' } | { kind: 'resolve'; stage: string; done: boolean; note: string } | { kind: 'decide'; stage: string; approve: boolean; note: string }

export function useStartRun(runId: Ref<string>, nodeId: Ref<string | null>) {
  const run = shallowRef<AutomationRun | null>(null)
  /** The workflow, or null when it was deleted or could not be read. */
  const automation = shallowRef<Automation | null>(null)
  const automationGone = ref(false)
  const loadState = ref<'loading' | 'ready' | 'missing' | 'error'>('loading')
  const error = ref<string | null>(null)
  const acting = ref('')
  let generation = 0

  async function read(silent = false) {
    const id = ++generation
    const asked = runId.value
    const epoch = sessionEpoch.value
    if (!silent) loadState.value = run.value ? 'ready' : 'loading'
    try {
      const client = await nodeClientReady(nodeId.value, epoch)
      const found = await getAutomationRun(asked, client)
      if (id !== generation) return
      run.value = found
      loadState.value = 'ready'
      error.value = null
      if (automation.value?.automation_id !== found.automation_id || !silent) await readWorkflow(found.automation_id, client, id)
    } catch (cause) {
      if (id !== generation) return
      const refusal = automationRefusal(cause)
      if (refusal?.kind === 'not_found') {
        run.value = null
        loadState.value = 'missing'
      } else if (!run.value) {
        loadState.value = 'error'
        error.value = refusal ? refusalText(refusal, 'run') : 'The node that holds this run did not answer.'
      }
    }
  }

  async function readWorkflow(automationId: string, client: Awaited<ReturnType<typeof nodeClientReady>>, id: number) {
    try {
      const found = await getAutomation(automationId, client)
      if (id !== generation) return
      automation.value = found
      automationGone.value = false
    } catch (cause) {
      if (id !== generation) return
      automation.value = null
      automationGone.value = automationRefusal(cause)?.kind === 'not_found'
    }
  }

  watch([runId, nodeId, sessionEpoch], () => {
    run.value = null
    automation.value = null
    void read()
  }, { immediate: true })

  // A run that goes on is read again now and then; an ended one only on wake.
  const stopFollow = follow(() => read(true), () => (run.value && !runEnded(run.value.state) ? 10_000 : 60_000), () => Boolean(acting.value))
  const stopWake = onWake(() => void read(true))
  onScopeDispose(() => {
    generation++
    stopFollow()
    stopWake()
  })

  /** Sends one change once; the answer replaces the run, a refusal or a lost answer reads it again. */
  async function change(what: RunChange): Promise<{ ok: boolean; text: string }> {
    const current = run.value
    if (!current) return { ok: false, text: 'This run is not loaded.' }
    const epoch = sessionEpoch.value
    acting.value = what.kind
    try {
      const client = await nodeClientReady(nodeId.value, epoch)
      const id = current.firing_id
      const next = what.kind === 'cancel' ? await cancelAutomationRun(id, client)
        : what.kind === 'resume' ? await resumeAutomationRun(id, client)
          : what.kind === 'resolve' ? await resolveRunStage(id, { stage: what.stage, done: what.done, note: what.note || null }, client)
            : await decideRunStage(id, what.stage, what.approve, what.note || null, client)
      if (epoch === sessionEpoch.value && runId.value === id) {
        generation++
        run.value = next
      }
      return { ok: true, text: doneText(what, next, runRejected(current)) }
    } catch (cause) {
      const failure = failureOf(cause, what.kind === 'decide' || what.kind === 'resolve' ? 'step' : 'run')
      if (epoch === sessionEpoch.value) void read(true)
      return { ok: false, text: failure.text }
    } finally {
      acting.value = ''
    }
  }

  return { run, automation, automationGone, loadState, error, acting, reload: () => read(), change }
}

function doneText(what: RunChange, next: AutomationRun, rejected: boolean): string {
  switch (what.kind) {
    case 'cancel':
      return next.state === 'cancelling' ? 'The run is stopping. Running workflow runs were asked to stop.' : 'The run is canceled.'
    case 'resume':
      // The node asks a rejected approval again on resume.
      return rejected ? 'The run goes on. A group admin decides the rejected step again.' : 'The run goes on from its failed steps. Completed steps keep their receipts.'
    case 'resolve':
      return `Step ${what.stage} is resolved.`
    case 'decide':
      return what.approve ? `Step ${what.stage} is approved.` : `Step ${what.stage} is rejected.`
  }
}
