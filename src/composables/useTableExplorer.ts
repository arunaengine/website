// The tables of one table bucket, asked of the node that holds it through its Iceberg catalog,
// and the reads and maintenance steps of one table. Every answer is bound to the bucket, the
// node, the session and the request that asked; a later request or another bucket drops it.
import { computed, ref, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import {
  collectTable,
  compactTable,
  ingestTable,
  inspectTable,
  listNamespaces,
  listTables,
  loadTable,
  releaseTable,
  type LoadedTable,
  type QueryJobAccepted,
  type TableCollectReport,
  type TableCompactRequest,
  type TableIngestRequest,
  type TableInspectReport,
  type TableReleaseResponse,
} from '@/lib/api/tables'
import { ApiError, apiErrorMessage, failureText } from '@/lib/api/client'

export interface TableRef {
  namespace: string
  table: string
}

export interface NamespaceEntry {
  name: string
  /** Null when its tables could not be read; `error` says why. */
  tables: string[] | null
  error?: string
}

type Scope = { bucket: string; nodeId: string | null }

/** A guard for answers: true while the session, the scope and the request are still current. */
export function guard(scope: () => string) {
  let generation = 0
  return () => {
    const asked = ++generation
    const epoch = sessionEpoch.value
    const key = scope()
    return () => asked === generation && epoch === sessionEpoch.value && key === scope()
  }
}

export function useTableExplorer(bucket: Ref<string>, nodeId: Ref<string | null>) {
  const state = ref<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  const error = ref<string | null>(null)
  const namespaces = ref<NamespaceEntry[]>([])
  const scopeKey = () => `${bucket.value}|${nodeId.value ?? ''}`
  const start = guard(scopeKey)

  async function load() {
    const current = start()
    if (!bucket.value) return void (state.value = 'idle')
    const scope: Scope = { bucket: bucket.value, nodeId: nodeId.value }
    state.value = 'loading'
    error.value = null
    try {
      const client = await nodeClientReady(scope.nodeId)
      const names = await listNamespaces(scope.bucket, client)
      const entries = await Promise.all(names.map(async (name): Promise<NamespaceEntry> => {
        try {
          return { name, tables: await listTables(scope.bucket, name, client) }
        } catch (cause) {
          return { name, tables: null, error: failureText(cause) }
        }
      }))
      if (!current()) return
      namespaces.value = entries
      state.value = 'ready'
    } catch (cause) {
      if (!current()) return
      namespaces.value = []
      error.value = failureText(cause)
      state.value = 'failed'
    }
  }

  watch([bucket, nodeId, sessionEpoch], () => {
    namespaces.value = []
    void load()
  }, { immediate: true })

  const tables = computed<TableRef[]>(() =>
    namespaces.value.flatMap((entry) => (entry.tables ?? []).map((table) => ({ namespace: entry.name, table }))))
  /** True when a namespace's tables could not be read, so the list is not every table. */
  const partial = computed(() => namespaces.value.some((entry) => entry.tables === null))

  return { state, error, namespaces, tables, partial, reload: load }
}

/**
 * The metadata and sample rows of one table, or of one of its snapshots or releases, read while
 * `active`. The bucket, node and table are taken before the node's address resolves; closing
 * drops every read still on its way and the sample, so a reopened table shows no old rows.
 */
export function useTableDetails(bucket: Ref<string>, nodeId: Ref<string | null>, target: Ref<TableRef | null>, active: Ref<boolean>) {
  const loaded = ref<LoadedTable | null>(null)
  const loadError = ref<string | null>(null)
  const sample = ref<TableInspectReport | null>(null)
  const sampleError = ref<string | null>(null)
  const sampling = ref(false)
  const scopeKey = () => `${active.value}|${bucket.value}|${nodeId.value ?? ''}|${target.value?.namespace}|${target.value?.table}`
  const startLoad = guard(scopeKey)
  const startSample = guard(scopeKey)

  async function load() {
    const current = startLoad()
    loaded.value = null
    loadError.value = null
    const [table, name, node] = [target.value, bucket.value, nodeId.value]
    if (!table || !active.value) return
    try {
      const client = await nodeClientReady(node)
      if (!current()) return
      const answer = await loadTable(name, table.namespace, table.table, client)
      if (current()) loaded.value = answer
    } catch (cause) {
      if (current()) loadError.value = failureText(cause)
    }
  }

  /** Reads the first rows of the current snapshot, a pinned snapshot or a release. */
  async function inspect(pick: { snapshotId?: string | null; release?: string | null } = {}, rows = 50) {
    const current = startSample()
    sample.value = null
    sampleError.value = null
    const [table, name, node] = [target.value, bucket.value, nodeId.value]
    if (!table || !active.value) return
    sampling.value = true
    try {
      const client = await nodeClientReady(node)
      if (!current()) return
      const answer = await inspectTable(name, table.namespace, table.table, { rows, ...pick }, client)
      if (current()) sample.value = answer
    } catch (cause) {
      if (current()) sampleError.value = failureText(cause)
    } finally {
      if (current()) sampling.value = false
    }
  }

  watch([bucket, nodeId, target, active, sessionEpoch], () => {
    startSample()
    sample.value = null
    sampleError.value = null
    sampling.value = false
    void load()
  }, { immediate: true })

  return { loaded, loadError, sample, sampleError, sampling, reload: load, inspect }
}

export type TableAction =
  | { kind: 'ingest'; body: TableIngestRequest }
  | { kind: 'compact'; body: TableCompactRequest }
  | { kind: 'collect'; body: { grace_hours?: number; expire_after_hours?: number } }
  | { kind: 'release'; label: string }

export type TableActionKind = TableAction['kind']

export type TableActionAnswer = QueryJobAccepted | TableCollectReport | TableReleaseResponse

/** Thrown instead of sending a step whose bucket, table or session changed meanwhile. */
export class StaleStep extends Error {
  constructor() {
    super('The bucket or the table changed before the step was sent, so it was not sent.')
    this.name = 'StaleStep'
  }
}

/**
 * Sends one maintenance step to the table's node, once: an unknown outcome is never sent again.
 * `current` is asked once the node's address is known, right before the step goes out.
 */
export async function runTableAction(scope: Scope, table: TableRef, action: TableAction, current: () => boolean = () => true): Promise<TableActionAnswer> {
  const client = await nodeClientReady(scope.nodeId)
  if (!current()) throw new StaleStep()
  const names = [scope.bucket, table.namespace, table.table] as const
  switch (action.kind) {
    case 'ingest':
      return ingestTable(...names, action.body, client)
    case 'compact':
      return compactTable(...names, action.body, client)
    case 'collect':
      return collectTable(...names, action.body, client)
    case 'release':
      return releaseTable(...names, action.label, client)
  }
}

/**
 * Words a failed step or job admission. A refusal of the node keeps its own sentence, also a
 * 503 that names its reason. A timeout (also 408), a lost connection or another 5xx leaves the
 * outcome unknown: the text says so and asks to `check` before the step is sent again.
 */
export function stepFailure(cause: unknown, check: string): string {
  if (cause instanceof StaleStep) return cause.message
  if (cause instanceof ApiError && cause.status !== 408) {
    const reason = cause.details?.message ?? cause.details?.error
    if (cause.status < 500 || (cause.status === 503 && typeof reason === 'string' && reason.trim())) return apiErrorMessage(cause)
  }
  const said = cause instanceof ApiError ? `The node answered ${cause.status} before it finished.` : 'The node did not answer in time.'
  return `${said} It may have taken effect.\n${check}`
}
