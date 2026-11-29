// Which maintenance steps a table offers: those the node can take for this person. The node
// still checks every step; a step whose permission, policy or executor is not known is left out.
import type { TableActionKind } from '@/composables/useTableExplorer'

export interface StepFacts {
  /** The session may write the table's own path, as collect, ingest and compact need. */
  writeTable: boolean
  /** The session may write the table's release crates. */
  writeRelease: boolean
  /** The person may write the group's data root on the table's node, as a table job needs. */
  groupWrite: boolean
  /** Runs are in effect for the group on the table's node, as a table job needs. */
  runs: boolean
  /** The table's node advertises an executor that runs the job. */
  executor: boolean
}

const ORDER: TableActionKind[] = ['ingest', 'compact', 'release', 'collect']

export function allowedSteps(facts: StepFacts): TableActionKind[] {
  const jobs = facts.writeTable && facts.groupWrite && facts.runs && facts.executor
  return ORDER.filter((kind) => (kind === 'release' ? facts.writeRelease : kind === 'collect' ? facts.writeTable : jobs))
}
