// Calls every function of src/lib/api/applets.ts against the simulated node's `handle`, so a drift
// between the module's shapes and the simulated node fails here. Key lists are tied to the module's
// types, so a type change without a matching answer fails too.
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/lib/api/applets'
import type { Simulation } from '../node'
import { ORIGIN, clockedSimulation, groupId, tokenOf } from '../workflows/testing'

const APPLET = {
  applet_id: 1, group_id: 1, name: 1, slug: 1, host: 1, repository: 1, host_node: 1, lifecycle: 1, access: 1, serving: 1, live_version: 1, versions: 1,
  grants: 1, embedding: 1, guests: 1, domains: 1, pending: 1, account: 1, created_by: 1, created_at: 1, revision: 1, automation_ids: 1,
} satisfies Record<Exclude<keyof api.Applet, 'guest_deletion_at' | 'account_off'>, 1>
const GRANTS = { read: 1, references: 1, start: 1, submissions: 1, limits: 1 } satisfies Record<keyof api.AppletGrants, 1>
const LIMITS = {
  cpu_cores: 1, ram_bytes: 1, walltime_ms: 1, upload_bytes: 1, visitor_hourly: 1, visitor_daily: 1, applet_daily: 1, active_runs: 1,
} satisfies Record<keyof api.AppletLimits, 1>
const VERSION = { version: 1, commit: 1, state: 1, created_by: 1, created_at: 1, approved_by: 1 } satisfies Record<keyof api.AppletVersion, 1>
const DOMAIN = { host: 1, state: 1, txt_value: 1, checked_at: 1 } satisfies Record<keyof api.CustomDomain, 1>
const PENDING = { version: 1, access: 1, grants: 1, origins: 1, requested_by: 1, requested_at: 1 } satisfies Record<keyof api.PendingApproval, 1>
const GUESTS = { in_frames: 1, cpu_cores: 1, ram_bytes: 1, walltime_ms: 1, file_bytes: 1, hourly: 1, daily: 1, expiry_days: 1 } satisfies Record<keyof api.GuestPolicy, 1>
const DIFF = {
  version: 1, base: 1, live: 1, pending: 1, commit_before: 1, commit_after: 1, access_before: 1, access_after: 1, files: 1, packages: 1,
  grants_before: 1, grants_after: 1, origins_added: 1, domains: 1, shared_domains: 1, unsandboxed: 1,
} satisfies Record<keyof api.VersionDiff, 1>
const PACKAGE = { name: 1, version: 1, catalogue_version: 1, license: 1 } satisfies Record<keyof api.DiffPackage, 1>
const TREE = { commit: 1, files: 1 } satisfies Record<keyof api.SourceTree, 1>
const RELEASED = { version: 1, commit: 1, state: 1 } satisfies Record<keyof api.ReleasedVersion, 1>
const DRAFT = { build_id: 1, job_id: 1, state: 1, commit: 1, started_by: 1, started_at: 1, expires_at: 1, reason: 1 } satisfies Record<keyof api.AppletDraft, 1>
const DRAFTS = { max: 1, remaining: 1, ttl_hours: 1, drafts: 1 } satisfies Record<keyof api.AppletDrafts, 1>
const SETTINGS = { hosting: 1, building: 1, feature_on: 1 } satisfies Record<keyof api.AppletSettings, 1>
const HOSTING = { applet_domain: 1, custom_domains: 1, guests: 1, embedding: 1, max_origins: 1, portal_origin: 1 } satisfies Record<keyof NonNullable<api.AppletSettings['hosting']>, 1>
const BUILDING = { backend: 1, image: 1, mirror: 1, max_drafts: 1, draft_ttl_hours: 1, catalogue: 1 } satisfies Record<keyof NonNullable<api.AppletSettings['building']>, 1>
const CATALOGUE = { name: 1, version: 1, role: 1, license: 1, license_source: 1 } satisfies Record<keyof api.CataloguePackage, 1>
const SIGNIN = { name: 1, slug: 1, host: 1, host_node: 1, group_id: 1, group_name: 1, access: 1, published_by: 1, grants: 1, session_ttl_s: 1 } satisfies Record<keyof api.SigninInfo, 1>
const CODE = { code: 1, expires_in: 1 } satisfies Record<keyof api.SigninCode, 1>

