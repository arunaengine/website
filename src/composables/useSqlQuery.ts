// One SQL statement over a bucket's files or tables, run by the node that holds the bucket:
// inline rows, a file to save, a result stored as a file, or a compute job. A new run, a cancel, another
// bucket or another session drops the answer still on its way; nothing is sent again by itself.
import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { guard, stepFailure } from '@/composables/useTableExplorer'
import { ApiError, failureText } from '@/lib/api/client'
import {
  isStored,
  runSql,
  runSqlDownload,
  submitSqlJob,
  type InlineFormat,
  type QueryJobAccepted,
  type SqlJobRequest,
  type SqlRequest,
  type SqlRows,
  type SqlStored,
} from '@/lib/api/tables'

export type { SqlSeed } from '@/lib/sqlSources'

export function useSqlQuery(bucket: Ref<string>, nodeId: Ref<string | null>, now: () => number = Date.now) {
  const running = ref(false)
  const rows = ref<SqlRows | null>(null)
  const stored = ref<SqlStored | null>(null)
  const job = ref<QueryJobAccepted | null>(null)
  const error = ref<string | null>(null)
  const canceled = ref(false)
  /** How long the node took to answer the last run. */
  const elapsedMs = ref<number | null>(null)
  const start = guard(() => `${bucket.value}|${nodeId.value ?? ''}`)
  let controller: AbortController | null = null

  function clear() {
    rows.value = null
    stored.value = null
    job.value = null
    error.value = null
    canceled.value = false
    elapsedMs.value = null
  }

  /** Runs the statement inline, or stores its result when `request.output` is set. */
  async function run(request: SqlRequest) {
    controller?.abort()
    const current = start()
    const abort = new AbortController()
    controller = abort
    clear()
    running.value = true
    // The bucket and node are taken now; a change while the address resolves sends nothing.
    const target = bucket.value
    const node = nodeId.value
    const began = now()
    try {
      const client = await nodeClientReady(node, sessionEpoch.value, abort.signal)
      if (!current()) return
      const answer = await runSql(target, request, client, abort.signal)
      if (!current()) return
      elapsedMs.value = now() - began
      if (isStored(answer)) stored.value = answer
      else rows.value = answer
    } catch (cause) {
      if (!current()) return
      if (abort.signal.aborted) canceled.value = true
      // A stored result is a write: without an answer it may exist, so it is not run again.
      else error.value = request.output ? stepFailure(cause, 'Check the result bucket before you run it again.') : stated(cause)
    } finally {
      if (current()) {
        running.value = false
        controller = null
      }
    }
  }

  /** The statement's whole answer as a file to save; null when it failed or another request took over. */
  async function download(request: SqlRequest, format: Exclude<InlineFormat, 'json'>): Promise<{ blob: Blob; filename: string } | null> {
    controller?.abort()
    const current = start()
    const abort = new AbortController()
    controller = abort
    clear()
    running.value = true
    const target = bucket.value
    const node = nodeId.value
    try {
      const client = await nodeClientReady(node, sessionEpoch.value, abort.signal)
      if (!current()) return null
      const file = await runSqlDownload(target, { ...request, format }, client, abort.signal)
      return current() ? file : null
    } catch (cause) {
      if (!current()) return null
      if (abort.signal.aborted) canceled.value = true
      else error.value = stated(cause, 'Query it with the result stored as a file instead.')
      return null
    } finally {
      if (current()) {
        running.value = false
        controller = null
      }
    }
  }

  /** Drops the answers and every request still on its way, as a closed dialog does. */
  function reset() {
    controller?.abort()
    controller = null
    start()
    clear()
    running.value = false
  }

  /** Stops waiting for the answer; the read-only statement may still finish on the node. */
  function cancel() {
    controller?.abort()
  }

  /** Submits the statement as a compute job on the bucket's node, once. */
  async function submit(body: Omit<SqlJobRequest, 'bucket'>) {
    controller?.abort()
    const current = start()
    clear()
    running.value = true
    const target = bucket.value
    const node = nodeId.value
    try {
      const client = await nodeClientReady(node)
      if (!current()) return
      const accepted = await submitSqlJob({ ...body, bucket: target }, client)
      if (current()) job.value = accepted
    } catch (cause) {
      // Without the node's refusal the job may have been admitted, so it is not sent again.
      if (current()) error.value = stepFailure(cause, 'Check the runs before you submit it again.')
    } finally {
      if (current()) running.value = false
    }
  }

  watch([bucket, nodeId, sessionEpoch], () => {
    controller?.abort()
    start()
    clear()
    running.value = false
  })
  // A disposed owner, such as an unmounted dialog, takes no answer and sends nothing more.
  if (getCurrentScope()) onScopeDispose(reset)

  return { running, rows, stored, job, error, canceled, elapsedMs, run, download, cancel, submit, reset }
}

// A too large answer is said in words, and so is a 503 without a reason; other refusals keep
// the node's own text, also a 503 that names its reason.
function stated(cause: unknown, larger = 'Store it as a file instead.'): string {
  if (cause instanceof ApiError && cause.status === 503) {
    const reason = cause.details?.message ?? cause.details?.error
    return typeof reason === 'string' && reason.trim() ? reason : 'Every query worker of the node is busy, or none runs.'
  }
  if (cause instanceof ApiError && cause.status === 413) return `The answer is larger than the inline limit. ${larger}`
  const text = failureText(cause)
  // The engine names a refused statement by its plan, such as `DDL not supported: CreateMemoryTable`.
  if (/\b(DDL|DML) not supported\b/i.test(text)) return 'Only statements that read run here. Creating, changing or dropping tables is refused; use SELECT.'
  return text
}
