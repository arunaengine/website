// The plugins of the simulated realm: published versions with the manifest the node reads from each
// artifact, installs in groups, their runs, work and event delivery, and the group secrets slots bind.
import type { InstallSummary, InstallView, RunView, WorkView } from '../../src/lib/api/plugins'
import { datasetStore } from '../datasets/store'
import { makeUlid } from '../random'
import type { SimState } from '../state'

export interface Setting {
  kind: 'string' | 'integer' | 'boolean' | 'url'
  default?: unknown
}

/** What the node reads from an artifact's embedded manifest; the registry sends none of it. */
export interface Manifest {
  name: string
  version: string
  title?: string
  triggers: string[]
  writes: boolean
  jobs?: boolean
  connections: Array<{ name: string; url: string; methods: string[]; stored?: boolean }>
  settings: Record<string, Setting>
  manual?: Record<string, Setting>
  secrets: Array<{ slot: string; kind: string; readable?: boolean }>
  tasks?: Array<{ name: string; image: string; cpu: number; memory_bytes: number; time_secs: number; open_network: boolean }>
}

export interface Published {
  manifest: Manifest
  digest: string
  size: number
  publishedBy: string
  publishedAtMs: number
}

export interface Install {
  id: string
  plugin: string
  digest: string
  groupId: string
  receiver: string
  state: 'preparing' | 'active' | 'paused' | 'blocked' | 'removing'
  paused: boolean
  settings: Record<string, unknown>
  grants: Record<string, string[]>
  secrets: Record<string, string>
  grantedBy: string
  revision: number
  activeSinceMs: number | null
  failed: string | null
  /** The group admin who asked for an update that waits for the approval of its rights, and when. */
  requestedBy?: string | null
  requestedAtMs?: number | null
}

export interface PluginWorld {
  published: Published[]
  installs: Install[]
  runs: Array<RunView & { finishAtMs?: number; outcome?: 'succeeded' | 'failed'; logState?: string }>
  work: WorkView[]
  delivery: Record<string, { waiting: number; oldestMs: number | null; gaps: Array<{ kind: string; reason: string; count: number; unknown: boolean; earliest_ms: number; latest_ms: number }> }>
  /** Group secrets by group id: name and kind only, as the node lists them. */
  secrets: Record<string, Array<{ name: string; kind: string }>>
  /** Example switch of /__sim: the next install stops at a step. */
  stopNext: boolean
}

const DAY_MS = 86_400_000
const CATALOG = { name: 'catalog', url: 'https://catalog.example.org/api/records/', methods: ['POST'] }
const FASTQC = { name: 'fastqc', image: 'harbor.computational.bio.uni-giessen.de/aruna/fastqc:0.12.1', cpu: 2, memory_bytes: 4 * 1024 ** 3, time_secs: 3600, open_network: false }

export const MANIFESTS: Manifest[] = [
  { name: 'dataset-announcer', version: '0.1.0', title: 'Announce new datasets', triggers: ['dataset_created', 'manual'], writes: false, connections: [CATALOG], settings: { catalog_url: { kind: 'url', default: 'https://catalog.example.org' } }, manual: { dataset: { kind: 'string' } }, secrets: [{ slot: 'catalog_key', kind: 'bearer' }] },
  { name: 'dataset-announcer', version: '0.2.0', title: 'Announce new datasets', triggers: ['dataset_created', 'dataset_updated', 'manual'], writes: true, connections: [{ ...CATALOG, methods: ['POST', 'PUT'] }], settings: { catalog_url: { kind: 'url', default: 'https://catalog.example.org' } }, manual: { dataset: { kind: 'string' } }, secrets: [{ slot: 'catalog_key', kind: 'bearer' }] },
  { name: 'orcid-sync', version: '1.0.0', title: 'Sync ORCID works', triggers: ['timer'], writes: true, connections: [{ name: 'orcid', url: 'https://pub.orcid.org/v3.0/', methods: ['GET'] }], settings: { every_hours: { kind: 'integer', default: 24 } }, secrets: [] },
  { name: 'orcid-sync', version: '1.1.0', title: 'Sync ORCID works', triggers: ['timer', 'manual'], writes: true, connections: [{ name: 'orcid', url: 'https://pub.orcid.org/v3.0/', methods: ['GET'] }], settings: { every_hours: { kind: 'integer', default: 24 } }, manual: {}, secrets: [] },
  { name: 'fastq-qc', version: '0.3.0', title: 'Check FASTQ quality', triggers: ['data_uploaded'], writes: false, connections: [], settings: { min_quality: { kind: 'integer', default: 28 } }, secrets: [], tasks: [FASTQC] },
  { name: 'fastq-qc', version: '0.4.0', title: 'Check FASTQ quality', triggers: ['data_uploaded', 'job_finished'], writes: true, connections: [], settings: { min_quality: { kind: 'integer', default: 28 } }, secrets: [], tasks: [FASTQC] },
  { name: 'zenodo-mirror', version: '2.0.0', title: 'Mirror to Zenodo', triggers: ['webhook'], writes: false, connections: [{ name: 'zenodo', url: 'https://zenodo.org/api/', methods: ['GET', 'POST', 'PUT'], stored: true }], settings: { community: { kind: 'string', default: '' } }, secrets: [{ slot: 'zenodo_token', kind: 'bearer' }] },
  { name: 'chat-notify', version: '1.2.0', title: 'Notify a chat channel', triggers: ['dataset_updated', 'sync_failed'], writes: false, connections: [{ name: 'chat', url: 'https://chat.example.org/hooks/', methods: ['POST'] }], settings: { channel: { kind: 'string' } }, secrets: [{ slot: 'chat_hook', kind: 'header', readable: true }] },
  { name: 'cluster-runner', version: '0.1.0', title: 'Run jobs on the cluster', triggers: ['manual'], writes: false, jobs: true, connections: [], settings: {}, manual: { workflow: { kind: 'string' } }, secrets: [] },
]

