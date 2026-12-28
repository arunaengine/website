// Starting a workflow run: the workflow, its version and the JSON Schema of its inputs, the form
// values with the exact data versions they read, a plan preview while the form changes, and one
// start per request. Plans and starts go to the node that holds the first input's bucket.
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { featureInEffect, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { nodeClientReady } from '@/composables/aruna/state'
import { listBucketObjects } from '@/composables/aruna/storage'
import { headObject } from '@/composables/s3/objects'
import { referenceForNode } from '@/composables/s3/session'
import { useTableBuckets } from '@/composables/useTableBuckets'
import { useAruna } from '@/composables/useAruna'
import { useRunTarget } from '@/composables/useRunTarget'
import { useDeviceStatus } from '@/composables/useDeviceStatus'
import { readDefaults, rememberDefaults } from '@/composables/useInputDefaults'
import { ApiError, failureText, type ApiClientOptions } from '@/lib/api'
import { listTableBuckets } from '@/lib/api/tables'
import {
  getWorkflow,
  getWorkflowRunSnapshot,
  getWorkflowSchema,
  listWorkflowRuns,
  everyPage,
  listWorkflowVersions,
  planWorkflowRun,
  startWorkflowRun,
  type PinnedInput,
  type WorkflowRun,
  type WorkflowRunPlan,
  type WorkflowRunRequest,
  type WorkflowRunSnapshot,
  type WorkflowSecretBinding,
  type WorkflowSummary,
  type WorkflowVersion,
} from '@/lib/api/workflows'
import {
  buildForm,
  diagnosticsByField,
  fieldKind,
  formFields,
  isOutputPathField,
  joinPointer,
  leafFields,
  pointerTokens,
  setValue,
  valueAt,
  type FormField,
  type Schema,
  type ValueDiagnostic,
} from '@/lib/workflows/schemaForm'
import { matchLaunchItems, type LaunchItem } from '@/lib/workflows/launchMatch'
import { fillFromRun, launchVersion, takesData } from '@/lib/workflows/runFill'
import { isActiveRun } from '@/lib/workflows/runState'
import { addressOf, holdsPin } from '@/lib/workflows/sampleSheet'
import { isHiddenBucket } from '@/lib/workspaces'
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
  /** A run to fill the form from (Run again): its id and the node that holds it. */
  again?: Ref<{ runId: string; node: string | null } | null>
  /** The other nodes of the realm, asked for earlier runs of this workflow. */
  otherNodes?: Ref<string[]>
}

/** An ended run of this workflow whose settings can fill the form. */
export interface EarlierRun {
  run: WorkflowRun
  /** The node that answered for it. */
  holder: string | null
}

/** The run the form was filled from, and what of it did not fit. */
export interface FilledFrom {
  created: string | null
  /** Run again carries inputs and the results place; earlier settings carry values only. */
  withInputs: boolean
  kept: string[]
  lost: string[]
  left: string[]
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

/** The folder in the bucket as the run writes it: no leading slash, one slash at the end. */
export function folderOf(prefix: string): string {
  const folder = prefix.trim().replace(/^\/+/, '').replace(/\/+$/, '')
  return folder ? `${folder}/` : ''
}

const isEmpty = (value: unknown) => value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)

/** The defaults the schema names, as starting values; a required output folder starts at `results`. */
export function schemaDefaults(schema: Schema): Record<string, unknown> {
  let values: unknown = {}
  for (const field of formFields(buildForm(schema, {}))) {
    // A list of files shows its picks only, so its default stays with the node.
    if (field.kind === 'object' || (field.kind === 'array' && (takesData(field) || !Array.isArray(field.default)))) continue
    if (field.default !== undefined && field.pointer) values = setValue(values, field.pointer, field.default)
    else if (field.required && isOutputPathField(field)) values = setValue(values, field.pointer, 'results')
  }
  return values as Record<string, unknown>
}

/** A required field without a value, in the shape the node's check uses. */
export function missingValues(form: FormField, values: unknown): ValueDiagnostic[] {
  const found: ValueDiagnostic[] = []
  const walk = (field: FormField) => {
    if (field.hidden && !field.required) return
    for (const child of field.children) {
      const value = valueAt(values, child.pointer)
      // Null counts where the schema allows it, and then nothing below it is missing.
      if (value === null && child.nullable) continue
      // A default stands in for an absent value, never for an empty entry of a list. An empty list
      // counts as an entry of a list.
      const given = child.choices?.includes(value) || (field.kind === 'array' ? Array.isArray(value) : child.default !== undefined)
      if (child.required && isEmpty(value) && !given) {
        const tokens = pointerTokens(child.pointer)
        found.push({
          message: `${child.title || child.name} is required.`,
          keyword: 'required',
          instance_path: field.pointer,
          params: { missingProperty: tokens[tokens.length - 1] },
        })
      // An optional group nobody gave a value is left out whole.
      } else if (child.kind !== 'object' || child.required || !isEmpty(valueAt(values, child.pointer))) walk(child)
    }
  }
  walk(form)
  return found
}

