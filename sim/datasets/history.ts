// Dataset history routes: versions, comparison, branches, tags, kept conflicts, Git and storage.
import type {
  DatasetBranch,
  DatasetStorageLocation,
  DatasetTag,
  EntityChange,
  FileChange,
  GitRepository,
  MergeResult,
  VersionComparison,
  VersionPage,
} from '../../src/lib/api/versions'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import { dataEntityIds, textOf, withGraphRoot, type Crate } from './crate'
import { readable, writable } from './documents'
import { mergeCrates } from './merge'
import type { KeptChange, Revision, SimDocument } from './model'
import type { DatasetStore } from './store'

const PROTECTED = new Set(['main', 'aruna'])
const NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/

export const historyRoutes: Record<string, Handler> = {
  'GET /metadata/{document_id}/versions': listVersions,
  'GET /metadata/{document_id}/versions/{version}': versionDetail,
  'GET /metadata/{document_id}/versions/{version}/rocrate': versionCrate,
  'GET /metadata/{document_id}/compare': compare,
  'GET /metadata/{document_id}/branches': listBranches,
  'POST /metadata/{document_id}/branches': createBranch,
  'DELETE /metadata/{document_id}/branches/{name}': deleteBranch,
  'PUT /metadata/{document_id}/branches/{name}/rocrate': editBranch,
  'POST /metadata/{document_id}/branches/{name}/merge': mergeBranch,
  'GET /metadata/{document_id}/tags': listTags,
  'POST /metadata/{document_id}/tags': createTag,
  'DELETE /metadata/{document_id}/tags/{name}': deleteTag,
  // Kept conflicts come from concurrent pushes on two holders; the example data seeds some.
  'GET /metadata/{document_id}/conflicts': listConflicts,
  'POST /metadata/{document_id}/conflicts/{id}/merge': mergeConflict,
  'DELETE /metadata/{document_id}/conflicts/{id}': discardConflict,
  'GET /metadata/{document_id}/git': gitStatus,
  'GET /metadata/{document_id}/git/rocrate': gitCrate,
  // Only the node's own Git receive hook may call it, proven by a push key no client holds.
  'POST /metadata/{document_id}/git/push': (context) => (writable(context), refuse(403, 'Forbidden')),
  'GET /metadata/{document_id}/storage-location': (context) => json(member(context).document.location satisfies DatasetStorageLocation),
  'PUT /metadata/{document_id}/storage-location': setLocation,
}

/** Versions need a realm token with READ, unlike the anonymous crate read. */
function member(context: Context) {
  signedIn(context)
  return readable(context)
}

/** A version as the Git view gives the root: crate-relative, `./`. */
function gitView(crate: Crate): Crate {
  return withGraphRoot(crate, './')
}

function branchLine(document: SimDocument, name: string): Revision[] {
  const line = document.branches.get(name === 'aruna' ? 'main' : name)
  if (!line) refuse(404, 'the branch does not exist', 'branch_missing')
  return line
}

function resolve(store: DatasetStore, document: SimDocument, name: string): Revision {
  const tagged = document.tags.get(name)
  const found = document.branches.get(name === 'aruna' ? 'main' : name)?.[0] ?? store.findRevision(document, tagged ?? name)
  if (!found) refuse(404, 'Not found', 'not_found')
  return found
}

function listVersions(context: Context): Response {
  const { store, document } = member(context)
  const branch = context.url.searchParams.get('branch') ?? 'main'
  if (!NAME.test(branch)) refuse(400, 'Bad request')
  const line = branchLine(document, branch)
  const limit = Math.min(200, Math.max(1, Number(context.url.searchParams.get('limit')) || 50))
  const cursor = context.url.searchParams.get('cursor')
  let start = 0
  let pinned = line
  if (cursor) {
    const [head, offset] = cursor.split('.')
    const at = line.findIndex((revision) => revision.commit === head)
    if (at < 0 || !/^\d+$/.test(offset ?? '')) refuse(400, 'Bad request')
    pinned = line.slice(at)
    start = Number(offset)
  }
  // `since` names a branch, tag or version whose history is left out, as `git log since..branch`.
  const since = context.url.searchParams.get('since')
  const skip = new Set(since ? store.lineOf(document, resolve(store, document, since)).map((revision) => revision.commit) : [])
  const shown = pinned.filter((revision) => !skip.has(revision.commit))
  const window = shown.slice(start, start + limit)
  const more = start + limit < shown.length
  const page: VersionPage = { versions: window.map((revision) => store.version(document, revision)), next_cursor: more ? `${pinned[0]!.commit}.${start + limit}` : null }
  return json(page)
}

