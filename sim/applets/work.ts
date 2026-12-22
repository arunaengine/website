// The work on an applet's files: the review diff, source and commits, releases, builds and drafts,
// custom domains and the visitor sign-in the portal calls (review.rs, source.rs, builds.rs,
// domains.rs, signin.rs), plus a stand-in page per version for the portal's preview.
import { isoTime, readJson, signedIn, type Context, type Handler } from '../context'
import { makeUlid } from '../random'
import { json, refuse } from '../router'
import { datasetStore } from '../datasets/store'
import type { SimState } from '../state'
import type { SimJob } from '../compute/model'
import { computeArea, seededJobs } from '../compute/store'
import { alive, changed, hosting, requireFeature } from './records'
import { CODE_MS, rememberCode } from './gateway'
import {
  accessible,
  appletArea,
  canWrite,
  CATALOGUE,
  DRAFT_TTL_HOURS,
  domainBody,
  digestOf,
  hostingOf,
  hostSlug,
  MAX_DRAFTS,
  onHost,
  servingOf,
  type AppletEntry,
  type DraftEntry,
  type SourceEntry,
  type VersionEntry,
} from './store'

const BUILD_MS = 20_000
/** The node's limit for one request body (listener.rs); a larger commit answers 413. */
const BODY_LIMIT = 1024 * 1024
const METADATA_FILES = /(^|\/)(ro-crate-metadata|aruna-metadata)\.json$/
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

export const workRoutes: Record<string, Handler> = {
  'GET /applets/{applet_id}/versions/{version}/diff': versionDiff,
  'GET /applets/{applet_id}/source': sourceFiles,
  'POST /applets/{applet_id}/source/commits': commitSource,
  'POST /applets/{applet_id}/versions': releaseVersion,
  'POST /applets/{applet_id}/builds': startBuild,
  'GET /applets/{applet_id}/drafts': listDrafts,
  'POST /applets/{applet_id}/drafts': captureDraft,
  'DELETE /applets/{applet_id}/drafts/{build_id}': deleteDraft,
  'POST /applets/{applet_id}/drafts/{build_id}/keep': keepDraft,
  'GET /applets/{applet_id}/domains': (context) => json(accessible(context).applet.domains.map(domainBody)),
  'POST /applets/{applet_id}/domains': addDomain,
  'DELETE /applets/{applet_id}/domains/{domain}': removeDomain,
  'POST /applets/{applet_id}/domains/{domain}/verify': verifyDomain,
  'GET /applets/{applet_id}/signin-info': signinInfo,
  'POST /applets/{applet_id}/signin-code': signinCode,
}

const diffOf = <T>(before: T[], after: T[], key: (item: T) => string) => ({
  added: after.filter((item) => !before.some((other) => key(other) === key(item))),
  removed: before.filter((item) => !after.some((other) => key(other) === key(item))),
})

function packageBody(entry: { name: string; version: string }) {
  const catalog = CATALOGUE.find((item) => item.name === entry.name)
  return { name: entry.name, version: entry.version, catalogue_version: catalog?.version ?? null, license: catalog?.license ?? null }
}

