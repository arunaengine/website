// The example applets: Plant genomics in every state a screen shows, hosted on Giessen main, and one
// Soil microbiome applet on Marburg storage, a node where workflows are off.
import type { AppletGrants } from '../../src/lib/api/applets'
import { makeUlid } from '../random'
import type { SimState } from '../state'
import { workflowArea } from '../workflows/store'
import { genomeAnnotation, soilAtlas } from './webapps'
import { digestOf, fullGrants, type AppletArea, type AppletEntry, type DraftEntry, type SourceEntry, type VersionEntry } from './store'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

const text = (value: string) => btoa(String.fromCharCode(...new TextEncoder().encode(value)))

export function seedApplets(state: SimState): AppletArea {
  const area: AppletArea = { applets: [], sources: new Map() }
  const plant = state.world.groups.find((group) => group.name === 'Plant genomics')
  const soil = state.world.groups.find((group) => group.name === 'Soil microbiome')
  if (!plant || !soil) return area
  const now = state.now()
  const person = (name: string) => state.world.people.find((entry) => entry.name === name)!.id
  const [jonas, lena, maria, tom] = ['Jonas Weber', 'Lena Fischer', 'Maria Keller', 'Tom Becker'].map(person) as [string, string, string, string]
  const main = state.node('n1').id
  const marburg = state.node('n2').id
  const raw = state.world.buckets.find((bucket) => bucket.groupId === plant.id && bucket.nodeSlug === 'n1')!
  const flows = workflowArea(state)
  const quality = flows.workflows.find((entry) => entry.groupId === plant.id && entry.name === 'Read quality')!
  const ingest = flows.automations.find((entry) => entry.groupId === plant.id && entry.name === 'Ingest new reads')!
  const dataPath = (bucket: string, rest: string) => `/${state.world.realmId}/g/${plant.id}/data/${main}/${bucket}/${rest}`

  const version = (key: string, number: number, state_: VersionEntry['state'], by: string, agoMs: number, approver: string | null, files: Record<string, string>): VersionEntry => ({
    version: number, commit: digestOf(key, 'commit', number), state: state_, createdBy: by, createdAtMs: now - agoMs, approvedBy: approver,
    files: Object.fromEntries(Object.entries(files).map(([path, seed]) => [path, digestOf(key, path, seed)])),
    packages: [{ name: 'vue', version: '3.5.42' }],
  })
  const make = (key: string, change: Partial<AppletEntry> & Pick<AppletEntry, 'name' | 'slug' | 'lifecycle' | 'access'>, groupId = plant.id, hostNode = main, agoMs = 30 * DAY_MS): AppletEntry => {
    const domain = hostNode === main ? 'apps.example.org' : 'apps.marburg.example.org'
    const entry: AppletEntry = {
      id: makeUlid(now - agoMs, state.seed, 'applet', key), groupId, host: `${change.slug}.${domain}`, repository: null, hostNode,
      live: null, versions: [], drafts: [], grants: fullGrants(undefined), embedding: { enabled: false, origins: [] }, guests: null, domains: [],
      pending: null, account: null, createdBy: lena, createdAtMs: now - agoMs, revision: 1, automations: [], ...change,
    }
    area.applets.push(entry)
    return entry
  }
  const site = { 'index.html': 'v1', 'app.js': 'v1', 'style.css': 'v1' }
  const form: AppletGrants = fullGrants({
    submissions: { bucket: raw.name, prefix: 'submissions/' },
    start: { kind: 'workflow', workflow_id: quality.id, version: 3 },
    limits: { visitor_hourly: 5, visitor_daily: 20, upload_bytes: 10 * 1024 ** 3 },
  })

  // Live and public, linked to a workflow on a node where workflows are on; version 4 asks for more.
  const submit = make('submit-reads', {
    name: 'Submit reads', slug: 'submit-reads', lifecycle: 'live', access: 'public', live: 3, grants: form,
    repository: makeUlid(now - 40 * DAY_MS, state.seed, 'repository', 'submit-reads'),
    versions: [
      version('submit-reads', 1, 'approved', lena, 28 * DAY_MS, jonas, site),
      version('submit-reads', 2, 'approved', lena, 20 * DAY_MS, jonas, { ...site, 'index.html': 'v2' }),
      version('submit-reads', 3, 'approved', lena, 9 * DAY_MS, jonas, { ...site, 'index.html': 'v3', 'app.js': 'v3' }),
      version('submit-reads', 4, 'private', lena, 2 * DAY_MS, null, { ...site, 'index.html': 'v4', 'app.js': 'v3', 'plot.js': 'v4' }),
    ],
    pending: { version: 4, access: 'public', grants: { ...form, read: [dataPath(raw.name, 'reference/**')] }, origins: [], requestedBy: lena, requestedAtMs: now - 26 * HOUR_MS },
    domains: [{ host: 'reads.plant-lab.example.org', nonce: digestOf('submit-reads', 'nonce').slice(0, 32), state: 'pending', failures: 0, checkedAtMs: now - 3 * HOUR_MS, publishedAtMs: null }],
    account: makeUlid(now - 28 * DAY_MS, state.seed, 'applet-account', 'submit-reads'), automations: [ingest.id], revision: 14,
  })
  area.sources.set(submit.repository!, source('submit-reads', { 'index.html': '<!doctype html>\n<main id="app"></main>\n', 'src/App.vue': '<template><form></form></template>\n' }))

  const leaf = make('leaf-images', {
    name: 'Leaf image upload', slug: 'leaf-images', lifecycle: 'paused', access: 'public', live: 1, createdBy: jonas,
    versions: [version('leaf-images', 1, 'approved', jonas, 18 * DAY_MS, jonas, site)],
    grants: fullGrants({ submissions: { bucket: raw.name, prefix: 'leaves/' } }), revision: 5,
  })
  // A workflow with an Applet trigger for it, not linked yet, so a link can be made and removed.
  flows.automations.push({
    ...ingest, id: makeUlid(now - 5 * DAY_MS, state.seed, 'automation', plant.id, 'leaf-images'), name: 'Sort leaf images',
    description: 'Sorts each sent leaf image into its folder.', lifecycle: 'active', pauseReason: null, workflowId: null,
    spec: { ...ingest.spec, triggers: [{ kind: 'applet_submission', applet_id: leaf.id }], conditions: { mode: 'all', items: [] }, scope: { ...ingest.spec.scope, allow_outside_input: true } },
    createdAtMs: now - 5 * DAY_MS, updatedAtMs: now - 5 * DAY_MS,
  })

  // Built from source: waits for its first approval without grants, with a ready, a failed and a running build.
  const table = make('assembly-table', {
    name: 'Isolate assembly table', slug: 'assembly-table', lifecycle: 'waiting_for_approval', access: 'private',
    repository: makeUlid(now - 12 * DAY_MS, state.seed, 'repository', 'assembly-table'),
    versions: [
      version('assembly-table', 1, 'private', lena, 6 * DAY_MS, null, site),
      version('assembly-table', 2, 'private', lena, 1 * DAY_MS, null, { ...site, 'index.html': 'v2' }),
    ],
    pending: { version: 2, access: 'group_members', grants: fullGrants(undefined), origins: [], requestedBy: lena, requestedAtMs: now - 20 * HOUR_MS },
    revision: 9,
  }, plant.id, main, 12 * DAY_MS)
  const tableSource = source('assembly-table', { 'applet.json': '{\n  "kind": "table"\n}\n', 'index.html': '<!doctype html>\n<main id="app"></main>\n', 'package-lock.json': '{}\n' })
  area.sources.set(table.repository!, tableSource)
  table.drafts = [
    draft(state, 'assembly-table', 'ready', tableSource.head, lena, now - 5 * HOUR_MS, { ...site, 'index.html': 'draft' }),
    draft(state, 'assembly-table', 'failed', tableSource.head, lena, now - 3 * HOUR_MS, {}),
    draft(state, 'assembly-table', 'running', tableSource.head, lena, now - 10 * 60_000, { ...site, 'index.html': 'draft-3' }),
  ]

  // Opens without signing in; partners send files as guests. Served at a verified custom domain too.
  make('trial-yields', {
    name: 'Field trial yields for partners', slug: 'trial-yields', lifecycle: 'live', access: 'public', live: 1, createdBy: jonas,
    versions: [version('trial-yields', 1, 'approved', jonas, 7 * DAY_MS, jonas, site)],
    guests: { in_frames: false, cpu_cores: 2, ram_bytes: 4 * 1024 ** 3, walltime_ms: HOUR_MS, file_bytes: 100 * 1024 ** 2, hourly: 5, daily: 20, expiry_days: 30 },
    domains: [{ host: 'trials.plant-lab.example.org', nonce: digestOf('trial-yields', 'nonce').slice(0, 32), state: 'active', failures: 0, checkedAtMs: now - 2 * HOUR_MS, publishedAtMs: now - 3 * HOUR_MS }],
    revision: 6,
  })

  // Members of the group only, and framed by the group's wiki.
  make('read-qc-runs', {
    name: 'Read QC runs today', slug: 'read-qc-runs', lifecycle: 'live', access: 'group_members', live: 1,
    versions: [version('read-qc-runs', 1, 'approved', lena, 4 * DAY_MS, jonas, site)],
    embedding: { enabled: true, origins: ['https://wiki.plant-lab.example.org'] }, revision: 4,
  })

  make('primer-order', {
    name: 'Primer order form', slug: 'primer-order', lifecycle: 'private', access: 'private',
    versions: [version('primer-order', 1, 'private', lena, 2 * HOUR_MS, null, site)], revision: 2,
  }, plant.id, main, 1 * DAY_MS)

  // Version 3 was rejected: the node keeps no trace of a rejection, so it is a private version again.
  make('sheet-check', {
    name: 'Sample sheet check', slug: 'sheet-check', lifecycle: 'live', access: 'group_members', live: 2, createdBy: jonas,
    versions: [
      version('sheet-check', 1, 'taken_down', jonas, 25 * DAY_MS, jonas, site),
      version('sheet-check', 2, 'approved', jonas, 15 * DAY_MS, jonas, { ...site, 'index.html': 'v2' }),
      version('sheet-check', 3, 'private', jonas, 3 * DAY_MS, null, { ...site, 'index.html': 'v3' }),
    ],
    revision: 11,
  })

  make('field-survey', {
    name: 'Field survey 2025', slug: 'field-survey', lifecycle: 'taken_down', access: 'public', live: 1, createdBy: jonas,
    versions: [version('field-survey', 1, 'approved', jonas, 200 * DAY_MS, maria, site)], revision: 7,
  }, plant.id, main, 210 * DAY_MS)

  // Whole web apps: pages, a form and results, built from their own source by a framework.
  const annotation = make('genome-annotation', {
    name: 'Genome annotation', slug: 'annotation', lifecycle: 'live', access: 'group_members', live: 2, grants: form,
    repository: makeUlid(now - 45 * DAY_MS, state.seed, 'repository', 'genome-annotation'),
    versions: [
      version('genome-annotation', 1, 'approved', lena, 34 * DAY_MS, jonas, site),
      { ...version('genome-annotation', 2, 'approved', lena, 6 * DAY_MS, jonas, { ...site, 'app.js': 'v2' }), contents: genomeAnnotation() },
    ],
    revision: 8,
  }, plant.id, main, 45 * DAY_MS)
  area.sources.set(annotation.repository!, source('genome-annotation', webApp('Genome annotation', ['Annotate', 'Runs', 'Result'])))
  const atlas = make('soil-atlas', {
    name: 'Soil atlas', slug: 'soil-atlas', lifecycle: 'live', access: 'public', live: 1, createdBy: maria,
    repository: makeUlid(now - 21 * DAY_MS, state.seed, 'repository', 'soil-atlas'),
    versions: [{ ...version('soil-atlas', 1, 'approved', maria, 8 * DAY_MS, tom, site), contents: soilAtlas() }], revision: 4,
  }, soil.id, main, 21 * DAY_MS)
  area.sources.set(atlas.repository!, source('soil-atlas', webApp('Soil atlas', ['Map', 'Samples', 'Compare'])))

  // On Marburg storage, where workflows are off: the node refuses to link a workflow to its form.
  const soilBucket = state.world.buckets.find((bucket) => bucket.groupId === soil.id && bucket.nodeSlug === 'n2') ?? state.world.buckets.find((bucket) => bucket.groupId === soil.id)
  make('soil-intake', {
    name: 'Soil sample intake', slug: 'soil-intake', lifecycle: 'live', access: 'group_members', live: 1, createdBy: tom,
    versions: [version('soil-intake', 1, 'approved', tom, 10 * DAY_MS, maria, site)], revision: 3,
    grants: fullGrants(soilBucket ? { submissions: { bucket: soilBucket.name, prefix: 'intake/' } } : undefined),
  }, soil.id, marburg, 11 * DAY_MS)

  return area
}

