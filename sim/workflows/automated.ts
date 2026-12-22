// The example automations of the seed: on, paused with kept events, waiting for approval, a draft,
// one with tight limits and one with a change that waits, each with the scope its stages need.
import { makeUlid } from '../random'
import type { SimState } from '../state'
import { writersOf, type Group } from '../world'
import type { AutomationEntry } from './automations'
import type { FiringEntry, KeptEntry } from './firings'
import { normalSpec, type Spec } from './rules'
import { digestOf, type WorkflowEntry } from './store'

const ZONE = 'Europe/Berlin'
const HOUR_MS = 3_600_000

interface Seeded {
  automations: AutomationEntry[]
  firings: FiringEntry[]
  kept: KeptEntry[]
}

export function seedAutomations(state: SimState, workflows: WorkflowEntry[]): Seeded {
  const seeded: Seeded = { automations: [], firings: [], kept: [] }
  for (const group of state.world.groups.slice(0, 4)) groupAutomations(state, group, workflows.filter((entry) => entry.groupId === group.id), seeded, (entry) => workflows.push(entry))
  return seeded
}

// A Studio save stores one workflow with its own tools and its automation under one name (commit_bundle.rs),
// so a seeded workflow with triggers holds a copy of an example's tools, not the shared example itself.
function ownCopy(state: SimState, example: WorkflowEntry, key: string, name: string, description: string): WorkflowEntry {
  const id = makeUlid(example.createdAtMs, state.seed, 'own-workflow', example.groupId, key)
  const versions = example.versions.map((version) => ({ ...version, digest: digestOf(state.seed, example.groupId, `own-${key}`, version.number) }))
  return { ...example, id, name, description, versions, automationId: null }
}

