// A seeded workflow that starts by itself with a run, an approval, a copy and a notice, and its starts
// in the states a person acts on: waiting for approval, needing attention, rejected, and failed in its run.
import { makeUlid } from '../random'
import type { SimState } from '../state'
import { writersOf, type Group } from '../world'
import type { AutomationEntry, FiringEntry, KeptEntry } from './automations'
import type { StageRun } from './firings'
import { normalSpec } from './rules'
import type { RunEntry } from './runs'
import type { WorkflowEntry } from './store'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

interface Seeded {
  automations: AutomationEntry[]
  firings: FiringEntry[]
  kept: KeptEntry[]
}

export function seedStarts(state: SimState, workflows: WorkflowEntry[], runs: RunEntry[], seeded: Seeded) {
  for (const group of state.world.groups.slice(0, 4)) groupStarts(state, group, workflows, runs, seeded)
}

function groupStarts(state: SimState, group: Group, workflows: WorkflowEntry[], runs: RunEntry[], seeded: Seeded) {
  const now = state.now()
  const quality = workflows.find((entry) => entry.groupId === group.id && entry.name === 'Read quality')
  const results = state.world.buckets.find((bucket) => bucket.groupId === group.id && bucket.nodeSlug === 'n3')
  const raw = state.world.buckets.find((bucket) => bucket.groupId === group.id && bucket.nodeSlug === 'n1')
  if (!quality || !results || !raw) return
  const host = state.node('n3')
  const reads = state.store.list(raw, 'raw/', '', '', 2).objects.map((entry) => `aruna://${state.node(raw.nodeSlug).id}@${raw.name}/${entry.key}`)
  const data = (bucket: string, slug: string, prefix: string) => `/${state.world.realmId}/g/${group.id}/data/${state.node(slug).id}/${bucket}/${prefix}**`
  const admin = group.admins[0]!
  const author = writersOf(group).at(-1) ?? admin
  const created = now - 30 * DAY_MS
  const spec = normalSpec({
    triggers: [{ kind: 'manual' }],
    conditions: { mode: 'all', items: [] },
    stages: [
      { name: 'check', kind: 'run', workflow_id: quality.id, version: 3, values_json: JSON.stringify({ reads }), output_bucket: results.name, output_prefix: 'checked/', secrets: {}, provenance_crate: false },
      { name: 'review', kind: 'approval', message: 'Look at the quality report before the reads are shared.', timeout_ms: 2 * DAY_MS },
      { name: 'share', kind: 'copy', needs: ['check', 'review'], from_stage: 'check', dest_bucket: results.name, dest_template: 'shared/{date}/{filename}' },
      { name: 'tell', kind: 'notify', audience: 'group_members', message: 'Checked reads are shared.' },
    ],
    scope: { read: [data(raw.name, 'n1', 'raw/')], write: [data(results.name, 'n3', 'checked/'), data(results.name, 'n3', 'shared/')], metadata: [], workflows: [{ workflow_id: quality.id, version: 3 }], audiences: ['group_members'], secrets: [], allow_downgrade: false, allow_outside_input: false, limits: {} },
  })
  const automation: AutomationEntry = {
    id: makeUlid(created, state.seed, 'automation', group.id, 'share-checked'), groupId: group.id, name: 'Share checked reads',
    description: 'Checks the reads, asks a group admin, then copies the report to the shared folder.', hostNode: host.id, lifecycle: 'active', pauseReason: null,
    spec, pending: null, account: makeUlid(created + HOUR_MS, state.seed, 'account', group.id, 'share-checked'), approvedBy: admin, approvedAtMs: created + HOUR_MS,
    createdBy: author, createdAtMs: created, updatedAtMs: created + HOUR_MS, revision: 4, workflowId: null,
  }
  seeded.automations.push(automation)
  // The seeded runs of Read quality from 7 hours, 2 days and 4 days ago (history.ts) stand for the runs these starts made.
  const runAt = (agoMs: number) => runs.find((run) => run.groupId === group.id && run.workflowId === quality.id && Math.abs(now - agoMs - run.createdAtMs) < HOUR_MS)?.id ?? null
  // The node marks a workflow run that a start made with that start (run_wire.rs firing_id).
  const mark = (firing: FiringEntry) => {
    for (const stage of firing.stages) {
      const run = runs.find((entry) => entry.id === stage.receipt.workflow_run_id)
      if (run) run.automation = { automationId: automation.id, firingId: firing.id }
    }
    return firing
  }
  const stage = (name: string, stateName: string, startedAtMs: number | null, finishedAtMs: number | null, receipt: Partial<StageRun['receipt']> = {}, error: string | null = null): StageRun => ({
    name, state: stateName, attempt: 1, startedAtMs, finishedAtMs, error,
    receipt: { workflow_run_id: null, outputs_count: 0, copied: [], dataset_id: null, notified: null, approved_by: null, rejected_by: null, expires_at: null, preview: null, ...receipt },
  })
  const firing = (key: string, atMs: number, stateName: string, stages: StageRun[], revision = automation.revision): FiringEntry => ({
    id: makeUlid(atMs, state.seed, 'firing', automation.id, key), automationId: automation.id, groupId: group.id, revision, attempt: 1, state: stateName,
    triggerKind: 'manual', triggerEvent: { kind: 'manual', actor: author, values: {} }, spec, stages, resolutions: [],
    createdAtMs: atMs, updatedAtMs: atMs + HOUR_MS, finishedAtMs: stateName === 'failed' ? atMs + 2 * HOUR_MS : null, error: null, reason: null, checked: [],
  })

  const waitAt = now - 7 * HOUR_MS
  seeded.firings.push(mark(firing('waiting', waitAt, 'waiting_for_approval', [
    stage('check', 'succeeded', waitAt, waitAt + HOUR_MS, { workflow_run_id: runAt(7 * HOUR_MS), outputs_count: 3 }),
    stage('review', 'waiting_for_approval', waitAt + HOUR_MS, null, { expires_at: new Date(waitAt + HOUR_MS + 2 * DAY_MS).toISOString(), preview: 'Look at the quality report before the reads are shared.' }),
    stage('share', 'pending', null, null),
    stage('tell', 'pending', null, null),
  ])))

  const lostAt = now - 2 * DAY_MS
  const lost = firing('attention', lostAt, 'needs_attention', [
    stage('check', 'succeeded', lostAt, lostAt + HOUR_MS, { workflow_run_id: runAt(2 * DAY_MS), outputs_count: 3 }),
    stage('review', 'succeeded', lostAt + HOUR_MS, lostAt + 2 * HOUR_MS, { approved_by: admin }),
    stage('share', 'needs_attention', lostAt + 2 * HOUR_MS, null, {
      copied: [{ source_key: 'checked/multiqc_report.html', source_version: makeUlid(lostAt, state.seed, 'version', group.id, 'report'), dest_bucket: results.name, dest_key: 'shared/2026-11-27/multiqc_report.html', dest_version: makeUlid(lostAt + 2 * HOUR_MS, state.seed, 'version', group.id, 'copy'), bytes: 1_843_200 }],
    }, 'copy outcome unknown: the answer for shared/2026-11-27/fastqc_data.txt was lost'),
    stage('tell', 'pending', null, null),
  ])
  seeded.firings.push(mark(lost))

  // The run of its check failed (history.ts), so the steps after it were skipped.
  const brokeAt = now - 5 * DAY_MS
  const broke = runAt(5 * DAY_MS)
  if (broke) {
    seeded.firings.push(mark(firing('broke', brokeAt, 'failed', [
      stage('check', 'failed', brokeAt, brokeAt + HOUR_MS, { workflow_run_id: broke }, `workflow run ${broke} failed`),
      stage('review', 'skipped', null, brokeAt + HOUR_MS),
      stage('share', 'skipped', null, brokeAt + HOUR_MS),
      stage('tell', 'skipped', null, brokeAt + HOUR_MS),
    ])))
  }

  const rejectedAt = now - 4 * DAY_MS
  seeded.firings.push(mark(firing('rejected', rejectedAt, 'failed', [
    stage('check', 'succeeded', rejectedAt, rejectedAt + HOUR_MS, { workflow_run_id: runAt(4 * DAY_MS), outputs_count: 3 }),
    stage('review', 'failed', rejectedAt + HOUR_MS, rejectedAt + 2 * HOUR_MS, { rejected_by: admin }, 'rejected by approver'),
    stage('share', 'skipped', null, rejectedAt + 2 * HOUR_MS),
    stage('tell', 'skipped', null, rejectedAt + 2 * HOUR_MS),
  ], automation.revision - 1)))
}