function versionDiff(context: Context): Response {
  const { applet } = accessible(context, 'write')
  const number = Number(context.params.version)
  const entry = applet.versions.find((item) => item.version === number && item.state !== 'taken_down') ?? refuse(404, 'Not found')
  const earlier = applet.versions.filter((item) => item.state === 'approved' && item.version < number).map((item) => item.version)
  const base = applet.live !== null && applet.live !== number ? applet.live : earlier.length ? Math.max(...earlier) : null
  const before = applet.versions.find((item) => item.version === base) ?? null
  const pending = applet.pending?.version === number ? applet.pending : null
  const request = pending ?? { access: applet.access, grants: applet.grants, origins: applet.embedding.origins }
  const beforeFiles = before?.files ?? {}
  const paths = diffOf(Object.keys(beforeFiles), Object.keys(entry.files), (path) => path)
  const packages = diffOf(before?.packages ?? [], entry.packages, (item) => item.name)
  return json({
    version: number,
    base,
    live: applet.live,
    pending: pending !== null,
    commit_before: before?.commit ?? null,
    commit_after: entry.commit,
    access_before: applet.access,
    access_after: request.access,
    files: { added: paths.added, removed: paths.removed, changed: Object.keys(entry.files).filter((path) => path in beforeFiles && beforeFiles[path] !== entry.files[path]) },
    packages: {
      added: packages.added.map(packageBody),
      removed: packages.removed.map(packageBody),
      changed: entry.packages.filter((item) => before?.packages.some((other) => other.name === item.name && other.version !== item.version)).map(packageBody),
    },
    grants_before: applet.grants,
    grants_after: request.grants,
    origins_added: request.origins.filter((origin) => !applet.embedding.origins.includes(origin)),
    domains: applet.domains.map((domain) => domain.host),
    shared_domains: [],
    // The simulated compute backends declare no kernel sandbox, so any start is unsandboxed.
    unsandboxed: request.grants.start !== null,
  })
}

function repositoryOf(context: Context, applet: AppletEntry): SourceEntry {
  const found = applet.repository ? appletArea(context.state).sources.get(applet.repository) : undefined
  return found ?? refuse(409, 'the applet has no repository')
}

/** The files of a revision below `root`; `main` is the head. */
function treeOf(source: SourceEntry, revision: string, root: string): { commit: string; files: Record<string, string> } {
  const commit = revision === 'main' ? source.head : revision
  const all = source.commits.get(commit) ?? refuse(404, 'Not found')
  const prefix = root ? `${root.replace(/\/+$/, '')}/` : ''
  const files = Object.fromEntries(Object.entries(all).filter(([path]) => path.startsWith(prefix)).map(([path, content]) => [path.slice(prefix.length), content]))
  return { commit, files }
}

function sourceFiles(context: Context): Response {
  const { applet } = accessible(context)
  const source = repositoryOf(context, applet)
  const query = context.url.searchParams
  const tree = treeOf(source, query.get('revision') ?? 'main', query.get('root') ?? '')
  const contents = query.get('contents') === 'true'
  return json({ commit: tree.commit, files: Object.entries(tree.files).map(([path, content]) => ({ path, content: contents ? content : null })) })
}

async function commitSource(context: Context): Promise<Response> {
  const { applet } = accessible(context, 'write')
  requireFeature(context, applet.groupId)
  const source = repositoryOf(context, applet)
  const raw = await context.request.text()
  if (new TextEncoder().encode(raw).length > BODY_LIMIT) return new Response('Failed to buffer the request body', { status: 413, headers: { 'Content-Type': 'text/plain' } })
  let body: { base?: string; message?: string; files?: Record<string, string | null> } = {}
  try {
    body = JSON.parse(raw)
  } catch {
    refuse(400, 'Bad request')
  }
  const files = Object.entries(body.files ?? {})
  if (!files.length) refuse(400, 'empty change')
  for (const [path, content] of files) {
    if (METADATA_FILES.test(path)) refuse(400, `${path} stays with the metadata document and cannot be committed here`)
    if (content !== null && !BASE64.test(content)) refuse(400, `${path} is not base64`)
  }
  if (body.base !== source.head) refuse(412, 'main moved since the base commit; read the source again', 'Precondition failed')
  const next = { ...source.commits.get(source.head)! }
  for (const [path, content] of files) {
    if (content === null) delete next[path]
    else next[path] = content
  }
  // A commit lands on the main branch of the named Dataset, so its history shows it; nothing else changes.
  const store = datasetStore(context.state)
  const kept = applet.repository ? store.documents.get(applet.repository) : undefined
  const head = kept ? store.commit(kept, store.copyCrate(kept), signedIn(context).id, body.message ?? 'Change the applet files').commit : digestOf(applet.id, source.head, body.message ?? '', JSON.stringify(next))
  source.commits.set(head, next)
  source.head = head
  return json({ commit: head })
}