function groupAutomations(state: SimState, group: Group, workflows: WorkflowEntry[], seeded: Seeded, add: (entry: WorkflowEntry) => void) {
  const now = state.now()
  const quality = workflows.find((entry) => entry.name === 'Read quality')!
  const counts = workflows.find((entry) => entry.name === 'RNA-seq counts')!
  const hello = workflows.find((entry) => entry.name === 'Say hello')!
  const raw = state.world.buckets.find((bucket) => bucket.groupId === group.id && bucket.nodeSlug === 'n1')!
  const results = state.world.buckets.find((bucket) => bucket.groupId === group.id && bucket.nodeSlug === 'n3')!
  const data = (bucket: string, prefix: string) => `/${state.world.realmId}/g/${group.id}/data/${state.node(state.world.buckets.find((entry) => entry.name === bucket)!.nodeSlug).id}/${bucket}/${prefix}**`
  const run = (name: string, workflow: WorkflowEntry, version: number, prefix: string, values: object = {}) => ({ name, kind: 'run', workflow_id: workflow.id, version, values_json: JSON.stringify(values), output_bucket: results.name, output_prefix: prefix, secrets: {}, provenance_crate: false })
  // Every required input is set, as the Studio saves no step that leaves one open.
  // The files lie on another node than the runs, so each address names their node.
  const file = (key: string) => `aruna://${state.node(raw.nodeSlug).id}@${raw.name}/${key}`
  const pairOfReads = { reads: state.store.list(raw, 'raw/', '', '', 2).objects.map((entry) => file(entry.key)) }
  const countInputs = { input: file('metadata/samples.csv'), genome_index: file('archive/'), annotation: file('metadata/genes.gtf') }
  const scope = (workflow: WorkflowEntry, version: number, prefix: string, extra: Partial<Spec['scope']> = {}) => ({ read: [data(raw.name, 'raw/')], write: [data(results.name, prefix)], metadata: [], workflows: [{ workflow_id: workflow.id, version }], audiences: ['group_admins'], secrets: [], allow_downgrade: false, allow_outside_input: false, limits: {}, ...extra })
  const admin = group.admins[0]!
  const author = writersOf(group).at(-1) ?? admin
  const make = (key: string, name: string, description: string, lifecycle: AutomationEntry['lifecycle'], spec: Partial<Spec>, link: WorkflowEntry | null, agoMs: number): AutomationEntry => {
    const created = now - agoMs
    const approved = lifecycle === 'active' || lifecycle === 'paused'
    const entry: AutomationEntry = {
      id: makeUlid(created, state.seed, 'automation', group.id, key),
      groupId: group.id, name, description, hostNode: state.node('n3').id, lifecycle,
      pauseReason: lifecycle === 'paused' ? 'owner' : null,
      spec: normalSpec(spec), pending: null,
      account: approved ? makeUlid(created + HOUR_MS, state.seed, 'account', group.id, key) : null,
      approvedBy: approved ? admin : null, approvedAtMs: approved ? created + HOUR_MS : null,
      createdBy: author, createdAtMs: created, updatedAtMs: created + HOUR_MS, revision: approved ? 3 : 1, workflowId: link?.id ?? null,
    }
    if (link) link.automationId = entry.id
    seeded.automations.push(entry)
    return entry
  }

  const held = (key: string, example: WorkflowEntry, name: string, description: string) => {
    const entry = ownCopy(state, example, key, name, description)
    add(entry)
    return entry
  }

  const nightlyTools = held('nightly', quality, 'Nightly quality check', 'Checks the reads of the day and tells the admins.')
  const nightly = make('nightly', nightlyTools.name, nightlyTools.description!, 'active', {
    triggers: [{ kind: 'manual' }, { kind: 'schedule', every: 'day', at: '06:00', zone: ZONE }],
    conditions: { mode: 'all', items: [{ kind: 'weekdays', days: ['mon', 'tue', 'wed', 'thu', 'fri'], zone: ZONE }] },
    stages: [run('quality', nightlyTools, 3, 'nightly/', pairOfReads), { name: 'tell', kind: 'notify', audience: 'group_admins', message: 'The nightly quality check finished.' }],
    scope: scope(nightlyTools, 3, 'nightly/'),
  }, nightlyTools, 20 * 24 * HOUR_MS)
  seeded.firings.push(pastFiring(state, nightly, 'done', lastWeekday(now - 30 * HOUR_MS), 'succeeded'))
  seeded.firings.push(skippedFiring(state, nightly, lastSaturday(now)))

  const ingestTools = held('ingest', counts, 'Ingest new reads', 'Counts genes for every new read file.')
  const ingest = make('ingest', ingestTools.name, ingestTools.description!, 'paused', {
    triggers: [{ kind: 'data_uploaded', bucket: raw.name, prefix: 'raw/', pattern: '*.fastq' }],
    conditions: { mode: 'all', items: [{ kind: 'file', min_bytes: 1024 }] },
    stages: [run('count', ingestTools, 2, 'ingest/', countInputs)],
    scope: { ...scope(ingestTools, 2, 'ingest/'), audiences: [] },
  }, ingestTools, 9 * 24 * HOUR_MS)
  for (const [turn, key] of ['raw/S05_R1.fastq', 'raw/S06_R1.fastq'].entries()) {
    const keptAtMs = now - (turn + 2) * HOUR_MS
    const version = makeUlid(keptAtMs, state.seed, 'kept-version', group.id, key)
    seeded.kept.push({
      id: makeUlid(keptAtMs, state.seed, 'kept', group.id, key), automationId: ingest.id, kind: 'data_uploaded', resource: `${raw.name}/${key}`, revision: version,
      reason: 'paused', keptAtMs, actor: author, started: false,
      event: { kind: 'data_uploaded', bucket: raw.name, key, version_id: version, path: `/${state.world.realmId}/g/${group.id}/data/${state.node(raw.nodeSlug).id}/${raw.name}/${key}`, size_bytes: 180_000 + turn * 4096 },
    })
  }

  const review = make('review', 'Count genes in office hours', 'Counts genes, only between 08:00 and 18:00.', 'waiting_for_approval', {
    triggers: [{ kind: 'manual' }],
    conditions: { mode: 'all', items: [{ kind: 'time_of_day', from: '08:00', to: '18:00', zone: ZONE }] },
    stages: [run('count', counts, 1, 'office/', countInputs), { name: 'check', kind: 'approval', message: 'Look at the counts before they are shared.' }],
    scope: scope(counts, 1, 'office/'),
  }, null, 2 * 24 * HOUR_MS)
  review.pending = { spec: review.spec, requestedBy: author, requestedAtMs: now - 26 * HOUR_MS }

  // An approved workflow whose wider change waits: the approved spec keeps running meanwhile (change.rs).
  const archiveSpec = { triggers: [{ kind: 'manual' }], stages: [run('archive', quality, 3, 'archive/', pairOfReads)], scope: scope(quality, 3, 'archive/') }
  const archive = make('archive', 'Archive quality reports', 'Keeps the quality reports in the archive folder.', 'active', archiveSpec, null, 12 * 24 * HOUR_MS)
  archive.pending = { spec: normalSpec({ ...archiveSpec, stages: [...archiveSpec.stages, { name: 'tell', kind: 'notify', audience: 'group_admins', message: 'The reports are archived.' }] }), requestedBy: author, requestedAtMs: now - 5 * HOUR_MS }

  const shareTools = held('draft', hello, 'Share results', 'A draft that copies results once an admin agrees.')
  make('draft', shareTools.name, shareTools.description!, 'draft', {
    triggers: [{ kind: 'manual' }],
    stages: [run('hello', shareTools, 1, 'share/', { message: 'Hello' }), { name: 'agree', kind: 'approval', message: 'Share these results?' }, { name: 'copy', kind: 'copy', needs: ['agree', 'hello'], from_stage: 'hello', dest_bucket: results.name, dest_template: 'shared/{date}/{filename}' }],
    scope: scope(shareTools, 1, 'share/', { write: [data(results.name, 'share/'), data(results.name, 'shared/')] }),
  }, shareTools, 5 * HOUR_MS)

  make('hello', 'Say hello on demand', 'Starts at most twice an hour, one run at a time.', 'active', {
    triggers: [{ kind: 'manual' }],
    stages: [run('hello', hello, 1, 'hello/', { message: 'Hello' })],
    scope: { ...scope(hello, 1, 'hello/'), audiences: [], limits: { per_hour: 2, max_active_firings: 1 } },
  }, null, 3 * 24 * HOUR_MS)
}