function versionDetail(context: Context): Response {
  const { store, document } = member(context)
  const revision = resolve(store, document, context.params.version!)
  const parent = revision.parents[0] ? store.findRevision(document, revision.parents[0]) : undefined
  return json({ ...store.version(document, revision), files: fileChanges(parent?.crate, revision.crate) })
}

function versionCrate(context: Context): Response {
  const { store, document } = member(context)
  const revision = resolve(store, document, context.params.version!)
  return json({ commit: revision.commit, rocrate: gitView(revision.crate) })
}

function gitCrate(context: Context): Response {
  const { store, document } = member(context)
  const revision = resolve(store, document, context.url.searchParams.get('revision') ?? 'main')
  return json({ commit: revision.commit, rocrate: gitView(revision.crate) })
}

// Files of a plain RO-Crate snapshot: the metadata file and one LFS pointer per data entity.
function fileChanges(before: Crate | undefined, after: Crate): FileChange[] {
  const paths = (crate: Crate | undefined) => new Set(crate ? dataEntityIds(crate).map((id) => id.replace(/^s3:\/\/[^/]+\//, '')) : [])
  const was = paths(before)
  const now = paths(after)
  const files: FileChange[] = [{ path: 'ro-crate-metadata.json', change: before ? 'modified' : 'added' }]
  for (const path of now) if (!was.has(path)) files.push({ path, change: 'added' })
  for (const path of was) if (!now.has(path)) files.push({ path, change: 'deleted' })
  return files
}

function entityChanges(before: Crate, after: Crate): EntityChange[] {
  const left = new Map(gitView(before)['@graph'].map((entity) => [String(entity['@id']), entity]))
  const right = new Map(gitView(after)['@graph'].map((entity) => [String(entity['@id']), entity]))
  const values = (value: unknown) => (Array.isArray(value) ? value : value === undefined ? [] : [value])
  const changes: EntityChange[] = []
  for (const id of new Set([...left.keys(), ...right.keys()])) {
    const was = left.get(id)
    const now = right.get(id)
    const keys = new Set([...Object.keys(was ?? {}), ...Object.keys(now ?? {})].filter((key) => key !== '@id'))
    const properties = [...keys]
      .map((name) => ({ name, before: values(was?.[name]), after: values(now?.[name]) }))
      .filter((change) => JSON.stringify([...change.before].map((value) => JSON.stringify(value)).sort()) !== JSON.stringify([...change.after].map((value) => JSON.stringify(value)).sort()))
    if (was && now && !properties.length) continue
    changes.push({ id, label: textOf((now ?? was)?.name) || null, change: !was ? 'added' : !now ? 'removed' : 'changed', properties })
  }
  return changes
}

function compare(context: Context): Response {
  const { store, document } = member(context)
  const to = resolve(store, document, context.url.searchParams.get('to') ?? refuse(400, 'Bad request'))
  const fromName = context.url.searchParams.get('from')
  // Without `from` the node compares with an empty dataset, so everything counts as added.
  const from = fromName ? resolve(store, document, fromName) : undefined
  const empty: Crate = { '@context': to.crate['@context'], '@graph': [] }
  const comparison: VersionComparison = { from: from?.commit ?? null, to: to.commit, entities: entityChanges(from?.crate ?? empty, to.crate), files: fileChanges(from?.crate, to.crate) }
  return json(comparison)
}

function branchView(store: DatasetStore, document: SimDocument, name: string): DatasetBranch {
  const head = branchLine(document, name)[0]!
  return { name, version: head.commit, protected: PROTECTED.has(name), head: store.version(document, head) }
}

function listBranches(context: Context): Response {
  const { store, document } = member(context)
  const names = ['aruna', ...[...document.branches.keys()].sort()]
  return json({ branches: names.map((name) => branchView(store, document, name)) })
}

async function createBranch(context: Context): Promise<Response> {
  const { store, document } = writable(context)
  const body = await readJson<{ name?: string; from?: string }>(context)
  const name = body.name?.trim() ?? ''
  if (!NAME.test(name) || PROTECTED.has(name) || name.startsWith('conflicts/')) refuse(400, 'invalid reference name', 'invalid')
  if (document.branches.has(name)) refuse(409, 'the reference already exists', 'exists')
  const start = resolve(store, document, body.from ?? '')
  document.branches.set(name, store.lineOf(document, start))
  context.state.changed()
  return json({ name, version: start.commit } satisfies DatasetTag, 201)
}

function ifMatch(context: Context): string | null {
  const header = context.request.headers.get('If-Match')
  return header ? header.replace(/^W\//, '').replace(/"/g, '') : null
}

function deleteBranch(context: Context): Response {
  const { document } = writable(context)
  const name = context.params.name!
  if (PROTECTED.has(name)) refuse(400, 'Bad request')
  const line = branchLine(document, name)
  const expected = ifMatch(context)
  if (expected && line[0]!.commit !== expected) refuse(412, 'The branch moved', 'stale')
  document.branches.delete(name)
  context.state.changed()
  return new Response(null, { status: 204 })
}

async function editBranch(context: Context): Promise<Response> {
  const { store, document, person } = writable(context)
  const name = context.params.name!
  if (PROTECTED.has(name)) refuse(400, 'Bad request')
  const line = branchLine(document, name)
  const expected = ifMatch(context)
  if (expected && line[0]!.commit !== expected) refuse(412, 'The branch moved', 'Precondition failed')
  const body = await readJson<{ rocrate?: Crate; message?: string } | Crate>(context)
  const crate = ('rocrate' in body ? body.rocrate : body) as Crate
  if (!crate || !Array.isArray(crate['@graph'])) refuse(400, 'Bad request')
  const revision = store.commit(document, crate, person.id, 'message' in body ? String(body.message ?? '') : undefined, name)
  return json(store.version(document, revision))
}

async function mergeBranch(context: Context): Promise<Response> {
  const { store, document, person } = writable(context)
  const source = branchLine(document, context.params.name!)
  const body = await readJson<{ into?: string; message?: string }>(context)
  const into = body.into ?? 'main'
  if (into === 'aruna') refuse(400, 'aruna only records graph snapshots', 'refused')
  const target = branchLine(document, into)
  const expected = ifMatch(context)
  if (expected && target[0]!.commit !== expected) refuse(412, 'The target branch moved', 'stale')
  return mergeInto(context, into, source[0]!, person.id, body.message || `Merge into ${into}`)
}

// merge.rs: a source the target holds is up to date and changes nothing; a target the source
// holds moves forward; otherwise a merge commit, unless both sides changed one value differently.
function mergeInto(context: Context, into: string, source: Revision, by: string, message: string): Response {
  const { store, document } = member(context)
  const head = branchLine(document, into)[0]!
  const ours = store.lineOf(document, head)
  if (ours.some((revision) => revision.commit === source.commit)) return json({ version: head.commit, fast_forward: false } satisfies MergeResult)
  const theirs = store.lineOf(document, source)
  if (theirs.some((revision) => revision.commit === head.commit)) {
    document.branches.set(into, theirs)
    context.state.changed()
    return json({ version: source.commit, fast_forward: true } satisfies MergeResult)
  }
  const base = theirs.find((revision) => ours.some((other) => other.commit === revision.commit))
  const empty: Crate = { '@context': head.crate['@context'], '@graph': [] }
  const { crate, clashes } = mergeCrates(gitView(base?.crate ?? empty), gitView(head.crate), gitView(source.crate))
  if (clashes.length) return json({ files: [], properties: clashes }, 409)
  const merged = store.commit(document, crate, by, message, into)
  merged.parents = [head.commit, source.commit]
  document.branches.set(into, store.lineOf(document, merged))
  return json({ version: merged.commit, fast_forward: false } satisfies MergeResult)
}

function listConflicts(context: Context): Response {
  const { store, document } = member(context)
  const conflicts = document.conflicts.map((kept) => ({ id: kept.id, branch: kept.branch, tag: kept.tag, version: store.version(document, kept.revision) }))
  return json({ conflicts })
}

function keptChange(document: SimDocument, id: string): KeptChange {
  return document.conflicts.find((kept) => kept.id === id) ?? refuse(404, 'Not found', 'not_found')
}

function mergeConflict(context: Context): Response {
  const { document, person } = writable(context)
  const kept = keptChange(document, context.params.id!)
  if (!kept.branch) refuse(400, 'a kept tag can only be discarded', 'refused')
  const expected = ifMatch(context)
  if (expected && branchLine(document, kept.branch)[0]!.commit !== expected) refuse(412, 'The branch moved', 'stale')
  const answer = mergeInto(context, kept.branch, kept.revision, person.id, `Merge kept conflict ${kept.id} into ${kept.branch}`)
  if (answer.status === 200) {
    document.conflicts = document.conflicts.filter((entry) => entry !== kept)
    context.state.changed()
  }
  return answer
}

function discardConflict(context: Context): Response {
  const { document } = writable(context)
  const kept = keptChange(document, context.params.id!)
  document.conflicts = document.conflicts.filter((entry) => entry !== kept)
  context.state.changed()
  return new Response(null, { status: 204 })
}

function listTags(context: Context): Response {
  const { document } = member(context)
  const tags: DatasetTag[] = [...document.tags.entries()].sort().map(([name, version]) => ({ name, version }))
  return json({ tags })
}

async function createTag(context: Context): Promise<Response> {
  const { store, document } = writable(context)
  const body = await readJson<{ name?: string; version?: string }>(context)
  const name = body.name?.trim() ?? ''
  if (!NAME.test(name)) refuse(400, 'invalid reference name', 'invalid')
  if (document.tags.has(name)) refuse(409, 'the reference already exists', 'exists')
  const revision = resolve(store, document, body.version ?? '')
  document.tags.set(name, revision.commit)
  context.state.changed()
  return json({ name, version: revision.commit } satisfies DatasetTag, 201)
}

function deleteTag(context: Context): Response {
  const { document } = writable(context)
  const version = document.tags.get(context.params.name!) ?? refuse(404, 'Not found', 'not_found')
  const expected = ifMatch(context)
  if (expected && expected !== version) refuse(412, 'The tag names another version', 'stale')
  document.tags.delete(context.params.name!)
  context.state.changed()
  return new Response(null, { status: 204 })
}

function gitStatus(context: Context): Response {
  const { store, document } = member(context)
  const head = store.head(document)
  const refs: Record<string, string> = { 'refs/heads/aruna': head.commit }
  for (const [name, line] of document.branches) refs[`refs/heads/${name}`] = line[0]!.commit
  for (const [name, commit] of document.tags) refs[`refs/tags/${name}`] = commit
  for (const kept of document.conflicts) refs[`refs/conflicts/${kept.branch ? `heads/${kept.branch}` : `tags/${kept.tag}`}/${kept.id}`] = kept.revision.commit
  const repository: GitRepository = {
    document_id: document.id,
    clone_url: `${context.apiBase}/git/${document.id}.git`,
    lfs_url: `${context.apiBase}/git/${document.id}.git/info/lfs`,
    bucket: document.location.bucket,
    revision: head.event,
    commit: head.commit,
    error: null,
    refs,
    layout: 'rocrate',
    storage_location: document.location,
    pending: false,
  }
  return json(repository)
}

async function setLocation(context: Context): Promise<Response> {
  const { store, document, person } = writable(context)
  const body = await readJson<{ bucket?: string; prefix?: string }>(context)
  const bucketName = body.bucket ?? ''
  const prefix = (body.prefix ?? '').replace(/^\/+/, '')
  if (!bucketName || prefix.split('/').slice(0, -1).some((segment) => !segment || segment === '.' || segment === '..')) refuse(400, 'Bad request')
  const normalized = prefix && !prefix.endsWith('/') ? `${prefix}/` : prefix
  const fallback = `datasets-${document.groupId.toLowerCase()}`
  if (bucketName !== fallback) {
    const bucket = context.state.world.buckets.find((entry) => entry.name === bucketName && entry.nodeSlug === context.node.slug) ?? refuse(404, 'Not found')
    if (!store.isWriter(bucket.groupId, person)) refuse(403, 'Forbidden')
  }
  document.location = { bucket: bucketName, prefix: normalized, default: false }
  context.state.changed()
  return json(document.location satisfies DatasetStorageLocation)
}