/** The next private version; the node's upkeep prunes old versions later, which this leaves out. */
function addVersion(applet: AppletEntry, entry: Omit<VersionEntry, 'version'>): VersionEntry {
  alive(applet)
  const version = { ...entry, version: Math.max(0, ...applet.versions.map((item) => item.version)) + 1 }
  applet.versions.push(version)
  applet.revision++
  return version
}

const released = (version: VersionEntry) => ({ version: version.version, commit: version.commit, state: version.state })

async function releaseVersion(context: Context): Promise<Response> {
  const { person, applet } = accessible(context, 'write')
  requireFeature(context, applet.groupId)
  const body = await readJson<{ revision?: string; root?: string }>(context)
  onHost(context, applet)
  if (!applet.repository) refuse(400, 'the applet has no repository')
  const source = repositoryOf(context, applet)
  const commit = body.revision === undefined || body.revision === 'main' ? source.head : body.revision
  if (!source.commits.has(commit)) refuse(400, 'the revision or folder does not exist')
  const tree = treeOf(source, commit, body.root ?? '')
  if (!Object.keys(tree.files).length) refuse(400, 'the revision or folder does not exist')
  if (!('index.html' in tree.files)) refuse(400, 'a version holds no index.html at its root')
  // Every file of the folder is served, the Dataset's metadata files too, as the node copies them.
  const contents = Object.fromEntries(Object.entries(tree.files).filter(([path]) => path !== 'package-lock.json'))
  const files = Object.fromEntries(Object.entries(contents).map(([path, content]) => [path, digestOf(path, content)]))
  const version = addVersion(applet, { commit, state: 'private', createdBy: person.id, createdAtMs: context.state.now(), approvedBy: null, files, packages: [{ name: 'vue', version: '3.5.42' }], contents })
  return json(released(version), 201)
}

function building(context: Context) {
  return hostingOf(context.state, context.node.slug, context.origin).building ?? refuse(503, 'this node builds no applets', 'Service unavailable')
}

function draftBody(context: Context, draft: DraftEntry) {
  return {
    build_id: draft.buildId,
    job_id: draft.jobId,
    state: draft.files ? 'ready' : draft.failed ? 'failed' : 'building',
    commit: draft.commit,
    started_by: draft.startedBy,
    started_at: isoTime(draft.startedAtMs),
    expires_at: isoTime(draft.expiresAtMs),
    reason: draft.failed,
  }
}

/** The drafts that have not expired by now; expired ones go, as the node's upkeep drops them. */
function liveDrafts(context: Context, applet: AppletEntry): DraftEntry[] {
  const now = context.state.now()
  applet.drafts = applet.drafts.filter((draft) => draft.expiresAtMs > now)
  return applet.drafts
}

async function startBuild(context: Context): Promise<Response> {
  const { person, applet } = accessible(context, 'write')
  requireFeature(context, applet.groupId)
  building(context)
  const body = await readJson<{ revision?: string; root?: string }>(context)
  onHost(context, applet)
  const source = repositoryOf(context, applet)
  const commit = body.revision === undefined || body.revision === 'main' ? source.head : body.revision
  if (!source.commits.has(commit)) refuse(400, 'the revision or folder does not exist')
  const tree = treeOf(source, commit, body.root ?? '')
  if (!Object.keys(tree.files).length) refuse(400, `the folder ${body.root || '/'} is empty`)
  alive(applet)
  if (liveDrafts(context, applet).length >= MAX_DRAFTS) refuse(409, `the applet keeps at most ${MAX_DRAFTS} drafts; keep or delete one first`)
  const now = context.state.now()
  const draft: DraftEntry = {
    buildId: makeUlid(now, context.state.seed, 'build', applet.id, applet.drafts.length), jobId: makeUlid(now, context.state.seed, 'build-job', applet.id, applet.drafts.length),
    commit, startedBy: person.id, startedAtMs: now, expiresAtMs: now + DRAFT_TTL_HOURS * 3_600_000, endsAtMs: now + BUILD_MS,
    outcome: 'index.html' in tree.files ? 'succeeded' : 'failed',
    output: Object.fromEntries(Object.entries(tree.files).map(([path, content]) => [path, digestOf('build', path, content)])), files: null, failed: null,
  }
  applet.drafts.push(draft)
  builderJob(context, applet, draft)
  applet.revision++
  return json(draftBody(context, draft), 202)
}

