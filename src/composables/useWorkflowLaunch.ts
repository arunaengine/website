// Starting a workflow run: the workflow, its version and the JSON Schema of its inputs, the form
// values with the exact data versions they read, a plan preview while the form changes, and one
// start per request. Plans and starts go to the node that holds the first input's bucket.
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { useRunTarget } from '@/composables/useRunTarget'
import { ApiError, apiErrorMessage, type ApiClientOptions } from '@/lib/api'
import {
  getWorkflow,
  getWorkflowSchema,
  listWorkflowVersions,
  planWorkflowRun,
  startWorkflowRun,
  type PinnedInput,
  type WorkflowRun,
  type WorkflowRunPlan,
  type WorkflowRunRequest,
  type WorkflowSummary,
  type WorkflowVersion,
} from '@/lib/api/workflows'
import {
  buildForm,
  diagnosticsByField,
  leafFields,
  pointerTokens,
  setValue,
  valueAt,
  type FormField,
  type Schema,
  type ValueDiagnostic,
} from '@/lib/workflows/schemaForm'
import { matchLaunchItems, type LaunchItem } from '@/lib/workflows/launchMatch'
import type { LaunchHandoff } from '@/composables/useWorkflowLaunchContext'

export const PLAN_DELAY_MS = 400

const PATH_KINDS = new Set(['file', 'directory', 'path', 'pattern', 'sample-sheet'])

export interface LaunchOptions {
  workflowId: Ref<string>
  /** The version asked for; empty takes the latest. */
  version: Ref<string>
  /** The group the run belongs to and is counted against. */
  groupId: Ref<string>
  /** Data picked in Data or a dataset; it fills the matching inputs after each schema load. */
  handoff?: LaunchHandoff | null
}

export interface OutputTarget {
  bucket: string
  prefix: string
  /** The node that holds the bucket; null is the connected node. */
  nodeId: string | null
}

export interface ResultsDataset {
  enabled: boolean
  name: string
  description: string
  license: string
  public: boolean
}

export type PlanState = 'idle' | 'incomplete' | 'waiting' | 'loading' | 'ready' | 'error'

const isEmpty = (value: unknown) => value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)

/** The defaults the schema names, as starting values of the form. */
export function schemaDefaults(schema: Schema): Record<string, unknown> {
  let values: unknown = {}
  for (const field of leafFields(buildForm(schema, {}))) {
    if (field.default !== undefined && field.pointer) values = setValue(values, field.pointer, field.default)
  }
  return values as Record<string, unknown>
}

/** A required field without a value, in the shape the node's check uses. */
export function missingValues(form: FormField, values: unknown): ValueDiagnostic[] {
  const found: ValueDiagnostic[] = []
  const walk = (field: FormField) => {
    if (field.hidden && !field.required) return
    for (const child of field.children) {
      if (child.required && isEmpty(valueAt(values, child.pointer)) && child.default === undefined) {
        const tokens = pointerTokens(child.pointer)
        found.push({
          message: `${child.title || child.name} is required.`,
          keyword: 'required',
          instance_path: field.pointer,
          params: { missingProperty: tokens[tokens.length - 1] },
        })
      } else walk(child)
    }
  }
  walk(form)
  return found
}