const keys = (value: unknown) => Object.keys(value as object).sort()
const expectShape = (value: unknown, shape: object) => expect(keys(value)).toEqual(Object.keys(shape).sort())

function expectGrants(value: api.AppletGrants) {
  expectShape(value, GRANTS)
  expectShape(value.limits, LIMITS)
}

function expectApplet(value: api.Applet) {
  expectShape(value, APPLET)
  expectGrants(value.grants)
  value.versions.forEach((entry) => expectShape(entry, VERSION))
  value.domains.forEach((entry) => expectShape(entry, DOMAIN))
  if (value.pending) {
    expectShape(value.pending, PENDING)
    expectGrants(value.pending.grants)
  }
  if (value.guests) expectShape(value.guests, GUESTS)
}

/** Sends the module's fetch calls into the simulation; `n1` hosts the Plant genomics applets. */
function connect(sim: Simulation) {
  vi.stubGlobal('window', { location: { origin: ORIGIN } })
  vi.stubGlobal('fetch', (input: URL | string, init?: RequestInit) => sim.handle(new Request(String(input), init)))
  return (name: string, node = 'n1') => ({ baseUrl: node === 'n1' ? `${ORIGIN}/api/v1` : `${ORIGIN}/__sim/nodes/${node}/api/v1`, token: tokenOf(sim, name) })
}

async function refusal(work: Promise<unknown>) {
  return api.appletRefusal(await work.then(() => null, (error: unknown) => error))
}

async function seeded(sim: Simulation, client: { baseUrl: string; token: string }, group: string, name: string) {
  const page = await api.listApplets({ group_id: group }, client)
  return page.items.find((item) => item.name === name)!
}

afterEach(() => vi.unstubAllGlobals())

