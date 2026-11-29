// The events of one workflow on the node that hosts it: the kept events (at most 100, no paging on
// the node) and the starts that events made, with the start of kept events and Resume. Answers stay
// bound to the session, the workflow and the read; a start without an answer is never sent again.
import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import {
  automationRefusal,
  changeAutomation,
  getAutomation,
  listAutomationRuns,
  listKeptEvents,
  startKeptEvents,
  type Automation,
  type AutomationRun,
  type KeptEvent,
} from '@/lib/api/automations'
import { fromEvent } from '@/lib/automations/listing'
import { failureOf } from '@/lib/automations/outcome'
import { refusalText } from '@/lib/automations/refusals'

/** The node answers at most this many kept events and no cursor (events.rs). */
export const KEPT_LIMIT = 100

export interface EventsResult {
  ok: boolean
  text: string
  started: AutomationRun[]
  skipped: AutomationRun[]
}

export function useWorkflowEvents(automationId: Ref<string>, nodeId: Ref<string | null>) {
  const automation = shallowRef<Automation | null>(null)
  const kept = shallowRef<KeptEvent[]>([])
  const runs = shallowRef<AutomationRun[]>([])
  const loadState = ref<'loading' | 'ready' | 'missing' | 'error'>('loading')
  const error = ref<string | null>(null)
  const acting = ref('')
  let generation = 0

  async function reload() {
    const id = ++generation
    const asked = automationId.value
    const epoch = sessionEpoch.value
    if (!automation.value) loadState.value = 'loading'
    try {
      const client = await nodeClientReady(nodeId.value, epoch)
      const [found, events, started] = await Promise.all([
        getAutomation(asked, client),
        listKeptEvents(asked, client),
        allRuns(asked, client),
      ])
      if (id !== generation) return
      automation.value = found
      kept.value = events
      runs.value = started.filter(fromEvent)
      loadState.value = 'ready'
      error.value = null
    } catch (cause) {
      if (id !== generation) return
      const refusal = automationRefusal(cause)
      if (refusal?.kind === 'not_found') loadState.value = 'missing'
      else if (!automation.value) {
        loadState.value = 'error'
        error.value = refusal ? refusalText(refusal, 'workflow') : 'The node that hosts this workflow did not answer.'
      }
    }
  }

  watch([automationId, nodeId, sessionEpoch], () => {
    automation.value = null
    kept.value = []
    runs.value = []
    void reload()
  }, { immediate: true })
  onScopeDispose(() => generation++)

  /** Starts the chosen kept events once each; a repeat answers the same run. */
  async function start(ids: string[]): Promise<EventsResult> {
    const epoch = sessionEpoch.value
    acting.value = 'start'
    try {
      const client = await nodeClientReady(nodeId.value, epoch)
      const answered = await startKeptEvents(automationId.value, ids, client)
      const started = answered.filter((run) => run.state !== 'skipped')
      const skipped = answered.filter((run) => run.state === 'skipped')
      const head = started.length ? `${started.length} ${started.length === 1 ? 'run' : 'runs'} started.` : 'No run started.'
      const tail = skipped.length ? ` ${skipped.length} ${skipped.length === 1 ? 'event did' : 'events did'} not meet the conditions.` : ''
      return { ok: true, text: head + tail, started, skipped }
    } catch (cause) {
      return { ok: false, text: failureOf(cause, 'event').text, started: [], skipped: [] }
    } finally {
      acting.value = ''
      if (epoch === sessionEpoch.value) await reload()
    }
  }

  /** Resumes the workflow; it starts nothing kept by itself. */
  async function resume(): Promise<{ ok: boolean; text: string }> {
    const current = automation.value
    if (!current) return { ok: false, text: 'This workflow is not loaded.' }
    const epoch = sessionEpoch.value
    acting.value = 'resume'
    try {
      const next = await changeAutomation(current.automation_id, 'resume', current.revision, await nodeClientReady(nodeId.value, epoch))
      if (epoch === sessionEpoch.value && automationId.value === next.automation_id) automation.value = next
      return { ok: true, text: `${current.name} is on again. Choose the kept events to start.` }
    } catch (cause) {
      if (epoch === sessionEpoch.value) void reload()
      return { ok: false, text: failureOf(cause, 'workflow').text }
    } finally {
      acting.value = ''
    }
  }

  return { automation, kept, runs, loadState, error, acting, reload, start, resume }
}

async function allRuns(automationId: string, client: Awaited<ReturnType<typeof nodeClientReady>>): Promise<AutomationRun[]> {
  const found: AutomationRun[] = []
  let cursor: string | undefined
  do {
    const page = await listAutomationRuns({ automation_id: automationId, cursor, limit: 200 }, client)
    found.push(...page.items)
    cursor = page.next_cursor ?? undefined
  } while (cursor)
  return found
}