function newKey(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

export function useWorkflowLaunch(options: LaunchOptions) {
  const { sessionEpoch } = useAruna()
  const runTarget = useRunTarget()

  const workflow = shallowRef<WorkflowSummary | null>(null)
  const versions = shallowRef<WorkflowVersion[]>([])
  const schema = shallowRef<Schema | null>(null)
  const loadState = ref<'loading' | 'ready' | 'error'>('loading')
  const loadError = ref<string | null>(null)

  const values = ref<Record<string, unknown>>({})
  /** The exact object versions of path fields, by the pointer of their field. */
  const bindings = ref<Record<string, PinnedInput | PinnedInput[]>>({})
  const output = ref<OutputTarget>({ bucket: '', prefix: '', nodeId: null })
  const outputChosen = ref(false)
  const crate = ref(true)
  const dataset = ref<ResultsDataset>({ enabled: false, name: '', description: '', license: '', public: false })
  /** A node the user pinned the run to; empty lets the planner place by locality. */
  const pinnedNode = ref('')
  /** FASTQ files of the handoff for a sample sheet field, until the user writes the sheet. */
  const sheetOffer = shallowRef<{ pointer: string; files: PinnedInput[] } | null>(null)
  /** Picks of the handoff that fit no input. */
  const unmatched = shallowRef<LaunchItem[]>([])

  const version = computed(() => options.version.value || workflow.value?.latest_version || '')
  const form = computed(() => (schema.value ? buildForm(schema.value, values.value) : null))

  // ── Loading ────────────────────────────────────────────────────────────────

  let loadGeneration = 0
  let loadController: AbortController | null = null

  async function load() {
    loadController?.abort()
    const active = new AbortController()
    loadController = active
    const id = ++loadGeneration
    const epoch = sessionEpoch.value
    const workflowId = options.workflowId.value
    const asked = options.version.value
    const current = () => id === loadGeneration && epoch === sessionEpoch.value && workflowId === options.workflowId.value && asked === options.version.value
    loadState.value = 'loading'
    loadError.value = null
    schema.value = null
    if (!workflowId) return
    try {
      const api = await nodeClientReady(null, epoch, active.signal)
      const [summary, page] = await Promise.all([
        getWorkflow(workflowId, api, active.signal),
        listWorkflowVersions(workflowId, { limit: 100 }, api, active.signal),
      ])
      if (!current()) return
      workflow.value = summary
      versions.value = page.items
      const chosen = asked || summary.latest_version || page.items[0]?.version
      if (!chosen) throw new Error('This workflow has no version to run yet.')
      const document = await getWorkflowSchema(workflowId, chosen, api, active.signal)
      if (!current()) return
      schema.value = document
      values.value = schemaDefaults(document)
      bindings.value = {}
      applyHandoff(document, epoch)
      loadState.value = 'ready'
    } catch (cause) {
      if (!current() || active.signal.aborted) return
      loadState.value = 'error'
      loadError.value = apiErrorMessage(cause)
    }
  }

  watch([options.workflowId, options.version, sessionEpoch], () => void load(), { immediate: true })

  // ── Values and data ────────────────────────────────────────────────────────

  /** Places the handed-over picks on this schema's fields; a handoff of another session is dropped. */
  function applyHandoff(document: Schema, epoch: number) {
    sheetOffer.value = null
    unmatched.value = []
    const handoff = options.handoff
    if (!handoff || handoff.epoch !== epoch) return
    const match = matchLaunchItems(buildForm(document, values.value), handoff.items)
    for (const entry of match.binds) bind(entry.pointer, entry.pins, entry.many)
    sheetOffer.value = match.sheet
    unmatched.value = match.unmatched
  }

  function setField(pointer: string, value: unknown) {
    values.value = setValue(values.value, pointer, value) as Record<string, unknown>
  }

  /** Binds a path field to exact object versions; the value is their s3:// address. */
  function bind(pointer: string, pins: PinnedInput[], many: boolean) {
    const next = { ...bindings.value }
    if (!pins.length) delete next[pointer]
    else next[pointer] = many ? pins : pins[0]
    bindings.value = next
    const urls = pins.map((pin) => `s3://${pin.bucket}/${pin.key}`)
    setField(pointer, pins.length ? (many ? urls : urls[0]) : undefined)
  }

  /** Binds a written sample sheet; the files its rows name travel with it as pinned inputs. */
  function bindSheet(pointer: string, sheet: PinnedInput, files: PinnedInput[]) {
    bindings.value = { ...bindings.value, [pointer]: [sheet, ...files] }
    setField(pointer, `s3://${sheet.bucket}/${sheet.key}`)
    if (sheetOffer.value?.pointer === pointer) sheetOffer.value = null
  }

  /** The first bound input in form order, required ones first: its node runs the run. */
  const primaryInput = computed<PinnedInput | null>(() => {
    const fields = form.value ? leafFields(form.value).filter((field) => PATH_KINDS.has(field.kind) || field.kind === 'any') : []
    const pinned = (field: FormField) => {
      const found = bindings.value[field.pointer] ?? bindings.value[field.pointer.replace(/\/\d+$/, '')]
      return Array.isArray(found) ? found[0] ?? null : found ?? null
    }
    const ordered = [...fields.filter((field) => field.required), ...fields.filter((field) => !field.required)]
    for (const field of ordered) {
      const pin = pinned(field)
      if (pin) return pin
    }
    const any = Object.values(bindings.value)[0]
    return (Array.isArray(any) ? any[0] : any) ?? null
  })

  // The results go next to the first input until the user picks another place.
  watch(primaryInput, (pin) => {
    if (outputChosen.value || !pin) return
    output.value = { bucket: pin.bucket, prefix: output.value.prefix || 'results/', nodeId: pin.source_node_id ?? null }
  })

  function chooseOutput(next: OutputTarget) {
    outputChosen.value = true
    output.value = next
  }

  /** The node plans and starts go to: the holder of the first input, never another one. */
  const routeNode = computed<string | null>(() => primaryInput.value?.source_node_id ?? (output.value.bucket ? output.value.nodeId : null) ?? null)

  const request = computed<WorkflowRunRequest | null>(() => {
    if (!workflow.value || !version.value) return null
    const body: WorkflowRunRequest = {
      group_id: options.groupId.value || workflow.value.group_id,
      workflow_id: workflow.value.workflow_id,
      version: version.value,
      values: values.value,
      inputs: bindings.value,
      provenance: { crate: crate.value },
    }
    if (pinnedNode.value) body.placement = { node_id: pinnedNode.value }
    if (output.value.bucket) {
      body.output = { bucket: output.value.bucket, prefix: output.value.prefix || undefined, node_id: output.value.nodeId }
      if (dataset.value.enabled) {
        body.output.dataset = {
          name: dataset.value.name.trim(),
          description: dataset.value.description.trim(),
          license: dataset.value.license.trim() || undefined,
          public: dataset.value.public,
        }
      }
    }
    return body
  })

  // ── Checks ─────────────────────────────────────────────────────────────────

  const missing = computed(() => (form.value ? missingValues(form.value, values.value) : []))
  const plan = shallowRef<WorkflowRunPlan | null>(null)
  const planState = ref<PlanState>('idle')
  const planError = ref<string | null>(null)
  const diagnostics = computed<ValueDiagnostic[]>(() => [...missing.value, ...(plan.value?.diagnostics ?? [])])
  const byField = computed(() => (form.value ? diagnosticsByField(diagnostics.value, form.value) : new Map<string, ValueDiagnostic[]>()))
  // Without an output bucket the request carries no dataset, so the switch alone must not pass.
  const datasetProblem = computed(() => {
    if (!dataset.value.enabled) return null
    if (!output.value.bucket) return 'Choose a bucket for the results dataset.'
    return !dataset.value.name.trim() || !dataset.value.description.trim() ? 'The results dataset needs a title and a description.' : null
  })

  async function clientFor(epoch: number, signal?: AbortSignal): Promise<ApiClientOptions> {
    if (runTarget.local.value) {
      const device = runTarget.localClient.value
      if (!device) throw new Error('This computer cannot run workflows right now.')
      return device
    }
    return nodeClientReady(routeNode.value, epoch, signal)
  }

  let planGeneration = 0
  let planController: AbortController | null = null
  let planTimer: ReturnType<typeof setTimeout> | undefined

  async function runPlan(id: number, text: string) {
    planController?.abort()
    const active = new AbortController()
    planController = active
    const epoch = sessionEpoch.value
    const body = request.value
    const current = () => id === planGeneration && epoch === sessionEpoch.value && text === JSON.stringify(request.value)
    if (!body) return
    planState.value = 'loading'
    planError.value = null
    try {
      const answer = await planWorkflowRun(body, await clientFor(epoch, active.signal), active.signal)
      if (!current()) return
      plan.value = answer
      planState.value = 'ready'
    } catch (cause) {
      if (!current() || active.signal.aborted) return
      plan.value = null
      planState.value = 'error'
      planError.value = apiErrorMessage(cause)
    }
  }

  // A plan waits for a pause in typing, and only for a form that has every required value.
  watch([() => JSON.stringify(request.value), () => missing.value.length, runTarget.local], ([text]) => {
    clearTimeout(planTimer)
    planController?.abort()
    const id = ++planGeneration
    if (!request.value || loadState.value !== 'ready') {
      planState.value = 'idle'
      return
    }
    if (missing.value.length) {
      plan.value = null
      planState.value = 'incomplete'
      return
    }
    planState.value = 'waiting'
    planTimer = setTimeout(() => void runPlan(id, text), PLAN_DELAY_MS)
  })

  // ── Start ──────────────────────────────────────────────────────────────────

  const submitting = ref(false)
  const submitError = ref<string | null>(null)
  // One key per request text: sending the same request again never starts a second run.
  let sent: { text: string; key: string } | null = null

  async function submit(): Promise<{ run: WorkflowRun; node: string | null; local: boolean } | null> {
    const body = request.value
    if (!body || submitting.value) return null
    submitError.value = null
    if (missing.value.length) {
      submitError.value = 'Fill in the required values first.'
      return null
    }
    if (datasetProblem.value) {
      submitError.value = datasetProblem.value
      return null
    }
    const local = runTarget.local.value
    if (local && Object.values(body.inputs ?? {}).flat().some((pin) => !pin.source_node_id || !pin.version_id)) {
      submitError.value = 'Realm data needs an exact version for a run on this computer.'
      return null
    }
    const text = JSON.stringify({ body, local })
    if (sent?.text !== text) sent = { text, key: newKey() }
    const key = sent.key
    const epoch = sessionEpoch.value
    const node = local ? null : routeNode.value
    submitting.value = true
    let started = false
    try {
      const api = await clientFor(epoch)
      if (epoch !== sessionEpoch.value) throw new Error('The session changed while the run was being prepared, so it was not started.')
      started = true
      const run = await startWorkflowRun(body, key, api)
      if (epoch !== sessionEpoch.value) return null
      return { run, node: run.node_id ?? node, local }
    } catch (cause) {
      if (epoch !== sessionEpoch.value) return null
      // Only a refusal says the run did not start; anything else may have started it.
      if (started && !(cause instanceof ApiError && cause.status < 500)) {
        submitError.value = `The run was sent, but its answer did not arrive (${apiErrorMessage(cause)}). Starting it again with the same values does not start a second run.`
      } else submitError.value = apiErrorMessage(cause)
      return null
    } finally {
      submitting.value = false
    }
  }

  onScopeDispose(() => {
    loadGeneration++
    planGeneration++
    loadController?.abort()
    planController?.abort()
    clearTimeout(planTimer)
  })

  return {
    workflow,
    versions,
    version,
    schema,
    form,
    loadState,
    loadError,
    reload: load,
    values,
    setField,
    bindings,
    bind,
    bindSheet,
    sheetOffer,
    unmatched,
    primaryInput,
    routeNode,
    output,
    chooseOutput,
    crate,
    dataset,
    datasetProblem,
    pinnedNode,
    request,
    missing,
    diagnostics,
    byField,
    plan,
    planState,
    planError,
    submitting,
    submitError,
    submit,
    runTarget,
  }
}
