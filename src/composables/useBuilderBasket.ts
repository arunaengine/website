// Per-view basket that accumulates heterogeneous import rows and submits them:
// connector and internal (aruna_native) rows through synchronous staging, local
// files through the persistent upload queue. A FACTORY, not a module singleton:
// each builder view owns its own basket, cleared when the view unmounts.
import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { stagingErrorMessage, useStaging } from './useStaging'
import { useUploadQueue } from './useUploadQueue'
import { useAruna } from './useAruna'
import { useRealmNodes } from './useRealmNodes'
import { portalConfig } from '@/lib/config'
import { ApiError, MAX_NAMED_ERRORS, refusedStagingJobs, startedStagingJobs, type StagingBatchRequest, type StagingBatchResponse, type StagingJob, type StagingJobPhase, type StagingJobState, type StagingStrategy } from '@/lib/api'

export type BasketSourceKind = 'internal' | 'connector' | 'upload'
export type BasketRowState = 'ready' | 'blocked' | 'submitting' | 'done' | 'error'

export interface BuilderRow {
  id: number
  sourceKind: BasketSourceKind
  // s3:// reference (internal), connector-relative path (connector), file name (upload).
  source: string
  targetKey: string
  strategy: StagingStrategy | null
  groupId: string | null
  /** The bucket and node the row was added for; a retry after a switch still goes there. */
  bucket: string
  nodeId: string | null
  connectorId: string | null
  connectorName: string | null
  size: number | null
  keyEdited: boolean
  state: BasketRowState
  progress: number
  error: string | null
  blockedReason: string | null
  // Links an upload row to its useUploadQueue item for live progress.
  uploadId: number | null
  finishing?: boolean
  /** The started jobs of an import whose end was not seen, and the nodes that started none. */
  jobs?: { started: Array<{ nodeId: string | null; jobId: string }>; refused: string | null }
  phase?: StagingJobPhase
  progressCurrent?: number
  progressTotal?: number | null
  progressUnit?: 'items' | 'bytes'
  currentPath?: string | null
  // Connector rows only: the source is a whole folder (staged via the batch
  // endpoint's `prefixes`; per-item staging cannot express it).
  isPrefix?: boolean
}

export interface StagingSeed {
  source: string
  /** Existing target key when re-staging a source already present in the bucket. */
  targetKey?: string
  strategy: StagingStrategy
  groupId: string
  connectorId: string | null
  connectorName: string | null
  blockedReason?: string
  isPrefix?: boolean
}

const UNNAMED_OUTCOME = `Not confirmed, the node names at most ${MAX_NAMED_ERRORS} failed files. Check the bucket before a retry.`
const IMPORT_NOT_SHOWN =
  'The node does not show this import any more, so its end is not known. Check the bucket before you remove this row and add it again.'
const SAME_TARGET = 'Another file in the basket has the same target key, or one is still being added there. Change the key.'

// Builder ships on by default; a deployment can still disable it by serving
// `{ "features": { "builder": false } }` in portal-config.json.
export function builderEnabled(): boolean {
  return portalConfig().features.builder !== false
}

