// What counts as in progress among runs, by the state words the Desk reads. The Monitor counts the
// same runs: a run that has not ended, waiting for approval and needing attention included.
export const IN_PROGRESS: readonly string[] = ['Running', 'Queued', 'Paused', 'Canceling', 'Waiting for approval', 'Needs attention']

/** The condition of a source of runs on the runs in progress. */
export const IN_PROGRESS_WHERE = `where state in (${IN_PROGRESS.map((state) => `'${state}'`).join(', ')})`