/** A digest made from the seed, as `sha256:<hex>` of bytes the example never had. */
function seededDigest(seed: number, key: string): string {
  let hex = ''
  let hash = 2166136261 ^ seed
  for (let round = 0; hex.length < 64; round++) {
    for (const char of `${key}#${round}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0
    hex += hash.toString(16).padStart(8, '0')
  }
  return `sha256:${hex.slice(0, 64)}`
}

export function pluginWorld(state: SimState): PluginWorld {
  return state.area('plugins', () => seedPlugins(state))
}

function seedPlugins(state: SimState): PluginWorld {
  const { world } = state
  const person = (name: string) => world.people.find((entry) => entry.name === name)!.id
  const plant = world.groups.find((group) => group.name === 'Plant genomics')!
  const receiver = (world.nodes.find((node) => node.compute) ?? world.nodes[0]!).id
  const publishers = [person('Maria Keller'), person('Jonas Weber')]
  const published = MANIFESTS.map((manifest, index) => ({
    manifest,
    digest: seededDigest(state.seed, `${manifest.name}@${manifest.version}`),
    size: 81920 + index * 12288,
    publishedBy: publishers[index % 2]!,
    publishedAtMs: world.epochMs - (40 - index * 4) * DAY_MS,
  }))
  const digestOf = (name: string, version: string) => published.find((entry) => entry.manifest.name === name && entry.manifest.version === version)!.digest
  const id = (at: number, kind: string) => makeUlid(at, state.seed, 'plugin', kind)
  const jonas = person('Jonas Weber')
  const base = { groupId: plant.id, receiver, grantedBy: jonas, failed: null, paused: false, grants: {}, secrets: {} }
  const announcer: Install = { ...base, id: id(world.epochMs - 38 * DAY_MS, 'announcer'), plugin: 'dataset-announcer', digest: digestOf('dataset-announcer', '0.1.0'), state: 'active', settings: { catalog_url: 'https://catalog.example.org' }, secrets: { catalog_key: 'group:catalog-key' }, revision: 3, activeSinceMs: world.epochMs - 38 * DAY_MS }
  const orcid: Install = { ...base, id: id(world.epochMs - 30 * DAY_MS, 'orcid'), plugin: 'orcid-sync', digest: digestOf('orcid-sync', '1.0.0'), state: 'paused', paused: true, settings: { every_hours: 24 }, revision: 5, activeSinceMs: world.epochMs - 30 * DAY_MS }
  // Updated from 0.3.0 to 0.4.0, which writes: blocked until a group admin grants `write`.
  const qc: Install = { ...base, id: id(world.epochMs - 20 * DAY_MS, 'fastq'), plugin: 'fastq-qc', digest: digestOf('fastq-qc', '0.4.0'), state: 'blocked', settings: { min_quality: 28 }, revision: 7, activeSinceMs: world.epochMs - 20 * DAY_MS }
  const states = ['succeeded', 'succeeded', 'succeeded', 'succeeded', 'failed', 'succeeded', 'succeeded', 'succeeded', 'needs-attention', 'succeeded', 'succeeded', 'cancelled', 'succeeded', 'running', 'queued'] as const
  const lena = person('Lena Fischer')
  // The run that needs attention names a dataset the catalog holds; the others name removed ones.
  const kept = [...datasetStore(state).documents.values()].find((document) => document.groupId === plant.id)
  const runs: PluginWorld['runs'] = states.map((runState, index) => {
    const created = world.epochMs - (states.length - index) * 7 * 3_600_000
    const manual = index === 9
    const done = runState !== 'running' && runState !== 'queued'
    const dataset = runState === 'needs-attention' && kept ? kept.id : makeUlid(created, state.seed, 'ds', index)
    return {
      id: makeUlid(created, state.seed, 'plugin-run', index), install: announcer.id, state: runState, handler: manual ? 'manual' : 'on_dataset', trigger: manual ? 'manual' : 'event',
      started_by: manual ? lena : null, input: manual ? '{"dataset":"01JD3XQ7M2V8K4R6T9B1N5H0PC"}' : null, occurrence_ms: null,
      event: manual ? null : { kind: 'dataset_created', path: `/${world.realmId}/g/${plant.id}/meta/datasets/${dataset}`, resource: dataset, revision: makeUlid(created, state.seed, 'ev', index), source: `dataset_created/${makeUlid(created, state.seed, 'src', index)}`, actor: [lena, jonas][index % 2]! },
      delivery_id: null, revision: index < 6 ? 2 : 3, attempts: runState === 'failed' ? 3 : runState === 'queued' ? 0 : 1, due_ms: created, created_ms: created, finished_ms: done ? created + 240_000 : null,
      message: runState === 'failed' ? 'the catalog answered 502 three times' : runState === 'needs-attention' ? 'the catalog call timed out after the request was sent; it may have arrived' : runState === 'cancelled' ? 'canceled when the install was paused' : null,
      output: runState === 'succeeded' ? '{"announced":true}' : null, log: [],
    }
  })
  const work: WorkView[] = [
    { id: id(runs[3]!.created_ms, 'work-1'), kind: 'copy', source: `/${world.realmId}/g/${plant.id}/data/raw/reads_R1.fastq.gz`, target: `/${world.realmId}/g/${plant.id}/data/announced/reads_R1.fastq.gz`, state: 'succeeded', job: id(runs[3]!.created_ms, 'job-1'), run: runs[3]!.id, cancelled: false, created_ms: runs[3]!.created_ms, settled_ms: runs[3]!.created_ms + 180_000, waits_for: null },
    { id: id(runs[4]!.created_ms, 'work-2'), kind: 'download', source: null, target: `/${world.realmId}/g/${plant.id}/data/catalog/export.json`, state: 'succeeded', job: id(runs[4]!.created_ms, 'job-2'), run: runs[4]!.id, cancelled: false, created_ms: runs[4]!.created_ms, settled_ms: runs[4]!.created_ms + 120_000, waits_for: runs[4]!.id },
  ]
  const delivery = { [announcer.id]: { waiting: 1, oldestMs: world.epochMs - 4200, gaps: [{ kind: 'dataset_updated', reason: 'full', count: 3, unknown: false, earliest_ms: world.epochMs - 3 * DAY_MS, latest_ms: world.epochMs - 3 * DAY_MS + 60_000 }] } }
  return { published, installs: [announcer, orcid, qc], runs, work, delivery, secrets: { [plant.id]: [{ name: 'catalog-key', kind: 'bearer' }, { name: 'chat-hook', kind: 'header' }] }, stopNext: false }
}

export function manifestOf(world: PluginWorld, digest: string): Manifest | null {
  return world.published.find((entry) => entry.digest === digest)?.manifest ?? null
}

/** The summary the node computes from the manifest and the install's grants and bindings. */
export function summaryOf(state: SimState, manifest: Manifest, digest: string, scope: { groupId: string; id: string }, grants: Record<string, string[]>, secrets: Record<string, string>): InstallSummary {
  const group = `/${state.world.realmId}/g/${scope.groupId}`
  const whole = [`${group}/**`]
  const permissions = [{ permission: 'read', required: true, granted: grants.read ?? whole }]
  if (manifest.writes) permissions.push({ permission: 'write', required: true, granted: grants.write ?? [] })
  return {
    id: scope.id, plugin: manifest.name, title: manifest.title ?? null, version: manifest.version, digest, group: scope.groupId, permissions,
    connections: manifest.connections.map((line) => ({ name: line.name, url: line.url, methods: line.methods, required: true, granted: true, stored: Boolean(line.stored) })),
    triggers: [...manifest.triggers].sort(),
    secrets: manifest.secrets.map((slot) => ({ slot: slot.slot, kind: slot.kind, secret: secrets[slot.slot] ?? `group:${slot.slot.replace(/_/g, '-')}`, value: Boolean(slot.readable) })),
    warnings: manifest.secrets.map((slot) => secrets[slot.slot] ?? '').filter((binding) => /^(realm|node):/.test(binding)).map((binding) => `a realm admin adds the use rule of \`${binding}\``),
    tasks: manifest.tasks ?? [],
  }
}

export function installView(state: SimState, world: PluginWorld, install: Install): InstallView {
  const manifest = manifestOf(world, install.digest)!
  const summary = summaryOf(state, manifest, install.digest, { groupId: install.groupId, id: install.id }, install.grants, install.secrets)
  return {
    id: install.id, plugin: install.plugin, version: manifest.version, digest: install.digest, group: install.groupId, account: `${install.id}@${state.world.realmId}`,
    receiver: install.receiver, status: install.state, blocked_reason: null, paused: install.paused, settings: install.settings, granted_by: install.grantedBy,
    requested_by: install.requestedBy ?? null, requested_at: install.requestedAtMs == null ? null : rfc3339(install.requestedAtMs),
    revision: install.revision, active_since_ms: install.activeSinceMs, failed: install.failed,
    webhook: manifest.triggers.includes('webhook') ? `/api/v1/plugin-hooks/${install.id}` : null, summary,
  }
}

/** chrono's `to_rfc3339`: an offset instead of Z, and milliseconds only when there are any. */
function rfc3339(ms: number): string {
  return new Date(ms).toISOString().replace('.000Z', 'Z').replace(/Z$/, '+00:00')
}
