// A whole workflow before it starts by hand or from a kept event: the workflow and its newest starts
// from the node that hosts it, the earlier start to fill in from, the kept event, and the schemas that
// title its values. Answers stay bound to the session and the read; a start is sent once, never again.
import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import {
  automationRefusal,
  getAutomation,
  getAutomationRun,
  listAutomationRuns,
  listKeptEvents,
  startAutomation,
  startKeptEvents,
  type Automation,
  type AutomationRun,
  type KeptEvent,
} from '@/lib/api/automations'
import { getWorkflowSchema } from '@/lib/api/workflows'
import { failureOf } from '@/lib/automations/outcome'
import { refusalText } from '@/lib/automations/refusals'
import { startFields } from '@/lib/automations/starting'

/** What a start came to: the run to open, a refusal in plain words, or no answer at all. */
export type StartResult = { kind: 'opened'; run: AutomationRun } | { kind: 'refused'; text: string } | { kind: 'unconfirmed' }

/** The newest starts the node lists; with more, the limits line only claims a refusal. */
const RECENT = 200

export function useWholeStart(automationId: Ref<string>, nodeId: Ref<string | null>, againId: Ref<string>, eventId: Ref<string>) {
  const automation = shallowRef<Automation | null>(null)
  /** The start to fill in from: null when none was asked for or it is not this workflow's. */
  const earlier = shallowRef<AutomationRun | null>(null)
  const earlierMissing = ref(false)
  /** The kept events, null until read or when no event was asked for. */
  const kept = shallowRef<KeptEvent[] | null>(null)
  const recent = shallowRef<AutomationRun[] | null>(null)
  /** Schemas per `<workflow>@<version>`; null when one could not be read. */
  const schemas = ref(new Map<string, Record<string, unknown> | null>())
  const loadState = ref<'loading' | 'ready' | 'missing' | 'error'>('loading')
  const error = ref<string | null>(null)
  const sending = ref(false)
  let generation = 0

  async function read() {
    const id = ++generation
    const asked = automationId.value
    const epoch = sessionEpoch.value
    if (!automation.value) loadState.value = 'loading'
    try {
      const client = await nodeClientReady(nodeId.value, epoch)
      const [found, runs, events, before] = await Promise.all([
        getAutomation(asked, client),
        listAutomationRuns({ automation_id: asked, limit: RECENT }, client).then((page) => page.items).catch(() => null),
        eventId.value ? listKeptEvents(asked, client) : Promise.resolve(null),
        againId.value ? getAutomationRun(againId.value, client).catch(() => null) : Promise.resolve(null),
      ])
      if (id !== generation) return
      automation.value = found
      recent.value = runs
      kept.value = events
      earlier.value = before?.automation_id === asked ? before : null
      earlierMissing.value = Boolean(againId.value) && !earlier.value
      loadState.value = 'ready'
      error.value = null
      void readSchemas(found, epoch)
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

  // The workflows of the steps are read where the catalog is, as the run page names them.
  async function readSchemas(found: Automation, epoch: number) {
    const wanted = [...new Set(startFields(found.spec).map((field) => `${field.workflowId}@${field.version}`))].filter((key) => !schemas.value.has(key))
    await Promise.all(wanted.map(async (key) => {
      const [workflow, version] = key.split('@') as [string, string]
      try {
        const schema = await getWorkflowSchema(workflow, version, await nodeClientReady(null, epoch))
        if (epoch === sessionEpoch.value) schemas.value.set(key, schema)
      } catch {
        if (epoch === sessionEpoch.value) schemas.value.set(key, null)
      }
    }))
  }

  watch([automationId, nodeId, againId, eventId, sessionEpoch], () => {
    automation.value = null
    earlier.value = null
    kept.value = null
    recent.value = null
    void read()
  }, { immediate: true })
  onScopeDispose(() => generation++)

  /** Starts once, by hand with `values` or from the asked kept event. A refusal reads the workflow again. */
  async function start(values: Record<string, unknown> | null): Promise<StartResult> {
    const current = automation.value
    if (!current || sending.value) return { kind: 'refused', text: 'This workflow is not loaded.' }
    const epoch = sessionEpoch.value
    sending.value = true
    try {
      const client = await nodeClientReady(nodeId.value, epoch)
      if (eventId.value) {
        const [run] = await startKeptEvents(current.automation_id, [eventId.value], client)
        return run ? { kind: 'opened', run } : { kind: 'refused', text: 'The event was started or removed in the meantime. Nothing started.' }
      }
      return { kind: 'opened', run: (await startAutomation(current.automation_id, values, client)).run }
    } catch (cause) {
      const failure = failureOf(cause, eventId.value ? 'event' : 'workflow')
      if (epoch === sessionEpoch.value) void read()
      return failure.unconfirmed ? { kind: 'unconfirmed' } : { kind: 'refused', text: failure.text }
    } finally {
      sending.value = false
    }
  }

  return { automation, earlier, earlierMissing, kept, recent, schemas, loadState, error, sending, reload: read, start }
}
