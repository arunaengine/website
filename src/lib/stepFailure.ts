// How a sent change failed, in words: the node's refusal, or an outcome nobody knows. A change
// whose outcome is unknown is never sent again by itself; the text asks to check first.
import { ApiError, apiErrorMessage } from '@/lib/api/client'

/** Thrown instead of sending a step whose bucket, table or session changed meanwhile. */
export class StaleStep extends Error {
  constructor() {
    super('The bucket or the table changed before the step was sent, so it was not sent.')
    this.name = 'StaleStep'
  }
}

// Refusals a node gives before it changes anything.
const BEFORE_WORK = [400, 401, 403, 404]

/**
 * Words a failed step, job admission or create. A refusal of the node keeps its own sentence,
 * also a 503 that names its reason. A timeout (also 408), a lost connection or another 5xx
 * leaves the outcome unknown and asks to `check` before it is sent again. A `partial` step may
 * have done part of its work before any refusal but one given before work, so those ask too.
 */
export function stepFailure(cause: unknown, check: string, partial = false): string {
  if (cause instanceof StaleStep) return cause.message
  if (cause instanceof ApiError && cause.status !== 408) {
    const reason = cause.details?.message ?? cause.details?.error
    const refused = cause.status < 500 || (cause.status === 503 && typeof reason === 'string' && reason.trim() !== '')
    if (refused) return partial && !BEFORE_WORK.includes(cause.status) ? `${apiErrorMessage(cause)}\n${check}` : apiErrorMessage(cause)
  }
  const said = cause instanceof ApiError ? `The node answered ${cause.status} before it finished.` : 'The node did not answer in time.'
  return `${said} It may have taken effect.\n${check}`
}