describe('the applets API against the simulated node', () => {
  it('reads the node settings, pages the list and makes an applet', async () => {
    const { sim } = clockedSimulation()
    const as = connect(sim)
    const plant = groupId(sim, 'Plant genomics')
    const lena = as('Lena Fischer')

    const settings = await api.getAppletSettings(plant, lena)
    expectShape(settings, SETTINGS)
    expectShape(settings.hosting, HOSTING)
    expectShape(settings.building, BUILDING)
    settings.building!.catalogue.forEach((entry) => expectShape(entry, CATALOGUE))
    expect(settings.feature_on).toBe(true)
    expect(await api.getAppletSettings(null, as('Lena Fischer', 'n3'))).toEqual({ hosting: null, building: null, feature_on: null })

    const first = await api.listApplets({ group_id: plant, limit: 3 }, lena)
    expect(first.items).toHaveLength(3)
    first.items.forEach(expectApplet)
    const rest = await api.listApplets({ group_id: plant, cursor: first.next_cursor! }, lena)
    expect(rest.next_cursor).toBeNull()
    expect([...first.items, ...rest.items].map((item) => item.name).sort()).toEqual([
      'Field survey 2025', 'Field trial yields for partners', 'Genome annotation', 'Isolate assembly table', 'Leaf image upload', 'Primer order form', 'Read QC runs today', 'Sample sheet check', 'Submit reads',
    ])

    const made = await api.createApplet({ group_id: plant, name: 'Plot viewer', slug: 'plot-viewer' }, lena)
    expectApplet(made)
    expect(made).toMatchObject({ lifecycle: 'private', access: 'private', serving: 'gone', host: 'plot-viewer.apps.example.org' })
    expect((await api.getApplet(made.applet_id, lena)).revision).toBe(made.revision)
    expect(await refusal(api.createApplet({ group_id: plant, name: 'Again', slug: 'plot-viewer' }, lena))).toMatchObject({ kind: 'taken' })
    expect(await refusal(api.createApplet({ group_id: plant, name: 'Nowhere', slug: 'nowhere' }, as('Lena Fischer', 'n3')))).toMatchObject({ kind: 'unavailable' })
    expect(await refusal(api.getApplet(made.applet_id, as('Tom Becker')))).toMatchObject({ kind: 'not_found' })
  })

  it('asks for approval, reviews and decides as the node rules', async () => {
    const { sim } = clockedSimulation()
    const as = connect(sim)
    const plant = groupId(sim, 'Plant genomics')
    const lena = as('Lena Fischer')
    const jonas = as('Jonas Weber')

    const submit = await seeded(sim, lena, plant, 'Submit reads')
    expect(submit).toMatchObject({ lifecycle: 'live', access: 'public', live_version: 3, pending: { version: 4 } })
    const diff = await api.getVersionDiff(submit.applet_id, 4, lena)
    expectShape(diff, DIFF)
    expectGrants(diff.grants_before)
    expectGrants(diff.grants_after)
    diff.packages.added.forEach((entry) => expectShape(entry, PACKAGE))
    expect(diff).toMatchObject({ base: 3, pending: true, unsandboxed: true, files: { added: ['plot.js'], changed: ['index.html'], removed: [] } })

    // The waiting version asks for grants: a member may reject it, only a group admin approves it.
    expect(await refusal(api.approveVersion(submit.applet_id, 4, null, lena))).toMatchObject({ kind: 'forbidden' })
    const approved = await api.approveVersion(submit.applet_id, 4, submit.revision, jonas)
    expectApplet(approved)
    expect(approved).toMatchObject({ live_version: 4, pending: null, lifecycle: 'live' })
    expect(await refusal(api.changeApplet(submit.applet_id, 'pause', submit.revision, lena))).toMatchObject({ kind: 'stale' })

    const table = await seeded(sim, lena, plant, 'Isolate assembly table')
    expect(table).toMatchObject({ lifecycle: 'waiting_for_approval', pending: { version: 2 } })
    const rejected = await api.changeApplet(table.applet_id, 'reject', table.revision, lena)
    expect(rejected).toMatchObject({ lifecycle: 'private', pending: null })
    const asked = await api.requestApproval(table.applet_id, { version: 1, access: 'group_members' }, rejected.revision, lena)
    expect(asked).toMatchObject({ lifecycle: 'waiting_for_approval', pending: { version: 1, access: 'group_members' } })
    const replaced = await api.requestApproval(table.applet_id, { version: 2, access: 'public', origins: ['https://lab.example.org'] }, null, lena)
    expect(replaced.pending).toMatchObject({ version: 2, origins: ['https://lab.example.org'] })
    expect(await refusal(api.requestApproval(table.applet_id, { version: 2, access: 'public', grants: { read: ['/elsewhere/**'] } }, null, lena))).toMatchObject({ kind: 'invalid' })
    const live = await api.approveVersion(table.applet_id, 2, null, lena)
    expect(live).toMatchObject({ lifecycle: 'live', access: 'public', live_version: 2, embedding: { origins: ['https://lab.example.org'] } })

    const embedded = await api.setEmbedding(table.applet_id, { enabled: true, origins: ['https://lab.example.org'] }, live.revision, lena)
    expect(embedded.embedding).toEqual({ enabled: true, origins: ['https://lab.example.org'] })
    expect(await refusal(api.setEmbedding(table.applet_id, { enabled: true, origins: ['https://new.example.org'] }, null, lena))).toMatchObject({ kind: 'invalid' })
    expect(await refusal(api.setGuests(table.applet_id, null, null, lena))).toMatchObject({ kind: 'forbidden' })
    const guests = { in_frames: false, cpu_cores: 1, ram_bytes: 1024 ** 3, walltime_ms: 600_000, file_bytes: 1024 ** 2, hourly: 2, daily: 5, expiry_days: 7 }
    expect((await api.setGuests(table.applet_id, guests, null, jonas)).guests).toEqual(guests)

    const paused = await api.changeApplet(table.applet_id, 'pause', null, lena)
    expect(paused).toMatchObject({ lifecycle: 'paused', serving: 'paused' })
    expect((await api.changeApplet(table.applet_id, 'resume', null, lena)).lifecycle).toBe('live')
    expect(await refusal(api.changeApplet(table.applet_id, 'resume', null, lena))).toMatchObject({ kind: 'conflict', detail: 'the applet is not paused by its owner' })

    const sheet = await seeded(sim, lena, plant, 'Sample sheet check')
    expect(await refusal(api.rollbackVersion(sheet.applet_id, 1, null, jonas))).toMatchObject({ kind: 'conflict' })
    const second = await api.takeDown(sheet.applet_id, 2, null, jonas)
    expect(second).toMatchObject({ live_version: null, lifecycle: 'paused' })
    const gone = await api.takeDown(sheet.applet_id, null, null, jonas)
    expect(gone).toMatchObject({ lifecycle: 'taken_down', serving: 'gone' })
    expect(await refusal(api.requestApproval(sheet.applet_id, { version: 3, access: 'public' }, null, jonas))).toMatchObject({ kind: 'taken_down' })

    const survey = await seeded(sim, lena, plant, 'Field survey 2025')
    expect(await refusal(api.rollbackVersion(survey.applet_id, 1, null, lena))).toMatchObject({ kind: 'taken_down' })
  })

  it('links workflows where the host node runs them, and refuses where it does not', async () => {
    const { sim } = clockedSimulation()
    const as = connect(sim)
    const plant = groupId(sim, 'Plant genomics')
    const soil = groupId(sim, 'Soil microbiome')
    const lena = as('Lena Fischer')
    const submit = await seeded(sim, lena, plant, 'Submit reads')
    expect(submit.automation_ids).toHaveLength(1)
    const unlinked = await api.linkAutomations(submit.applet_id, [], submit.revision, lena)
    expect(unlinked.automation_ids).toEqual([])
    expect((await api.linkAutomations(submit.applet_id, submit.automation_ids, null, lena)).automation_ids).toEqual(submit.automation_ids)

    const tom = as('Tom Becker', 'n2')
    const intake = await seeded(sim, tom, soil, 'Soil sample intake')
    expect(intake.host_node).toBe(sim.state.node('n2').id)
    expect(await refusal(api.linkAutomations(intake.applet_id, submit.automation_ids, null, tom))).toMatchObject({ kind: 'feature_off', feature: 'automations', scope: 'dependency' })
    // Sent to a node that does not host it, the change is refused and counted as sent to the wrong node.
    expect(await refusal(api.changeApplet(intake.applet_id, 'pause', null, as('Tom Becker')))).toMatchObject({ kind: 'elsewhere', node: intake.host_node })
    expect(sim.state.misdirected).toHaveLength(1)
  })

  it('changes the source, releases, builds and keeps drafts', async () => {
    const clocked = clockedSimulation()
    const as = connect(clocked.sim)
    const plant = groupId(clocked.sim, 'Plant genomics')
    const lena = as('Lena Fischer')
    const table = await seeded(clocked.sim, lena, plant, 'Isolate assembly table')

    const tree = await api.getSource(table.applet_id, { contents: true }, lena)
    expectShape(tree, TREE)
    expect(tree.files.map((file) => file.path)).toContain('index.html')
    expect(tree.files.every((file) => typeof file.content === 'string')).toBe(true)
    const head = await api.commitSource(table.applet_id, { base: tree.commit, message: 'Add a title', files: { 'index.html': btoa('<h1>Isolates</h1>') } }, lena)
    expect(head).not.toBe(tree.commit)
    expect(await refusal(api.commitSource(table.applet_id, { base: tree.commit, message: 'Late', files: { 'a.js': btoa('1') } }, lena))).toMatchObject({ kind: 'source_moved' })
    expect(await refusal(api.commitSource(table.applet_id, { base: head, message: 'Meta', files: { 'ro-crate-metadata.json': btoa('{}') } }, lena))).toMatchObject({ kind: 'invalid' })

    const version = await api.releaseVersion(table.applet_id, {}, lena)
    expectShape(version, RELEASED)
    expect(version).toMatchObject({ version: 3, commit: head, state: 'private' })

    const drafts = await api.listDrafts(table.applet_id, lena)
    expectShape(drafts, DRAFTS)
    drafts.drafts.forEach((entry) => expectShape(entry, DRAFT))
    expect(drafts.drafts.map((entry) => entry.state)).toEqual(['ready', 'failed', 'building'])
    expect(drafts.drafts[1]!.reason).toBe('the build ended failed')
    const running = drafts.drafts[2]!
    expect(await refusal(api.captureDraft(table.applet_id, running.build_id, lena))).toMatchObject({ kind: 'busy' })
    const started = await api.startBuild(table.applet_id, {}, lena)
    expectShape(started, DRAFT)
    expect(started.state).toBe('building')
    clocked.clock.ms += 15 * 60_000
    expect((await api.captureDraft(table.applet_id, started.build_id, lena)).state).toBe('ready')
    expect(await refusal(api.captureDraft(table.applet_id, started.build_id, lena))).toMatchObject({ kind: 'conflict' })
    const kept = await api.keepDraft(table.applet_id, started.build_id, lena)
    expect(kept).toMatchObject({ version: 4, state: 'private' })
    await api.deleteDraft(table.applet_id, drafts.drafts[1]!.build_id, lena)
    await api.deleteDraft(table.applet_id, drafts.drafts[1]!.build_id, lena)
    expect((await api.listDrafts(table.applet_id, lena)).remaining).toBe(4)

    const leaf = await seeded(clocked.sim, lena, plant, 'Leaf image upload')
    expect(await refusal(api.getSource(leaf.applet_id, {}, lena))).toMatchObject({ kind: 'conflict', detail: 'the applet has no repository' })
  })

  it('adds, checks and removes custom domains, and serves the visitor sign-in', async () => {
    const clocked = clockedSimulation()
    const as = connect(clocked.sim)
    const plant = groupId(clocked.sim, 'Plant genomics')
    const lena = as('Lena Fischer')
    const submit = await seeded(clocked.sim, lena, plant, 'Submit reads')

    const listed = await api.listDomains(submit.applet_id, lena)
    listed.forEach((entry) => expectShape(entry, DOMAIN))
    expect(listed).toMatchObject([{ host: 'reads.plant-lab.example.org', state: 'pending' }])
    expect((await api.verifyDomain(submit.applet_id, 'reads.plant-lab.example.org', lena)).state).toBe('pending')
    const added = await api.addDomain(submit.applet_id, 'submit.lab.example.net', lena)
    expect(added).toMatchObject({ state: 'pending', txt_value: expect.stringMatching(/^aruna-applet=/) })
    expect(await refusal(api.addDomain(submit.applet_id, 'submit.lab.example.net', lena))).toMatchObject({ kind: 'taken' })
    expect(await refusal(api.addDomain(submit.applet_id, 'x.apps.example.org', lena))).toMatchObject({ kind: 'invalid' })
    clocked.clock.ms += 2 * 60_000
    expect((await api.verifyDomain(submit.applet_id, 'submit.lab.example.net', lena)).state).toBe('active')
    await api.removeDomain(submit.applet_id, 'submit.lab.example.net', lena)
    await api.removeDomain(submit.applet_id, 'submit.lab.example.net', lena)

    const info = await api.getSigninInfo(submit.applet_id, submit.host, as('Tom Becker'))
    expectShape(info, SIGNIN)
    expectGrants(info.grants)
    expect(info).toMatchObject({ group_name: 'Plant genomics', access: 'public', published_by: 'Jonas Weber' })
    expectShape(await api.signinCode(submit.applet_id, submit.host, false, as('Tom Becker')), CODE)
    expect(await refusal(api.signinCode(submit.applet_id, submit.host, true, as('Tom Becker')))).toMatchObject({ kind: 'forbidden' })
    const leaf = await seeded(clocked.sim, lena, plant, 'Leaf image upload')
    expect(await refusal(api.getSigninInfo(leaf.applet_id, leaf.host, lena))).toMatchObject({ kind: 'paused' })
    const survey = await seeded(clocked.sim, lena, plant, 'Field survey 2025')
    expect(await refusal(api.getSigninInfo(survey.applet_id, survey.host, lena))).toMatchObject({ kind: 'gone' })
    const qc = await seeded(clocked.sim, lena, plant, 'Read QC runs today')
    expect(await refusal(api.getSigninInfo(qc.applet_id, qc.host, as('Tom Becker')))).toMatchObject({ kind: 'not_found' })
  })
})
