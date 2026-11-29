// One SQL statement over a bucket's files or tables, run by the node that holds the bucket:
// inline rows, a result stored as a file, or a compute job. A new run, a cancel, another
// bucket or another session drops the answer still on its way; nothing is sent again by itself.
import { ref, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { guard } from '@/composables/useTableExplorer'
import { ApiError, failureText } from '@/lib/api/client'
import {
  isStored,
  runSql,
  submitSqlJob,
  type QueryJobAccepted,
  type SqlJobRequest,
  type SqlRequest,
  type SqlRows,
  type SqlStored,
  type TableSource,
} from '@/lib/api/tables'

/** A table name the statement starts with, such as the table the query was opened for. */
export interface SqlSeed {
  alias: string
  source: TableSource
}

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
    const began = now()
    try {
      const client = await nodeClientReady(nodeId.value, sessionEpoch.value, abort.signal)
      const answer = await runSql(bucket.value, request, client, abort.signal)
      if (!current()) return
      elapsedMs.value = now() - began
      if (isStored(answer)) stored.value = answer
      else rows.value = answer
    } catch (cause) {
      if (!current()) return
      if (abort.signal.aborted) canceled.value = true
      else error.value = stated(cause)
    } finally {
      if (current()) {
        running.value = false
        controller = null
      }
    }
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
    try {
      const client = await nodeClientReady(nodeId.value)
      const accepted = await submitSqlJob({ ...body, bucket: bucket.value }, client)
      if (current()) job.value = accepted
    } catch (cause) {
      // Without the node's refusal the job may have been admitted, so it is not sent again.
      const refused = cause instanceof ApiError && cause.status < 500
      if (current()) error.value = refused ? stated(cause) : `${failureText(cause)}\nCheck the runs before you submit it again.`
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

  return { running, rows, stored, job, error, canceled, elapsedMs, run, cancel, submit }
}

// A busy worker pool or a too large answer is said in words; other refusals keep the node's text.
function stated(cause: unknown): string {
  if (cause instanceof ApiError && cause.status === 503) return `Every query worker of the node is busy or none runs.\n${cause.message}`
  if (cause instanceof ApiError && cause.status === 413) return 'The answer is larger than the inline limit. Store it as a file instead.'
  return failureText(cause)
}