function pastFiring(state: SimState, automation: AutomationEntry, key: string, created: number, end: 'succeeded'): FiringEntry {
  return {
    id: makeUlid(created, state.seed, 'firing', automation.id, key), automationId: automation.id, groupId: automation.groupId, revision: automation.revision, attempt: 1, state: end,
    triggerKind: 'schedule', triggerEvent: { kind: 'schedule', at: new Date(created).toISOString() }, spec: automation.spec,
    stages: automation.spec.stages.map((stage, index) => ({ name: stage.name, state: end, attempt: 1, startedAtMs: created + index * 600_000, finishedAtMs: created + (index + 1) * 600_000, error: null, receipt: { workflow_run_id: null, outputs_count: stage.kind === 'run' ? 2 : 0, copied: [], dataset_id: null, notified: stage.kind === 'notify' ? 1 : null, approved_by: null, rejected_by: null, expires_at: null, preview: null } })),
    resolutions: [], createdAtMs: created, updatedAtMs: created + 1_200_000, finishedAtMs: created + 1_200_000, error: null, reason: null,
    checked: [{ kind: 'weekdays', text: 'Monday to Friday (Europe/Berlin)', held: true, why: `It was ${dayOf(created)} in ${ZONE}.` }],
  }
}

const dayOf = (atMs: number) => new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, weekday: 'long' }).format(new Date(atMs))

function lastWeekday(at: number): number {
  while (dayOf(at) === 'Saturday' || dayOf(at) === 'Sunday') at -= 24 * HOUR_MS
  return at
}

/** The same time of day on the last Saturday before `now`, when a weekday condition skips a start. */
function lastSaturday(now: number): number {
  let at = now - 24 * HOUR_MS
  while (dayOf(at) !== 'Saturday') at -= 24 * HOUR_MS
  return at
}

function skippedFiring(state: SimState, automation: AutomationEntry, atMs: number): FiringEntry {
  const why = `It was Saturday in ${ZONE}, and it runs only Monday to Friday.`
  return {
    id: makeUlid(atMs, state.seed, 'firing', automation.id, 'skipped'), automationId: automation.id, groupId: automation.groupId, revision: automation.revision, attempt: 1, state: 'skipped',
    triggerKind: 'schedule', triggerEvent: { kind: 'schedule', at: new Date(atMs).toISOString() }, spec: automation.spec, stages: [], resolutions: [],
    createdAtMs: atMs, updatedAtMs: atMs, finishedAtMs: atMs, error: null, reason: why,
    checked: [{ kind: 'weekdays', text: 'Monday to Friday (Europe/Berlin)', held: false, why }],
  }
}