/**
 * The builder job of a draft, as the node submits it for the caller (build.rs `build_spec`): an
 * execution job in the applet's group named "<applet> build" and tagged for staging its files.
 */
function buildJob(applet: AppletEntry, draft: DraftEntry, node: string): SimJob {
  const runMs = Math.max(1_000, draft.endsAtMs - draft.startedAtMs - 2_000)
  return {
    id: draft.jobId, kind: 'execution', userId: draft.startedBy, groupId: applet.groupId, home: node, executor: node,
    submittedMs: draft.startedAtMs, cancelMs: null, deleted: false, workspace: { mode: 'none' }, progress: { unit: 'phases' }, transfer: 0, written: [],
    plan: { queueMs: 1_000, prepareMs: 1_000, runMs, fate: draft.outcome, exitCode: draft.outcome === 'succeeded' ? 0 : 1, stdout: '', stderr: '' },
    spec: { name: `${applet.name} build`, image: 'applet-builder', command: [], env: {}, tags: { 'aruna-engine.org/group': applet.groupId, 'aruna-engine.org/staging': 'files' }, workdir: null, resources: {}, inputs: [], outputs: [] },
  }
}

function builderJob(context: Context, applet: AppletEntry, draft: DraftEntry) {
  const jobs = computeArea(context.state).jobs
  if (!jobs.some((job) => job.id === draft.jobId)) jobs.push(buildJob(applet, draft, context.node.slug))
}

// The builds of the seeded drafts are jobs from the start, as on a node that ran them.
seededJobs.push((state) => appletArea(state).applets.flatMap((applet) => {
  const node = state.world.nodes.find((entry) => entry.id === applet.hostNode)?.slug ?? 'n1'
  return applet.drafts.map((draft) => buildJob(applet, draft, node))
}))

function listDrafts(context: Context): Response {
  building(context)
  const { applet } = accessible(context, 'write')
  const drafts = liveDrafts(context, applet)
  return json({ max: MAX_DRAFTS, remaining: Math.max(0, MAX_DRAFTS - drafts.length), ttl_hours: DRAFT_TTL_HOURS, drafts: drafts.map((draft) => draftBody(context, draft)) })
}

function draftOf(context: Context, applet: AppletEntry, buildId: string | undefined): DraftEntry {
  return liveDrafts(context, applet).find((draft) => draft.buildId === buildId) ?? refuse(404, 'Not found')
}

async function captureDraft(context: Context): Promise<Response> {
  const { applet } = accessible(context, 'write')
  requireFeature(context, applet.groupId)
  const body = await readJson<{ build_id?: string }>(context)
  onHost(context, applet)
  const draft = draftOf(context, applet, body.build_id)
  if (draft.files || draft.failed) refuse(409, 'the build already finished')
  if (context.state.now() < draft.endsAtMs) refuse(409, 'the build still runs')
  if (draft.outcome === 'succeeded') draft.files = draft.output
  else draft.failed = 'the build ended failed'
  applet.revision++
  return json(draftBody(context, draft))
}

function deleteDraft(context: Context): Response {
  const { applet } = accessible(context, 'write')
  requireFeature(context, applet.groupId)
  onHost(context, applet)
  const draft = draftOf(context, applet, context.params.build_id)
  applet.drafts = applet.drafts.filter((entry) => entry !== draft)
  applet.revision++
  return new Response(null, { status: 204 })
}