function basename(path: string): string {
  const stripped = path.replace(/^s3:\/\//, '').replace(/\/+$/, '')
  return stripped.split('/').filter(Boolean).pop() ?? stripped
}

// aruna_native staging reads the s3://bucket/key reference as a connector-relative
// bucket/key path; every other kind already carries a relative path.
function stagingSourcePath(row: BuilderRow): string {
  return row.sourceKind === 'internal' ? row.source.replace(/^s3:\/\//, '') : row.source
}

function normalizedPrefixPath(path: string): string {
  let normalized = path.trim()
  while (normalized.startsWith('./')) normalized = normalized.slice(2)
  if (normalized === '.') return ''
  return normalized.replace(/\/+$/, '')
}

function sourceMatchesPrefix(sourcePath: string, prefixPath: string): boolean {
  const source = normalizedPrefixPath(sourcePath)
  const prefix = normalizedPrefixPath(prefixPath)
  return !prefix || source === prefix || source.startsWith(`${prefix}/`)
}

// No answer, or a busy or failing node: the import still runs there, so its state is read again.
function transient(err: unknown): boolean {
  if (err instanceof ApiError) return err.status >= 500 || err.status === 408 || err.status === 429
  return err instanceof TypeError || (err instanceof DOMException && err.name === 'TimeoutError')
}

function stagingEndpointMissing(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false
  if (err.status === 405 || err.status === 501) return true
  return err.status === 404 && err.message.trim().toLowerCase() === '404 not found'
}

export function useBuilderBasket(ctx: {
  bucket: Ref<string>
  prefix: Ref<string>
  groupId: Ref<string | null>
  /** The node holding the bucket; staging requests go there. */
  nodeId?: Ref<string | null | undefined>
  /** Keys already present in the caller's listing; uploads targeting one are marked as overwriting. */
  existingKeys?: Ref<ReadonlySet<string>>
}) {
  const staging = useStaging()
  const uploads = useUploadQueue()

  const rows = ref<BuilderRow[]>([])
  const files = new Map<number, File>()
  // Imports whose row was removed while they ran; they can still write their target.
  const removedImports: BuilderRow[] = []
  let counter = 0

  function targetFor(source: string): string {
    return `${ctx.prefix.value}${basename(source)}`
  }

  function dedupeKey(kind: BasketSourceKind, source: string, size: number | null, modified?: number, ...from: (string | null)[]): string {
    return kind === 'upload' ? `upload|${source}|${size ?? ''}|${modified ?? ''}` : JSON.stringify([kind, source, ...from])
  }

  const seen = new Set<string>()
  function rowKey(row: BuilderRow): string {
    return dedupeKey(row.sourceKind, row.source, row.size, files.get(row.id)?.lastModified, row.groupId, row.connectorId)
  }

  // Files of one target would hide each other, so a later one waits until its key changes or the
  // other row is gone. A folder row names no file, so it takes no target.
  function blockSameTargets() {
    const targetOf = (row: BuilderRow) => JSON.stringify([row.nodeId, row.bucket, row.targetKey.trim()])
    const started = rows.value.filter((row) => row.state !== 'ready' && row.state !== 'blocked')
    const importing = removedImports.filter((row) => row.state === 'submitting')
    const taken = new Set([...started, ...importing].filter((row) => !row.isPrefix).map(targetOf))
    // An upload goes on without its row, and a paused one starts again by itself.
    for (const item of uploads.items.value) {
      if (item.state === 'queued' || item.state === 'uploading' || item.pausedForSession) {
        taken.add(JSON.stringify([item.nodeId, item.bucket, item.key]))
      }
    }
    for (const row of rows.value) {
      if (row.isPrefix || (row.state !== 'ready' && row.state !== 'blocked')) continue
      const target = targetOf(row)
      if (row.state === 'ready' && taken.has(target)) {
        row.state = 'blocked'
        row.blockedReason = SAME_TARGET
      } else if (row.blockedReason === SAME_TARGET && !taken.has(target)) {
        row.state = 'ready'
        row.blockedReason = null
      }
      taken.add(target)
    }
  }

  function addStaging(kind: 'internal' | 'connector', seeds: StagingSeed[]): number {
    const batch: BuilderRow[] = []
    for (const seed of seeds) {
      const key = dedupeKey(kind, seed.source, null, undefined, seed.groupId, seed.connectorId)
      if (seen.has(key)) continue
      seen.add(key)
      const blocked = Boolean(seed.blockedReason) || !seed.connectorId
      batch.push({
        id: ++counter,
        sourceKind: kind,
        source: seed.source,
        targetKey: seed.targetKey ?? (seed.isPrefix ? `${ctx.prefix.value}${basename(seed.source)}/` : targetFor(seed.source)),
        strategy: seed.strategy,
        groupId: seed.groupId,
        bucket: ctx.bucket.value,
        nodeId: ctx.nodeId?.value ?? null,
        connectorId: seed.connectorId,
        connectorName: seed.connectorName,
        size: null,
        keyEdited: false,
        state: blocked ? 'blocked' : 'ready',
        progress: 0,
        error: null,
        blockedReason: seed.blockedReason ?? (seed.connectorId ? null : 'No connector selected.'),
        uploadId: null,
        ...(seed.isPrefix ? { isPrefix: true } : {}),
      })
    }
    if (batch.length) rows.value = rows.value.concat(batch)
    blockSameTargets()
    return batch.length
  }

  // A picked folder's files carry webkitRelativePath; keep the folder
  // structure in the source label and the target key.
  function uploadSource(file: File): string {
    const relative = file.webkitRelativePath
    return relative && relative.length ? relative : file.name
  }

  function addUploads(list: File[]): number {
    const batch: BuilderRow[] = []
    for (const file of list) {
      const source = uploadSource(file)
      const key = dedupeKey('upload', source, file.size, file.lastModified)
      if (seen.has(key)) continue
      seen.add(key)
      const row: BuilderRow = {
        id: ++counter,
        sourceKind: 'upload',
        source,
        targetKey: `${ctx.prefix.value}${source}`,
        strategy: null,
        groupId: ctx.groupId.value,
        bucket: ctx.bucket.value,
        nodeId: ctx.nodeId?.value ?? null,
        connectorId: null,
        connectorName: null,
        size: file.size,
        keyEdited: false,
        state: 'ready',
        progress: 0,
        error: null,
        blockedReason: null,
        uploadId: null,
      }
      files.set(row.id, file)
      batch.push(row)
    }
    if (batch.length) rows.value = rows.value.concat(batch)
    blockSameTargets()
    return batch.length
  }

  function editKey(id: number, value: string) {
    const row = rows.value.find((entry) => entry.id === id)
    if (!row) return
    row.keyEdited = true
    row.targetKey = value
    blockSameTargets()
  }

  function removeRow(id: number) {
    const row = rows.value.find((entry) => entry.id === id)
    if (row?.state === 'submitting' && row.sourceKind !== 'upload') removedImports.push(row)
    if (row) seen.delete(rowKey(row))
    files.delete(id)
    rows.value = rows.value.filter((entry) => entry.id !== id)
    blockSameTargets()
  }

  function clearDone() {
    for (const row of rows.value) {
      if (row.state === 'done') {
        seen.delete(rowKey(row))
        files.delete(row.id)
      }
    }
    rows.value = rows.value.filter((entry) => entry.state !== 'done')
    blockSameTargets()
  }

  function startUpload(row: BuilderRow, hold = false) {
    const file = files.get(row.id)
    if (!file) {
      row.state = 'error'
      row.error = 'File no longer available for upload.'
      return
    }
    row.state = 'submitting'
    row.error = null
    const targetKey = row.targetKey.trim()
    uploads.enqueue([file], {
      bucket: row.bucket,
      prefix: ctx.prefix.value,
      groupId: row.groupId,
      key: targetKey,
      overwrite: ctx.existingKeys?.value.has(targetKey) ?? false,
      nodeId: row.nodeId,
      hold,
    })
    // enqueue appends synchronously, so the row's item is the last one.
    row.uploadId = uploads.items.value[uploads.items.value.length - 1]?.id ?? null
  }

  async function runStaging(row: BuilderRow) {
    if (!row.connectorId || !row.strategy || !row.groupId) return
    row.state = 'submitting'
    row.error = null
    const strategy = row.strategy === 'sync' ? 'snapshot' : row.strategy
    try {
      await staging.submitStaging({
        strategy,
        groupId: row.groupId,
        connectorId: row.connectorId,
        connectorName: row.connectorName ?? row.connectorId,
        sourcePath: stagingSourcePath(row),
        bucket: row.bucket,
        key: row.targetKey.trim(),
      })
      row.state = 'done'
      row.progress = 100
    } catch (err) {
      row.state = 'error'
      row.error = stagingErrorMessage(err, strategy)
    }
  }

  // Staging rows sharing group+connector+strategy submit as one durable job;
  // older nodes fall back through batch staging to one-shot file staging.
  const { stageBatch, createStagingJob, getStagingJob } = useAruna()
  const { displayName } = useRealmNodes()
  let jobsUnsupported = false
  let batchUnsupported = false
  let disposed = false
  onScopeDispose(() => (disposed = true))

  function batchGroups(pending: BuilderRow[]): BuilderRow[][] {
    const groups = new Map<string, BuilderRow[]>()
    for (const row of pending) {
      const key = `${row.groupId}|${row.connectorId}|${row.strategy === 'sync' ? 'snapshot' : row.strategy}`
      const list = groups.get(key) ?? []
      list.push(row)
      groups.set(key, list)
    }
    return [...groups.values()]
  }

  function applyBatchResponse(batch: BuilderRow[], response: StagingBatchResponse) {
    const bySource = new Map(response.results.map((result) => [result.source_path, result]))
    for (const row of batch) {
      const result = bySource.get(stagingSourcePath(row))
      if (row.isPrefix) {
        const failed = response.results.find(
          (entry) => entry.status === 'error' && sourceMatchesPrefix(entry.source_path, stagingSourcePath(row)),
        )
        row.state = failed ? 'error' : 'done'
        row.error = failed ? failed.error ?? 'Some entries failed to stage.' : null
        row.progress = failed ? 0 : 100
      } else if (result && result.status === 'ok') {
        row.state = 'done'
        row.progress = 100
      } else {
        row.state = 'error'
        row.error = result?.error ?? 'The node returned no result for this entry.'
      }
    }
  }

  // The jobs of one import count together; the phase is that of one that still runs.
  function applyJobProgress(batch: BuilderRow[], jobs: StagingJob[]) {
    const job = jobs.find((entry) => !TERMINAL_STATES.has(entry.state)) ?? jobs[0]!
    const sum = (field: 'items_current' | 'items_total' | 'bytes_current' | 'bytes_total') =>
      jobs.reduce<number | null>((all, { progress }) => (all == null || progress[field] == null ? null : all + progress[field]), 0)
    const bytes = sum('bytes_total')
    const useBytes = job.strategy === 'snapshot' && bytes != null && bytes > 0
    const current = sum(useBytes ? 'bytes_current' : 'items_current') ?? 0
    const total = useBytes ? bytes : sum('items_total')
    for (const row of batch) {
      row.error = row.jobs?.refused ?? null
      row.phase = job.phase
      row.progressCurrent = current
      row.progressTotal = total
      row.progressUnit = useBytes ? 'bytes' : 'items'
      row.currentPath = job.progress.current_path
      row.progress = total ? Math.min(100, (current / total) * 100) : 0
    }
  }

  const TERMINAL_STATES = new Set<StagingJobState>(['done', 'failed', 'cancelled', 'not_run', 'indeterminate'])
  function endError(state: StagingJobState): string {
    if (state === 'cancelled') return 'Import was canceled.'
    if (state === 'not_run') return 'Import was not run.'
    if (state === 'indeterminate') return 'Import outcome is unknown. Check the bucket before a retry.'
    return 'Staging failed.'
  }

  function finishJobs(batch: BuilderRow[], jobs: StagingJob[]) {
    applyJobProgress(batch, jobs)
    const unfinished = jobs.find((job) => job.state !== 'done')
    for (const row of batch) {
      const source = stagingSourcePath(row)
      const failure = jobs.flatMap((job) => job.errors).find((entry) =>
        row.isPrefix ? sourceMatchesPrefix(entry.source_path, source) : entry.source_path === source,
      )
      if (unfinished || failure || row.jobs?.refused) {
        row.state = 'error'
        row.error = failure?.error ?? row.jobs?.refused ?? unfinished?.error ?? endError(unfinished?.state ?? 'failed')
      } else if (jobs.some((job) => job.errors.length >= MAX_NAMED_ERRORS)) {
        row.state = 'error'
        row.error = UNNAMED_OUTCOME
      } else {
        row.state = 'done'
        row.progress = 100
      }
      // Every job of the import ended, so a retry starts a new one.
      row.jobs = undefined
    }
  }

  function pollDelay(): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, 1_000))
  }

  async function runLegacyBatch(batch: BuilderRow[], body: StagingBatchRequest, nodeId: string | null): Promise<void> {
    if (!batchUnsupported) {
      try {
        applyBatchResponse(batch, await stageBatch(body, nodeId))
        return
      } catch (err) {
        if (!stagingEndpointMissing(err)) throw err
        batchUnsupported = true
      }
    }
    for (const row of batch) {
      if (row.isPrefix) {
        row.state = 'error'
        row.error = 'Folder staging is not supported by this node yet, add the files individually.'
      } else {
        await runStaging(row)
      }
    }
  }

  async function runBatch(batch: BuilderRow[]): Promise<void> {
    const first = batch[0]
    if (!first?.connectorId || !first.strategy || !first.groupId) return
    for (const row of batch) {
      row.state = 'submitting'
      row.error = null
    }
    const body: StagingBatchRequest = {
      group_id: first.groupId,
      connector_id: first.connectorId,
      bucket: first.bucket,
      strategy: first.strategy === 'sync' ? 'snapshot' : first.strategy,
      items: batch
        .filter((row) => !row.isPrefix)
        .map((row) => ({ source_path: stagingSourcePath(row), target_key: row.targetKey.trim() })),
      prefixes: batch
        .filter((row) => row.isPrefix)
        .map((row) => ({ source_prefix: stagingSourcePath(row), target_prefix: row.targetKey.trim() })),
    }
    if (!body.items?.length) delete body.items
    if (!body.prefixes?.length) delete body.prefixes
    // The node the rows were added for, so a later switch cannot move or split the job.
    const nodeId = first.nodeId
    try {
      if (jobsUnsupported) {
        await runLegacyBatch(batch, body, nodeId)
        return
      }
      // An import whose end nobody saw may still run, so a retry follows it instead of a second one.
      let jobs = first.jobs
      if (!jobs) {
        try {
          const answer = await createStagingJob(body, nodeId)
          jobs = { started: startedStagingJobs(answer, nodeId), refused: refusedStagingJobs(answer, displayName) }
        } catch (err) {
          if (!stagingEndpointMissing(err)) throw err
          jobsUnsupported = true
          await runLegacyBatch(batch, body, nodeId)
          return
        }
      }
      for (const row of batch) row.jobs = jobs
      while (true) {
        if (disposed) return
        let answers: StagingJob[]
        try {
          answers = await Promise.all(jobs.started.map((job) => getStagingJob(job.jobId, job.nodeId)))
        } catch (err) {
          // Also the answer for a running import that this token may not see.
          if (err instanceof ApiError && err.status === 404) throw new Error(IMPORT_NOT_SHOWN)
          if (!transient(err)) throw err
          // Its rows are gone, so nobody waits for an answer; their targets stay taken.
          if (!batch.some((row) => rows.value.includes(row))) return
          for (const row of batch) row.error = 'Progress not known, asking the node again.'
          await pollDelay()
          continue
        }
        applyJobProgress(batch, answers)
        if (answers.every((job) => TERMINAL_STATES.has(job.state))) {
          finishJobs(batch, answers)
          return
        }
        await pollDelay()
      }
    } catch (err) {
      for (const row of batch) {
        // The import of a removed row may still run, so its target stays taken.
        if (row.jobs && !rows.value.includes(row)) continue
        row.state = 'error'
        row.error = stagingErrorMessage(err, first.strategy === 'sync' ? 'snapshot' : first.strategy)
      }
    } finally {
      blockSameTargets()
    }
  }

  async function submit() {
    const pending = rows.value.filter((row) => row.state === 'ready')
    const uploadRows = pending.filter((row) => row.sourceKind === 'upload')
    for (const row of uploadRows) startUpload(row, true)
    if (uploadRows.length) uploads.start()
    const stagingRows = pending.filter((row) => row.sourceKind !== 'upload')
    if (!stagingRows.length) return
    // A row can be removed or come to wait for its target while an earlier batch runs.
    for (const batch of batchGroups(stagingRows)) {
      await runBatch(batch.filter((row) => row.state === 'ready' && rows.value.includes(row)))
    }
  }

  async function retryRow(id: number) {
    const row = rows.value.find((entry) => entry.id === id)
    if (!row || row.state !== 'error') return
    if (row.sourceKind !== 'upload') return await runBatch([row])
    // The queue item keeps its target, session and kept parts; a second item would send the file twice.
    const item = uploads.items.value.find((entry) => entry.id === row.uploadId)
    if (item) uploads.retry(item)
    else startUpload(row)
  }

  // Rows belong to the bucket, node and group they were added for. Another target drops every row
  // that is not running or done, so nothing added for one bucket goes into another.
  watch([ctx.bucket, () => ctx.nodeId?.value ?? null, ctx.groupId], () => {
    const kept = rows.value.filter((row) => row.state === 'submitting' || row.state === 'done')
    const keptSet = new Set(kept)
    for (const row of rows.value) {
      if (!keptSet.has(row)) {
        seen.delete(rowKey(row))
        files.delete(row.id)
      }
    }
    rows.value = kept
  })

  // Auto-fill target keys from the (changing) prefix until the user edits a row.
  watch(ctx.prefix, () => {
    for (const row of rows.value) {
      if (!row.keyEdited && (row.state === 'ready' || row.state === 'blocked')) {
        row.targetKey =
          row.sourceKind === 'upload'
            ? `${ctx.prefix.value}${row.source}`
            : row.isPrefix
              ? `${ctx.prefix.value}${basename(row.source)}/`
              : targetFor(row.source)
      }
    }
    blockSameTargets()
  })

  // Mirror live upload queue state onto the linked rows.
  watch(
    uploads.items,
    (items) => {
      const byId = new Map(items.map((entry) => [entry.id, entry]))
      for (const row of rows.value) {
        if (row.uploadId == null) continue
        const item = byId.get(row.uploadId)
        if (!item) continue
        row.progress = item.progress
        row.finishing = item.state === 'uploading' && item.finishing === true
        if (item.state === 'done') row.state = 'done'
        else if (item.state === 'error') {
          row.state = 'error'
          row.error = item.error ?? 'Upload failed.'
        } else if (item.state === 'canceled') {
          row.state = 'error'
          row.error = 'Upload canceled.'
        } else row.state = 'submitting'
      }
      blockSameTargets()
    },
    { deep: true },
  )

  const summary = computed(() => {
    const by = (state: BasketRowState) => rows.value.filter((row) => row.state === state).length
    return {
      total: rows.value.length,
      ready: by('ready'),
      blocked: by('blocked'),
      submitting: by('submitting'),
      done: by('done'),
      error: by('error'),
    }
  })

  const canSubmit = computed(() => summary.value.ready > 0 && summary.value.submitting === 0)
  const busy = computed(() => summary.value.submitting > 0)

  return {
    rows,
    summary,
    canSubmit,
    busy,
    addStaging,
    addUploads,
    editKey,
    removeRow,
    clearDone,
    retryRow,
    submit,
  }
}