/** The source of a web app made with a framework: one file per page, built with Build draft. */
function webApp(name: string, pages: string[]): Record<string, string> {
  const views = Object.fromEntries(pages.map((page) => [`src/pages/${page}.vue`, `<template>\n  <h1>${page}</h1>\n</template>\n`]))
  return {
    'index.html': `<!doctype html>\n<title>${name}</title>\n<div id="app"></div>\n<script type="module" src="/src/main.ts"></script>\n`,
    'package.json': `${JSON.stringify({ name: name.toLowerCase().replace(/ /g, '-'), private: true, scripts: { build: 'vite build' }, dependencies: { vue: '3.5.42' } }, null, 2)}\n`,
    'package-lock.json': '{}\n',
    'src/main.ts': "import { createApp } from 'vue'\nimport App from './App.vue'\n\ncreateApp(App).mount('#app')\n",
    'src/App.vue': `<template>\n  <nav>${pages.join(' ')}</nav>\n  <RouterView />\n</template>\n`,
    ...views,
  }
}

function source(key: string, files: Record<string, string>): SourceEntry {
  const head = digestOf(key, 'main')
  return { head, commits: new Map([[head, Object.fromEntries(Object.entries(files).map(([path, value]) => [path, text(value)]))]]) }
}

function draft(state: SimState, key: string, kind: 'ready' | 'failed' | 'running', commit: string, by: string, atMs: number, seeds: Record<string, string>): DraftEntry {
  const output = Object.fromEntries(Object.entries(seeds).map(([path, seed]) => [path, digestOf(key, path, seed)]))
  return {
    buildId: makeUlid(atMs, state.seed, 'build', key, kind), jobId: makeUlid(atMs, state.seed, 'build-job', key, kind), commit, startedBy: by,
    startedAtMs: atMs, expiresAtMs: atMs + 24 * HOUR_MS, endsAtMs: kind === 'running' ? state.now() + 10 * 60_000 : atMs + 5 * 60_000,
    outcome: kind === 'failed' ? 'failed' : 'succeeded', output,
    files: kind === 'ready' ? output : null,
    failed: kind === 'failed' ? 'the build ended failed' : null,
  }
}