function keepDraft(context: Context): Response {
  const { person, applet } = accessible(context, 'write')
  requireFeature(context, applet.groupId)
  onHost(context, applet)
  const draft = draftOf(context, applet, context.params.build_id)
  if (!draft.files) refuse(409, 'the draft is not ready')
  const version = addVersion(applet, { commit: draft.commit, state: 'private', createdBy: person.id, createdAtMs: context.state.now(), approvedBy: null, files: draft.files, packages: [{ name: 'vue', version: '3.5.42' }] })
  applet.drafts = applet.drafts.filter((entry) => entry !== draft)
  return json(released(version), 201)
}

const HOST = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/
/** The portal, API, S3 and sign-in hosts of the simulated realm share this registered domain. */
const PROTECTED_SITE = 'aruna.example.org'

async function addDomain(context: Context): Promise<Response> {
  const settings = hosting(context)
  if (!settings.custom_domains) refuse(409, 'this node does not serve custom domains')
  const body = await readJson<{ host?: string }>(context)
  const host = (body.host ?? '').trim().replace(/\.$/, '').toLowerCase()
  if (!HOST.test(host)) refuse(400, 'not a valid host name')
  if (host.split('.').length < 3 || host === settings.applet_domain || host.endsWith(`.${settings.applet_domain}`)) refuse(400, 'a custom domain must be a subdomain outside the applet domain')
  if (host === PROTECTED_SITE || host.endsWith(`.${PROTECTED_SITE}`)) refuse(400, 'a custom domain cannot share a registered domain with the portal, API, S3 or sign-in service')
  const { applet } = accessible(context, 'write')
  requireFeature(context, applet.groupId)
  changed(context, applet, null, (entry) => {
    if (entry.domains.some((domain) => domain.host === host)) refuse(409, `${host} is already added`)
    // The owner publishes the records a minute later, so a check after that passes.
    entry.domains.push({ host, nonce: digestOf(entry.id, host).slice(0, 32), state: 'pending', failures: 0, checkedAtMs: context.state.now(), publishedAtMs: context.state.now() + 60_000 })
  })
  return json(domainBody(applet.domains.find((domain) => domain.host === host)!), 201)
}

const hostParam = (context: Context) => context.params.domain!.trim().replace(/\.$/, '').toLowerCase()

function removeDomain(context: Context): Response {
  const { applet } = accessible(context, 'write')
  const host = hostParam(context)
  changed(context, applet, null, (entry) => {
    if (!entry.domains.some((domain) => domain.host === host)) refuse(404, 'Not found')
    entry.domains = entry.domains.filter((domain) => domain.host !== host)
  })
  return new Response(null, { status: 204 })
}

function verifyDomain(context: Context): Response {
  const { applet } = accessible(context, 'write')
  const host = hostParam(context)
  const now = context.state.now()
  const domain = applet.domains.find((entry) => entry.host === host) ?? refuse(404, 'Not found')
  const published = domain.publishedAtMs !== null && now >= domain.publishedAtMs
  // A domain another applet serves already fails its check.
  const elsewhere = appletArea(context.state).applets.some((other) => other !== applet && other.domains.some((entry) => entry.host === host && entry.state === 'active'))
  changed(context, applet, null, () => {
    domain.checkedAtMs = now
    if (published && !elsewhere) {
      domain.state = 'active'
      domain.failures = 0
    } else {
      domain.failures++
      if (domain.failures >= 2 && domain.state !== 'pending') domain.state = 'suspended'
    }
  })
  return json(domainBody(domain))
}

/** Its creator, or who may publish it: WRITE on the group's applet bucket (edge.rs previewer). */
function previewer(context: Context, applet: AppletEntry, personId: string): boolean {
  const person = context.state.world.people.find((entry) => entry.id === personId)
  return applet.createdBy === personId || Boolean(person && canWrite(person, context.state, applet.groupId))
}

