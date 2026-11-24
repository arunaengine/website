// The state words every run, system job and filter shares. A state that only one protocol has
// keeps its own word beside its own label map.
export const STATE_WORDS = {
  queued: 'Queued',
  starting: 'Starting',
  running: 'Running',
  cancelling: 'Cancelling',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  unknown: 'Unknown',
  stopped: 'Stopped',
  active: 'Active',
} as const

const RAW_WORDS: Record<string, string> = {
  queued: STATE_WORDS.queued,
  running: STATE_WORDS.running,
  canceling: STATE_WORDS.cancelling,
  cancelling: STATE_WORDS.cancelling,
  complete: STATE_WORDS.completed,
  completed: STATE_WORDS.completed,
  succeeded: STATE_WORDS.completed,
  failed: STATE_WORDS.failed,
  canceled: STATE_WORDS.cancelled,
  cancelled: STATE_WORDS.cancelled,
  unknown: STATE_WORDS.unknown,
}

/** The shared word for a raw state name; a name without one is capitalised as it is. */
export function stateWord(raw: string): string {
  const name = raw.trim()
  if (!name) return STATE_WORDS.unknown
  return RAW_WORDS[name.toLowerCase()] ?? name.charAt(0).toUpperCase() + name.slice(1)
}
