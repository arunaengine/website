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
  active: 'Active',
} as const