function confirms(context: Context, applet: AppletEntry, personId: string): boolean {
  const member = context.state.world.groups.find((group) => group.id === applet.groupId)?.members.includes(personId) ?? false
  return applet.access === 'public' || (applet.access === 'group_members' ? member : previewer(context, applet, personId))
}

function signinInfo(context: Context): Response {
  const person = signedIn(context)
  hosting(context)
  const applet = appletArea(context.state).applets.find((entry) => entry.id === context.params.applet_id) ?? refuse(404, 'applet not found')
  onHost(context, applet)
  if (context.url.searchParams.get('host') !== applet.host) refuse(400, "the host is not the applet's own host")
  if (!confirms(context, applet, person.id)) refuse(404, 'applet not found')
  const serving = servingOf(context, applet)
  if (serving === 'paused') refuse(503, 'this applet is paused', 'applet_paused')
  if (serving === 'feature_paused') refuse(403, 'applets are disabled for this group or node', 'feature_disabled')
  if (serving === 'gone' || (serving === 'preview' && !previewer(context, applet, person.id))) refuse(410, 'this applet was taken down', 'applet_gone')
  const approver = applet.versions.find((entry) => entry.version === applet.live)?.approvedBy ?? null
  return json({
    name: applet.name,
    slug: applet.slug,
    host: applet.host,
    host_node: applet.hostNode,
    group_id: applet.groupId,
    group_name: context.state.world.groups.find((group) => group.id === applet.groupId)?.name ?? applet.groupId,
    access: applet.access,
    published_by: approver ? (context.state.world.people.find((entry) => entry.id === approver)?.name ?? approver) : null,
    grants: applet.grants,
    session_ttl_s: 3600,
  })
}

async function signinCode(context: Context): Promise<Response> {
  const person = signedIn(context)
  hosting(context)
  const applet = appletArea(context.state).applets.find((entry) => entry.id === context.params.applet_id) ?? refuse(404, 'applet not found')
  onHost(context, applet)
  const body = await readJson<{ host?: string; preview?: boolean }>(context)
  if (!body.preview && !confirms(context, applet, person.id)) refuse(404, 'applet not found')
  if (body.host !== applet.host) refuse(400, "the host is not the applet's own host")
  if (body.preview && (!hosting(context).portal_origin || !previewer(context, applet, person.id))) refuse(403, 'Forbidden')
  const code = context.state.secret(32, 'signin-code')
  rememberCode(context.state, code, { appletId: applet.id, host: applet.host, personId: person.id, preview: Boolean(body.preview) })
  return json({ code, expires_in: CODE_MS / 1000 })
}

// What an applet may load, as the gateway's policy.rs sets it; `frame-ancestors` follows the host decision.
const CONTENT_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'"
const EDGE_PAGE = /^\/__sim\/applets\/edge\/([a-z0-9.-]+)(\/.*)$/
const VERSION_PAGE = /^\/__sim\/applets\/([0-9A-Z]{26})\/versions\/(\d+)(?:\/(.*))?$/
const STAND_IN_SCRIPT = "document.body.dataset.ready = '1';document.querySelector('form')?.addEventListener('submit', (event) => { event.preventDefault(); document.querySelector('[data-sent]').textContent = 'Sent to the simulated node.' })"

/**
 * A stand-in page per version at /__sim/applets/{applet_id}/versions/{version}/, and an applet's own
 * host as the node's edge serves it at /__sim/applets/edge/{host}/{path}, with the edge's framing
 * headers: `frame-ancestors` holds the portal origin only for a live, non-private applet on its own host.
 */