/** The parts of an `aruna://` or `s3://` address, or null when it is none. */
export function parseAddress(url: string): { bucket: string; key: string; version: string | null; node: string | null } | null {
  const match = /^(?:aruna|s3):\/\/(?:([^/@?#]+)@)?([^/@?#]+)\/([^?#]*)(?:\?([^#]*))?$/.exec(url)
  if (!match) return null
  try {
    const query = new URLSearchParams(match[4] ?? '')
    return { bucket: match[2]!, key: decodeURIComponent(match[3]!), version: query.get('version') || null, node: match[1] ?? (query.get('node') || null) }
  } catch {
    return null
  }
}

/** Whether a value names this pick, in the short form a pick writes or the full one of a run. */
const namesPin = (value: unknown, pin: PinnedInput) =>
  [`s3://${pin.bucket}/${pin.key}`, addressOf(pin, null), addressOf(pin, pin.source_node_id ?? null)].some((address) => address === value)

/** A folder pick: no version, and a key that names the bucket root or ends in `/`. */
const isFolder = (pin: PinnedInput) => !pin.version_id && (!pin.key || pin.key.endsWith('/'))

/** A pin of a stored run that names no holder is held by the run's node, as the node reads it. */
const heldBy = (pin: PinnedInput, node: string | null): PinnedInput => (pin.source_node_id || !node ? pin : { ...pin, source_node_id: node })

function newKey(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

// The key of a start that may have gone out, kept per tab so a reload sends the same key again.
const KEY_STORE = 'aruna.workflow-run-key'

function storedKey(name: string, text: string): string | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(`${KEY_STORE}:${name}`) ?? 'null') as { text?: unknown; key?: unknown } | null
    return stored?.text === text && typeof stored.key === 'string' ? stored.key : null
  } catch {
    return null
  }
}

function storeKey(name: string, entry: { text: string; key: string } | null) {
  try {
    if (entry) sessionStorage.setItem(`${KEY_STORE}:${name}`, JSON.stringify(entry))
    else sessionStorage.removeItem(`${KEY_STORE}:${name}`)
  } catch {
    // Without session storage the key lives as long as the page.
  }
}

export function useWorkflowLaunch(options: LaunchOptions) {
  const { sessionEpoch, nodeInfo, searchBuckets } = useAruna()
  const runTarget = useRunTarget()
  const { identity } = useDeviceStatus()
  /** The node of this computer, which holds the results of a run here. */
  const localNode = computed(() => identity.value?.nodeId ?? null)

  const workflow = shallowRef<WorkflowSummary | null>(null)
  const versions = shallowRef<WorkflowVersion[]>([])
  const schema = shallowRef<Schema | null>(null)
  const loadState = ref<'loading' | 'ready' | 'error'>('loading')
  const loadError = ref<string | null>(null)
  /** A version the address asked for that the workflow does not have; the newest shows instead. */
  const unknownVersion = ref<string | null>(null)
  const filledFrom = shallowRef<FilledFrom | null>(null)
  const fillError = ref<string | null>(null)
  const lostPins = shallowRef<PinnedInput[]>([])
  /** Versions taken over from a run that their node no longer has, as long as the form names them. */
  const gone = computed(() => lostPins.value.filter((pin) => holdsPin(Object.values(bindings.value).flat(), pin)))
  /** Inputs of a run whose presence could not be checked. */
  const unchecked = ref<string[]>([])

  const values = ref<Record<string, unknown>>({})
  const picked = ref<Record<string, PinnedInput | PinnedInput[]>>({})
  /**
   * The exact object versions of path fields, by the pointer of their field. A record of a list is
   * edited as text, so a pick inside one counts only while the record names it.
   */
  const bindings = computed<Record<string, PinnedInput | PinnedInput[]>>({
    get: () => Object.fromEntries(Object.entries(picked.value).flatMap(([pointer, pins]): Array<[string, PinnedInput | PinnedInput[]]> => {
      if (!/\/\d+(\/|$)/.test(pointer)) return [[pointer, pins]]
      const value = valueAt(values.value, pointer)
      const named = [value].flat()
      const wanted = Array.isArray(value) ? [pins].flat() : [pins].flat().slice(0, 1)
      if (named.length === wanted.length && wanted.every((pin, index) => namesPin(named[index], pin))) return [[pointer, pins]]
      // A list that was edited keeps the picks it still names, each at its own entry.
      return !Array.isArray(value) ? [] : named.flatMap((url, index) => [wanted[index], ...wanted].filter((pin) => pin && namesPin(url, pin)).slice(0, 1).map((pin): [string, PinnedInput] => [joinPointer(pointer, index), pin]))
    })),
    set: (next) => (picked.value = next),
  })
  const output = ref<OutputTarget>({ bucket: '', prefix: '', nodeId: null })
  const outputChosen = ref(false)
  const crate = ref(true)
  const dataset = ref<ResultsDataset>({ enabled: false, name: '', description: '', license: '', public: false })
  /** A node the user pinned the run to; empty lets the planner place by locality. */
  const pinnedNode = ref('')
  /** Workflow secret names bound to stored secrets; a row without a name is left out. */
  const secretRows = ref<Array<{ name: string; binding: WorkflowSecretBinding | null }>>([])
  const secretsProblem = computed(() => {
    const named = secretRows.value.filter((row) => row.name.trim())
    if (named.some((row) => !row.binding)) return 'Choose a stored secret for every secret name.'
    // A computer runs with its own secrets only (runs/admit.rs check_node).
    if (runTarget.local.value && named.some((row) => row.binding!.scope !== 'node')) return 'This computer can use only its own secrets.'
    return new Set(named.map((row) => row.name.trim())).size === named.length ? null : 'Bind each secret name once.'
  })
  /** FASTQ files of the handoff for a sample sheet field, until the user writes the sheet. */
  const sheetOffer = shallowRef<{ pointer: string; files: PinnedInput[] } | null>(null)
  /** Picks of the handoff that fit no input. */
  const unmatched = shallowRef<LaunchItem[]>([])

  /** The version whose form is loaded, which can be the version of the run to fill from. */
  const loadedVersion = ref('')
  // A version the workflow lacks shows only in the warning; the form, plan and start use the loaded one.
  const version = computed(() => loadedVersion.value || options.version.value || workflow.value?.latest_version || '')
  const form = computed(() => (schema.value ? buildForm(schema.value, values.value) : null))

  // ── Loading ────────────────────────────────────────────────────────────────

  let loadGeneration = 0
  let loadedFor = ''
  /** What the person entered, kept until a version is read, so a failed read loses nothing. */
  let carried: { values: Record<string, unknown>; inputs: Record<string, PinnedInput | PinnedInput[]> } | null = null
  /** What a change of version could not keep: settings back at their default, inputs left out. */
  const versionNote = shallowRef<{ version: string; lost: string[]; left: string[] } | null>(null)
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
    // Another version of the same workflow keeps what still fits; a new workflow starts fresh.
    if (loadedFor !== `${workflowId}#${epoch}`) carried = null
    else if (schema.value) carried = { values: changedValues(schema.value), inputs: bindings.value }
    loadState.value = 'loading'
    loadError.value = null
    schema.value = null
    loadedVersion.value = ''
    if (!workflowId) return
    try {
      const api = await nodeClientReady(null, epoch, active.signal)
      const again = options.again?.value ?? null
      const [summary, page, source] = await Promise.all([
        getWorkflow(workflowId, api, active.signal),
        everyPage((cursor) => listWorkflowVersions(workflowId, { limit: 100, cursor }, api, active.signal)),
        again ? readRun(again, epoch, active.signal) : Promise.resolve(null),
      ])
      if (!current()) return
      workflow.value = summary
      versions.value = page.items
      const run = source && source.workflow_id === workflowId ? source : null
      fillError.value = again && !run ? 'The run to fill in from could not be read here. The form shows the defaults.' : null
      // A full first page proves a version unknown; a longer list may hold it further on.
      const known = (version: string | null | undefined) => Boolean(version) && Boolean(page.next_cursor || page.items.some((entry) => entry.version === version))
      unknownVersion.value = asked && !known(asked) ? asked : null
      const picked = launchVersion(asked, run?.version ?? null, summary.latest_version || page.items[0]?.version || null, known)
      const chosen = picked.version
      if (!chosen) throw new Error('This workflow has no version to run yet.')
      if (picked.runGone) fillError.value = `Version ${run!.version} that this run used no longer exists. The newest version shows with its defaults.`
      const document = await getWorkflowSchema(workflowId, chosen, api, active.signal)
      if (!current()) return
      schema.value = document
      loadedVersion.value = chosen
      values.value = schemaDefaults(document)
      bindings.value = {}
      versionNote.value = null
      loadedFor = `${workflowId}#${epoch}`
      if (carried) {
        const fill = fillFromRun(buildForm(document, values.value), values.value, carried, true)
        values.value = fill.values
        bindings.value = fill.bindings
        if (fill.lost.length || fill.left.length) versionNote.value = { version: chosen, lost: fill.lost, left: fill.left }
        loadState.value = 'ready'
        return
      }
      filledFrom.value = null
      lostPins.value = []
      unchecked.value = []
      applyHandoff(document, epoch)
      if (!run) applyRemembered(document)
      if (run && !picked.runGone) {
        applyRun(run, true)
        const origin = run.node_id ?? again?.node ?? null
        if (run.output?.bucket) {
          const home = run.output.node_id ?? origin
          chooseOutput({ bucket: run.output.bucket, prefix: run.output.prefix ?? '', nodeId: home })
          // A run that read its files from another node runs again where its results are, not where the files are.
          const holder = primaryInput.value ? primaryInput.value.source_node_id ?? nodeInfo?.value?.node.peer_id : null
          if (home && holder && holder !== home) pinnedNode.value = home
        }
        void checkPresence(Object.values(bindings.value).flat(), id)
      }
      loadState.value = 'ready'
    } catch (cause) {
      if (!current() || active.signal.aborted) return
      loadState.value = 'error'
      loadError.value = failureText(cause, 'The node that hosts this workflow')
    }
  }

  watch([options.workflowId, options.version, sessionEpoch, () => JSON.stringify(options.again?.value ?? null)], () => void load(), { immediate: true })

  async function readRun(again: { runId: string; node: string | null }, epoch: number, signal: AbortSignal): Promise<WorkflowRunSnapshot | null> {
    try {
      return await getWorkflowRunSnapshot(again.runId, await nodeClientReady(again.node, epoch, signal), signal)
    } catch {
      return null
    }
  }

  /** Lays a run over the defaults of the loaded version; settings only unless `withInputs`. */
  function applyRun(run: WorkflowRunSnapshot, withInputs: boolean) {
    if (!schema.value) return null
    const defaults = schemaDefaults(schema.value)
    const base = withInputs ? defaults : { ...defaults, ...pathValues() }
    const origin = run.node_id ?? options.again?.value?.node ?? null
    // Every pin names its holder before it is checked, routed or sent again.
    const stored = Object.fromEntries(Object.entries(run.inputs ?? {}).map(([name, pins]) => [name, Array.isArray(pins) ? pins.map((pin) => heldBy(pin, origin)) : heldBy(pins, origin)]))
    const fill = fillFromRun(buildForm(schema.value, base), base, { values: run.values, inputs: run.inputs ? listInputs(stored) : null }, withInputs)
    values.value = fill.values
    if (withInputs) {
      bindings.value = { ...bindings.value, ...fill.bindings }
      for (const field of formFields(buildForm(schema.value, fill.values))) {
        const kind = field.kind === 'array' && field.items ? fieldKind(field.items) : field.kind
        if (kind !== 'directory' && kind !== 'path') continue
        const parent = field.pointer.slice(0, field.pointer.lastIndexOf('/'))
        if (Array.isArray(valueAt(fill.values, parent))) continue
        const value = valueAt(fill.values, field.pointer)
        const urls = Array.isArray(value) ? value : [value]
        const existing = [fill.bindings[field.pointer] ?? []].flat()
        const picks = urls.map((url, index): PinnedInput | undefined => {
          const parts = typeof url === 'string' ? parseAddress(url) : null
          if (!parts) return undefined
          const holder = parts.node ?? origin ?? nodeInfo?.value?.node.peer_id ?? null
          const pick = { bucket: parts.bucket, key: parts.key, version_id: parts.version ?? '', source_node_id: holder }
          if (isFolder(pick)) return pick
          // A list entry was pinned at its own index, so its place holds even with repeats.
          const at = Array.isArray(value) ? stored[joinPointer(field.pointer, index)] : undefined
          if (at && !Array.isArray(at) && at.bucket === parts.bucket && at.key === parts.key) return at
          const same = existing.find((pin) => pin.bucket === parts.bucket && pin.key === parts.key && (!parts.version || pin.version_id === parts.version))
          return same ?? (parts.version ? pick : undefined)
        })
        if (picks.some((pin) => pin && isFolder(pin)) && picks.every((pin) => pin !== undefined)) bind(field.pointer, picks as PinnedInput[], Array.isArray(value))
      }
    }
    filledFrom.value = { created: run.created_at ?? null, withInputs, kept: fill.kept, lost: fill.lost, left: fill.left }
    return fill
  }

  /** A run's inputs by field: the entries of a list, pinned one by one, join their list in order. */
  function listInputs(inputs: WorkflowRunSnapshot['inputs']): Record<string, PinnedInput | PinnedInput[]> | null {
    if (!inputs) return null
    const lists = new Set(schema.value ? formFields(buildForm(schema.value, {})).filter((field) => field.kind === 'array').map((field) => field.pointer) : [])
    const joined: Record<string, PinnedInput | PinnedInput[]> = {}
    const entries: Record<string, [number, PinnedInput][]> = {}
    for (const [name, pins] of Object.entries(inputs)) {
      const element = /^(.*)\/(\d+)$/.exec(name)
      if (element && lists.has(element[1]!) && !Array.isArray(pins)) (entries[element[1]!] ??= []).push([Number(element[2]), pins])
      else joined[name] = pins
    }
    for (const [pointer, list] of Object.entries(entries)) {
      const before = joined[pointer]
      joined[pointer] = [...(before ? [before].flat() : []), ...list.sort(([left], [right]) => left - right).map(([, pin]) => pin)]
    }
    return joined
  }

  /** The values that differ from the defaults of `document`: what the person chose. */
  function changedValues(document: Schema): Record<string, unknown> {
    const defaults = schemaDefaults(document)
    return Object.fromEntries(Object.entries(values.value).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify(defaults[name])))
  }

  /** The current values of the data fields, which earlier settings leave as they are. */
  function pathValues(): Record<string, unknown> {
    const names = new Set([...Object.keys(bindings.value).map((pointer) => pointerTokens(pointer)[0]), ...(form.value?.children ?? []).filter(takesData).map((field) => field.name)])
    return Object.fromEntries(Object.entries(values.value).filter(([name, value]) => names.has(name) && value !== undefined))
  }

  // A taken-over file is asked for by its version on the node that holds it, so a newer head or
  // a delete marker of its key changes nothing; a folder is listed. Only a node's 404 says gone,
  // and an input whose node does not answer stays unknown rather than found.
  async function checkPresence(pins: PinnedInput[], id: number) {
    const groupId = options.groupId.value || workflow.value?.group_id || ''
    const answers = await Promise.all(pins.map(async (pin) => {
      const holder = pin.source_node_id ?? null
      try {
        if (pin.version_id) {
          await headObject(pin.bucket, pin.key, holder, pin.version_id, await referenceForNode(holder, groupId))
          return { pin, found: true }
        }
        const page = await listBucketObjects(pin.bucket, { prefix: pin.key, limit: 2 }, holder)
        const found = isFolder(pin) ? page.objects.length > 0 || page.prefixes.length > 0 : page.objects.some((entry) => entry.key === pin.key)
        return { pin, found }
      } catch (cause) {
        const status = (cause as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode
        return { pin, found: pin.version_id && status === 404 ? false : null }
      }
    }))
    if (id !== loadGeneration) return
    const at = (pin: PinnedInput) => `s3://${pin.bucket}/${pin.key}`
    lostPins.value = answers.filter((entry) => entry.found === false).map((entry) => entry.pin)
    unchecked.value = answers.filter((entry) => entry.found === null).map((entry) => at(entry.pin))
  }

  // ── Earlier runs ───────────────────────────────────────────────────────────

  const earlier = shallowRef<EarlierRun[]>([])
  // The cursor of each node's next page of runs; a node without one has no older runs.
  const earlierCursors = shallowRef(new Map<string | null, string>())
  const earlierLoading = ref(false)
  let earlierGeneration = 0

  /**
   * One node's next ended runs of this workflow: pages are read until one of them holds an ended
   * run or the node has no more, so a node whose newest runs are all active still offers older ones.
   */
  async function readEarlier(node: string | null, cursor: string | undefined, epoch: number, workflowId: string, groupId: string) {
    const found: EarlierRun[] = []
    let next = cursor
    do {
      const page = await listWorkflowRuns({ workflow_id: workflowId, group_id: groupId || undefined, limit: 50, cursor: next }, await nodeClientReady(node, epoch))
      found.push(...page.items.filter((run) => run.workflow_id === workflowId && !isActiveRun(run.state)).map((run) => ({ run, holder: node ?? run.node_id ?? null })))
      next = page.next_cursor && page.next_cursor !== next ? page.next_cursor : undefined
    } while (!found.length && next)
    return { node, found, next }
  }

  /** Ended runs of this workflow in this group, from every node that answers, newest first. */
  async function loadEarlier(more = false) {
    const id = ++earlierGeneration
    const epoch = sessionEpoch.value
    const workflowId = options.workflowId.value
    const groupId = options.groupId.value
    const cursors = earlierCursors.value
    if (!more) {
      earlier.value = []
      earlierCursors.value = new Map()
    }
    if (!workflowId) return
    const asked = more ? [...cursors.keys()] : [null, ...(options.otherNodes?.value ?? [])]
    earlierLoading.value = true
    const answers = await Promise.all(asked.map((node) => readEarlier(node, more ? cursors.get(node) : undefined, epoch, workflowId, groupId).catch(() => ({ node, found: [], next: undefined }))))
    if (id !== earlierGeneration || epoch !== sessionEpoch.value) return
    earlierLoading.value = false
    const kept = new Map(more ? [...cursors].filter(([node]) => !asked.includes(node)) : [])
    for (const answer of answers) if (answer.next) kept.set(answer.node, answer.next)
    earlierCursors.value = kept
    const seen = new Set<string>()
    earlier.value = [...(more ? earlier.value : []), ...answers.flatMap((answer) => answer.found)]
      .filter((entry) => !seen.has(entry.run.run_id) && Boolean(seen.add(entry.run.run_id)))
      .sort((left, right) => (right.run.created_at ?? '').localeCompare(left.run.created_at ?? ''))
  }
  watch([options.workflowId, options.groupId, sessionEpoch, () => (options.otherNodes?.value ?? []).join()], () => void loadEarlier(), { immediate: true })

  const filling = ref(false)
  /** Fills the settings from an earlier run; inputs and the results place stay as they are. */
  async function fillSettings(runId: string): Promise<void> {
    const entry = earlier.value.find((item) => item.run.run_id === runId)
    if (!entry) return
    const id = loadGeneration
    const epoch = sessionEpoch.value
    filling.value = true
    fillError.value = null
    try {
      const run = await getWorkflowRunSnapshot(runId, await nodeClientReady(entry.holder, epoch))
      if (id !== loadGeneration || epoch !== sessionEpoch.value) return
      applyRun(run, false)
    } catch (cause) {
      if (id === loadGeneration) fillError.value = `The settings of that run could not be read. ${failureText(cause)}`
    } finally {
      filling.value = false
    }
  }

  // ── Values and data ────────────────────────────────────────────────────────

  // ── Remembered inputs ──────────────────────────────────────────────────────

  /** The user asked to keep this launch's data inputs as defaults for the workflow. */
  const rememberInputs = ref(false)
  /** The form started with remembered inputs, so they can be emptied and saved as well. */
  const startedRemembered = ref(false)
  const rememberedName = (pointer: string) => `workflow:${options.workflowId.value}:${pointer}`
  /** Fills each data field nothing filled yet with the inputs remembered for it. */
  function applyRemembered(document: Schema) {
    startedRemembered.value = false
    const remembered = readDefaults(options.groupId.value)
    for (const field of formFields(buildForm(document, values.value)).filter(takesData)) {
      const stored = remembered[rememberedName(field.pointer)] as { value?: unknown; pins?: unknown } | undefined
      if (!stored || stored.value === undefined || !stored.pins || bindings.value[field.pointer]) continue
      if (!isEmpty(valueAt(values.value, field.pointer)) && JSON.stringify(valueAt(values.value, field.pointer)) !== JSON.stringify(field.default)) continue
      bindings.value = { ...bindings.value, [field.pointer]: stored.pins as PinnedInput | PinnedInput[] }
      setField(field.pointer, stored.value)
      startedRemembered.value = true
    }
  }
  function saveRemembered() {
    if (!rememberInputs.value || !form.value) return
    const next: Record<string, unknown> = {}
    for (const field of formFields(form.value).filter(takesData)) {
      const pins = bindings.value[field.pointer]
      next[rememberedName(field.pointer)] = pins ? { value: valueAt(values.value, field.pointer), pins } : null
    }
    rememberDefaults(options.groupId.value, next)
  }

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
    const list = pointer.slice(0, pointer.lastIndexOf('/'))
    if (value === undefined && Array.isArray(valueAt(values.value, list))) {
      // The picks of a removed row go with it, and the rows behind it take theirs along.
      const removed = Number(pointer.slice(list.length + 1))
      picked.value = Object.fromEntries(Object.entries(picked.value).flatMap(([key, pins]) => {
        const row = key.startsWith(`${list}/`) ? parseInt(key.slice(list.length + 1), 10) : -1
        if (row === removed) return []
        return [[row > removed ? key.replace(`${list}/${row}`, `${list}/${row - 1}`) : key, pins]]
      }))
    }
    values.value = setValue(values.value, pointer, value, form.value) as Record<string, unknown>
  }

  /** Binds a path field to exact object versions; the value is their s3:// address. */
  function bind(pointer: string, pins: PinnedInput[], many: boolean) {
    const next = { ...picked.value }
    if (!pins.length) delete next[pointer]
    else next[pointer] = many ? pins : pins[0]
    bindings.value = next
    const urls = pins.map((pin) => `s3://${pin.bucket}/${pin.key}`)
    setField(pointer, pins.length ? (many ? urls : urls[0]) : undefined)
  }

  /** Binds a written sample sheet; the files its rows name travel with it as pinned inputs. */
  function bindSheet(pointer: string, sheet: PinnedInput, files: PinnedInput[]) {
    bindings.value = { ...picked.value, [pointer]: [sheet, ...files] }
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

  // A run on this computer keeps its results here, in an ordinary bucket of the group its node
  // holds. The realm's servers do not list a person's computer, so its own node is asked.
  const localOutput = shallowRef<OutputTarget | null>(null)
  const localOutputState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
  let localGeneration = 0
  async function findLocalOutput() {
    const id = ++localGeneration
    const node = localNode.value
    const groupId = options.groupId.value
    const client = runTarget.localClient.value
    localOutput.value = null
    if (!runTarget.local.value || !node || !client) {
      localOutputState.value = 'idle'
      return
    }
    localOutputState.value = 'loading'
    try {
      const tables = new Map<string, Promise<Set<string>>>()
      const tablesOf = (group: string) => tables.get(group) ?? tables.set(group, (async () => {
        const names = new Set<string>()
        let next: string | null = null
        try {
          do {
            const page = await listTableBuckets(group, next, client)
            for (const bucket of page.buckets) names.add(bucket.name)
            next = page.next_cursor && page.next_cursor !== next ? page.next_cursor : null
          } while (next)
        } catch (cause) {
          // A computer that does not serve table buckets yet still holds ordinary results buckets.
          if (!(cause instanceof ApiError && (cause.status === 404 || cause.status === 405))) throw cause
        }
        return names
      })()).get(group)!
      let cursor: string | undefined
      do {
        const page = await searchBuckets('', { limit: 50, groupId: groupId || undefined, cursor, client })
        if (id !== localGeneration) return
        const hits = page.hits.filter((entry) => entry.node_id === node && (!groupId || entry.group_id === groupId) && !isHiddenBucket(entry.bucket))
        let hit = null
        for (const entry of hits) if (!hit && !(await tablesOf(entry.group_id)).has(entry.bucket)) hit = entry
        if (id !== localGeneration) return
        if (hit) {
          localOutput.value = { bucket: hit.bucket, prefix: 'results/', nodeId: node }
          break
        }
        cursor = page.next_cursor && page.next_cursor !== cursor ? page.next_cursor : undefined
      } while (cursor)
      localOutputState.value = 'ready'
    } catch {
      if (id === localGeneration) localOutputState.value = 'error'
    }
  }
  watch([runTarget.local, localNode, options.groupId, sessionEpoch, runTarget.localClient], () => void findLocalOutput(), { immediate: true })

  // A table bucket keeps tables only, so results never go next to an input there.
  const tableBuckets = useTableBuckets()
  const inputInTable = computed(() => {
    const pin = primaryInput.value
    const groupId = options.groupId.value || workflow.value?.group_id
    if (!pin || !groupId) return false
    tableBuckets.ensureBucket(pin.bucket, groupId, pin.source_node_id)
    return tableBuckets.kindOf(pin.bucket, groupId, pin.source_node_id) === 'table'
  })

  // A node with workflows off neither plans nor starts one; an unknown answer rules out no node.
  const runGroup = () => options.groupId.value || workflow.value?.group_id
  const canRun = (node: string | null) => featureInEffect('workflows', runGroup(), node) !== 'off'
  /** The same for a list of nodes to choose from, whose answers are asked for here. */
  const offersRuns = (node: string) => {
    if (runGroup()) void loadFeatures(runGroup(), node)
    return canRun(node)
  }
  const inputNode = computed(() => primaryInput.value?.source_node_id ?? null)
  watch([inputNode, () => output.value.nodeId, runGroup, runTarget.local], ([input, results, group, local]) => {
    if (!local && group) for (const node of new Set([input, results])) void loadFeatures(group, node)
  }, { immediate: true })
  const inputRuns = computed(() => canRun(inputNode.value))

  // The results go next to the first input, or on this computer for a run here, until the user
  // picks another place.
  watch([primaryInput, runTarget.local, localOutput, inputInTable, inputRuns], ([pin, local, found, table, runs]) => {
    if (outputChosen.value) return
    const prefix = output.value.prefix || 'results/'
    if (local) output.value = found ? { ...found, prefix } : { bucket: '', prefix, nodeId: null }
    else if (pin && !table && runs) output.value = { bucket: pin.bucket, prefix, nodeId: pin.source_node_id ?? null }
    else if (pin) output.value = { bucket: '', prefix, nodeId: null }
    else if (output.value.nodeId && output.value.nodeId === localNode.value) output.value = { bucket: '', prefix, nodeId: null }
  })

  function chooseOutput(next: OutputTarget) {
    outputChosen.value = true
    output.value = next
  }

  const routeNode = computed<string | null>(() => (runTarget.local.value ? '' : pinnedNode.value) || ((inputRuns.value ? inputNode.value : null) ?? output.value.nodeId ?? null))
  /** The node the run reads its inputs on; a sample sheet names every other holder. */
  const runNode = computed(() => (runTarget.local.value ? localNode.value : routeNode.value))
  const outputProblem = computed(() => {
    const holder = output.value.nodeId ?? nodeInfo?.value?.node.peer_id ?? null
    if (runTarget.local.value) {
      if (output.value.bucket && localNode.value && holder === localNode.value) return null
      return localOutputState.value === 'loading' && !output.value.bucket ? 'Looking for a results bucket on this computer.' : 'Choose a results bucket on this computer.'
    }
    // The node keeps a run's task files below its output, so a realm run needs a bucket too.
    if (!output.value.bucket) return 'Choose a results bucket.'
    if (!canRun(output.value.nodeId)) return 'Workflows are off on this node. Choose another bucket.'
    return routeNode.value && holder !== routeNode.value ? 'Choose a results bucket on the node where the workflow will run.' : null
  })

  const request = computed<WorkflowRunRequest | null>(() => {
    if (!workflow.value || !version.value) return null
    // Each value names the pick it reads at its place; `inputs` pins the files at the same pointer,
    // one entry per file where a list also holds folders, so the node's merge keeps the order.
    let runValues = values.value
    const inputs: Record<string, PinnedInput | PinnedInput[]> = {}
    const remoteHolder = (pin: PinnedInput) => {
      const holder = pin.source_node_id ?? nodeInfo?.value?.node.peer_id ?? null
      return holder && holder !== runNode.value ? holder : null
    }
    for (const [pointer, selected] of Object.entries(bindings.value)) {
      const picks = Array.isArray(selected) ? selected : [selected]
      // A sample sheet is one value; the files its rows name are read by their address in it.
      if (!Array.isArray(valueAt(values.value, pointer))) {
        const first = picks[0]
        if (!first) continue
        if (!isFolder(first)) inputs[pointer] = first
        runValues = setValue(runValues, pointer, addressOf(first, remoteHolder(first))) as Record<string, unknown>
        continue
      }
      if (picks.every((pin) => !isFolder(pin))) inputs[pointer] = picks
      else picks.forEach((pin, index) => {
        if (!isFolder(pin)) inputs[joinPointer(pointer, index)] = pin
      })
      runValues = setValue(runValues, pointer, picks.map((pin) => addressOf(pin, remoteHolder(pin)))) as Record<string, unknown>
    }
    const body: WorkflowRunRequest = {
      group_id: options.groupId.value || workflow.value.group_id,
      workflow_id: workflow.value.workflow_id,
      version: version.value,
      values: runValues,
      inputs,
      // The node makes the results dataset only together with the run record.
      provenance: { crate: crate.value || dataset.value.enabled },
    }
    const secrets = Object.fromEntries(secretRows.value.flatMap((row) => (row.name.trim() && row.binding ? [[row.name.trim(), row.binding]] : [])))
    if (Object.keys(secrets).length) body.secrets = secrets
    if (!runTarget.local.value && pinnedNode.value) body.placement = { node_id: pinnedNode.value }
    if (output.value.bucket) {
      body.output = { bucket: output.value.bucket, prefix: folderOf(output.value.prefix) || undefined, node_id: output.value.nodeId }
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
      planError.value = failureText(cause)
    }
  }

  // A plan waits for a pause in typing, and only for a form that has every required value.
  watch([() => JSON.stringify(request.value), () => missing.value.length, runTarget.local, routeNode, outputProblem], ([text]) => {
    clearTimeout(planTimer)
    planController?.abort()
    const id = ++planGeneration
    if (!request.value || loadState.value !== 'ready') {
      planState.value = 'idle'
      return
    }
    if (missing.value.length || outputProblem.value) {
      plan.value = null
      planState.value = missing.value.length ? 'incomplete' : 'idle'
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

  // A refusal says the run did not start, and a request that found no node never reached it. Only
  // a timeout or a server error after the send leaves it open; the same key starts no second run.
  function startFailure(cause: unknown, started: boolean): string {
    const timedOut = cause instanceof DOMException && cause.name === 'TimeoutError'
    if (started && (timedOut || (cause instanceof ApiError && cause.status >= 500))) {
      return 'The run was sent, but its answer did not arrive. Starting it again with the same values does not start a second run.'
    }
    if (started && cause instanceof TypeError) {
      return 'The node could not be reached. Check the connection and start the run again; the same values never start a second run.'
    }
    return failureText(cause)
  }

  async function submit(): Promise<{ run: WorkflowRun; node: string | null; local: boolean } | null> {
    const body = request.value
    if (!body || submitting.value) return null
    submitError.value = null
    if (missing.value.length) {
      submitError.value = 'Fill in the required values first.'
      return null
    }
    if (gone.value.some((pin) => holdsPin(Object.values(body.inputs ?? {}).flat(), pin))) {
      submitError.value = 'Remove the inputs that are no longer found first.'
      return null
    }
    if (outputProblem.value || datasetProblem.value || secretsProblem.value) {
      submitError.value = outputProblem.value ?? datasetProblem.value ?? secretsProblem.value
      return null
    }
    const local = runTarget.local.value
    if (local && Object.values(bindings.value).flat().some((pin) => !pin.source_node_id || !pin.version_id)) {
      submitError.value = 'Realm data needs an exact version for a run on this computer.'
      return null
    }
    saveRemembered()
    const text = JSON.stringify({ body, local })
    const keyName = `${body.workflow_id}:${body.group_id}`
    if (sent?.text !== text) sent = { text, key: storedKey(keyName, text) ?? newKey() }
    const key = sent.key
    storeKey(keyName, sent)
    const epoch = sessionEpoch.value
    const node = local ? null : routeNode.value
    submitting.value = true
    let started = false
    try {
      const api = await clientFor(epoch)
      if (epoch !== sessionEpoch.value) throw new Error('The session changed while the run was being prepared, so it was not started.')
      started = true
      const run = await startWorkflowRun(body, key, api)
      storeKey(keyName, null)
      if (epoch !== sessionEpoch.value) return null
      return { run, node: run.node_id ?? node, local }
    } catch (cause) {
      if (epoch !== sessionEpoch.value) return null
      submitError.value = startFailure(cause, started)
      return null
    } finally {
      submitting.value = false
    }
  }

  onScopeDispose(() => {
    loadGeneration++
    planGeneration++
    earlierGeneration++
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
    unknownVersion,
    versionNote,
    filledFrom,
    fillError,
    gone,
    unchecked,
    earlier,
    earlierMore: computed(() => earlierCursors.value.size > 0),
    earlierLoading,
    loadOlderRuns: () => (earlierLoading.value ? Promise.resolve() : loadEarlier(true)),
    filling,
    fillSettings,
    reload: load,
    values,
    setField,
    bindings,
    bind,
    bindSheet,
    rememberInputs,
    startedRemembered,
    sheetOffer,
    unmatched,
    primaryInput,
    routeNode,
    offersRuns,
    runNode,
    output,
    chooseOutput,
    crate,
    dataset,
    datasetProblem,
    outputProblem,
    pinnedNode,
    secretRows,
    secretsProblem,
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
