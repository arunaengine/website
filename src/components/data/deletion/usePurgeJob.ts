// One fenced storage purge, from submission to a terminal state. Progress from
// completed batches is retained so a failure still shows what was committed.
import { ref } from 'vue'
import {
  controlStoragePurge,
  getStoragePurgeJob,
  getStoragePurgeState,
  purgePauseOf,
  isTerminalStoragePurgeJob,
  retainStoragePurgeProgress,
  startStoragePurge,
  storageDeletionErrorMessage,
  type StoragePurgeJobStatus,
  type StoragePurgeOperation,
  type StoragePurgeProgress,
  type StoragePurgeSubmission,
} from '@/lib/storageDeletion'
import type { ApiClientOptions } from '@/lib/api'

const POLL_INTERVAL_MS = 1_000
// A failed read waits twice as long as the one before, up to this.
const POLL_BACKOFF_MS = 30_000

// No answer, or a busy or failing node: the job still runs there, so the read is tried again.
function transient(err: unknown): boolean {
  const status = (err as { status?: number }).status
  return typeof status !== 'number' || status >= 500 || status === 408 || status === 429
}

export function usePurgeJob() {
  const submission = ref<StoragePurgeSubmission | null>(null)
  const status = ref<StoragePurgeJobStatus | null>(null)
  const progress = ref<StoragePurgeProgress | null>(null)
  // The node's `paused` field wins; until it says, a pause the node accepted counts.
  const paused = ref(false)
  // Why the last read of the running job failed; the job and its controls stay.
  const pollError = ref<string | null>(null)
  // False once the node lacks the state route; the pause is then tracked here.
  let stateRoute = true
  let runId = 0

  function reset() {
    ++runId
    submission.value = null
    status.value = null
    progress.value = null
    paused.value = false
    pollError.value = null
    stateRoute = true
  }

  // The node's own pause word; a node without the route keeps the local tracking.
  async function readState(jobId: string, client: ApiClientOptions, id: number) {
    if (!stateRoute) return
    try {
      const answer = await getStoragePurgeState(jobId, client)
      const word = purgePauseOf(answer)
      if (id === runId && word !== null) paused.value = word
    } catch (err) {
      const status = (err as { status?: number }).status
      // A late answer of an older run says nothing about the route of the newer one.
      if (id === runId && (status === 404 || status === 405 || status === 501)) stateRoute = false
    }
  }

  /** Resolves with the terminal status, or null when a newer run took over. */
  async function run(
    operation: StoragePurgeOperation,
    client: ApiClientOptions,
  ): Promise<StoragePurgeJobStatus | null> {
    reset()
    const id = runId
    const started = await startStoragePurge(operation, client)
    if (id !== runId) return null
    submission.value = started
    let failures = 0
    for (;;) {
      let next: StoragePurgeJobStatus
      try {
        next = await getStoragePurgeJob(started.job_id, client)
      } catch (err) {
        if (id !== runId) return null
        if (!transient(err)) throw err
        pollError.value = storageDeletionErrorMessage(err)
        failures++
        await new Promise((resolve) => setTimeout(resolve, Math.min(POLL_INTERVAL_MS * 2 ** failures, POLL_BACKOFF_MS)))
        if (id !== runId) return null
        continue
      }
      if (id !== runId) return null
      failures = 0
      pollError.value = null
      if (next.kind !== 'storage_purge') {
        throw new Error(`System job ${started.job_id} is not a permanent deletion.`)
      }
      status.value = next
      if (typeof next.paused === 'boolean') paused.value = next.paused
      else await readState(started.job_id, client, id)
      if (id !== runId) return null
      progress.value = retainStoragePurgeProgress(progress.value, next.progress)
      if (isTerminalStoragePurgeJob(next.state)) return next
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
      if (id !== runId) return null
    }
  }

  /** Pauses, resumes or aborts the running delete; the poll shows the new state. */
  async function control(action: 'pause' | 'resume' | 'abort', client: ApiClientOptions) {
    if (!submission.value) return
    const id = runId
    const answer = await controlStoragePurge(submission.value.job_id, action, client)
    // A newer run owns the pause state now.
    if (id !== runId) return
    const word = purgePauseOf(answer)
    if (word !== null) paused.value = word
    else if (action === 'pause') paused.value = true
    else if (action === 'resume') paused.value = false
  }

  return { submission, status, progress, paused, pollError, reset, run, control }
}

export type PurgeJob = ReturnType<typeof usePurgeJob>