export function standInPage(state: SimState, path: string, origin = ''): Response | null {
  const edge = EDGE_PAGE.exec(path)
  if (edge) return edgePage(state, edge[1]!, edge[2]!, origin)
  const found = VERSION_PAGE.exec(path)
  if (!found) return null
  const applet = appletArea(state).applets.find((entry) => entry.id === found[1])
  const version = applet?.versions.find((entry) => entry.version === Number(found[2]))
  if (!applet || !version || version.state === 'taken_down') return new Response('Not found', { status: 404 })
  // A released version serves its own files; a seeded one only the stand-in below.
  const file = found[3] || 'index.html'
  const stored = version.contents?.[file]
  if (stored !== undefined) return fileAnswer(file, stored)
  if (found[3]) return new Response('Not found', { status: 404 })
  const name = applet.name.replace(/[&<>"]/g, '')
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name}</title></head>`
    + `<body style="font:14px system-ui;margin:2rem"><h1>${name}</h1><p>Version ${version.version} on the simulated node. The real page is the applet's own files.</p></body></html>`
  return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}

const fileAnswer = (file: string, content: string, headers: Record<string, string> = {}) =>
  new Response(Uint8Array.from(atob(content), (char) => char.charCodeAt(0)), { status: 200, headers: { ...headers, 'Content-Type': contentTypeOf(file) } })

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png' }
const contentTypeOf = (file: string) => TYPES[file.split('.').pop() ?? ''] ?? 'application/octet-stream'

function edgePage(state: SimState, host: string, rest: string, origin: string): Response {
  const own = appletArea(state).applets.find((entry) => entry.host === host)
  const applet = own ?? appletArea(state).applets.find((entry) => entry.domains.some((domain) => domain.host === host && domain.state === 'active'))
  if (!applet) return new Response('No applet serves this host.', { status: 404 })
  const slug = hostSlug(state, applet)
  if (state.scenario.offlineNode === slug) return new Response(null, { status: 503, headers: { 'x-sim-drop': '1' } })
  const settings = hostingOf(state, slug, origin).hosting
  const serving = servingOf({ state, node: { slug }, origin } as unknown as Context, applet)
  // As edge.rs frame_ancestors(): a custom domain never admits the portal, the own host always does.
  const portal = settings?.portal_origin ?? null
  let ancestors: string[] = []
  if (serving === 'live' && applet.access !== 'private') {
    ancestors = applet.embedding.enabled && settings?.embedding ? [...applet.embedding.origins] : []
    if (!own) ancestors = ancestors.filter((entry) => entry !== portal)
    else if (portal && !ancestors.includes(portal)) ancestors.push(portal)
  }
  const headers: Record<string, string> = {
    'Content-Security-Policy': `${CONTENT_POLICY}; frame-ancestors ${ancestors.length ? ancestors.join(' ') : "'none'"}`,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': 'private, no-cache',
  }
  if (!ancestors.length) headers['X-Frame-Options'] = 'DENY'
  const name = applet.name.replace(/[&<>"]/g, '')
  if (serving !== 'live') return new Response(`<!doctype html><meta charset="utf-8"><title>${name}</title><p>${name} is not served now.</p>`, { status: 503, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
  // An applet with files of its own serves them; the others show the stand-in below.
  const contents = applet.versions.find((entry) => entry.version === applet.live)?.contents
  const file = rest.slice(1) || 'index.html'
  if (contents) return file in contents ? fileAnswer(file, contents[file]!, headers) : new Response('Not found', { status: 404 })
  if (rest === '/app.js') return new Response(STAND_IN_SCRIPT, { status: 200, headers: { ...headers, 'Content-Type': 'text/javascript; charset=utf-8' } })
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name}</title></head>`
    + `<body style="font:14px system-ui;margin:1.5rem"><h1 style="font-size:17px">${name}</h1><p>Version ${applet.live} on the simulated node.</p>`
    + '<form><label>Sample name <input name="sample"></label> <button>Send</button></form><p data-sent></p>'
    + '<script src="/app.js"></script></body></html>'
  return new Response(html, { status: 200, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
}
