// The datasets area's own state: metadata documents with their revisions, branches and tags.
// Made from the seed on first use and kept with every write until a reset drops it.
import type { MetadataDocumentListItem, MetadataDocumentSummary, RepositoryConnector } from '../../src/lib/api'
import type { DatasetVersion } from '../../src/lib/api/versions'
import { isoTime } from '../context'
import { makeUlid } from '../random'
import { refuse } from '../router'
import type { SimState } from '../state'
import type { Person } from '../world'
import { copyOf, refIds, rootOf, summaryView, textOf, typesOf, withGraphRoot, type Crate } from './crate'
import { exampleDocuments } from './examples'
import { commitId, GRAPH_PREFIX, type Revision, type SimDocument } from './model'

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/

export class DatasetStore {
  readonly documents = new Map<string, SimDocument>()
  /** Repository connectors by id; the example realm has none configured. */
  readonly connectors = new Map<string, RepositoryConnector>()
  private counter = 0

  constructor(private readonly state: SimState) {
    for (const document of exampleDocuments(state)) this.documents.set(document.id, document)
  }

  head(document: SimDocument, branch = 'main'): Revision {
    return document.branches.get(branch)![0]!
  }

  /** The document a caller may read; unknown and unreadable both answer 404, as the node does. */
  readable(id: string, person: Person | null): SimDocument {
    if (!ULID.test(id)) refuse(400, 'Bad request')
    const document = this.documents.get(id)
    if (!document || !this.canRead(document, person)) refuse(404, 'Not found')
    return document
  }

  /** WRITE on the document's permission path: the group's admin and user roles grant it. */
  writable(id: string, person: Person): SimDocument {
    const document = this.readable(id, person)
    if (!this.isWriter(document.groupId, person)) refuse(403, 'Forbidden')
    return document
  }

  canRead(document: SimDocument, person: Person | null): boolean {
    return document.public || (person !== null && this.isMember(document.groupId, person))
  }

  isMember(groupId: string, person: Person): boolean {
    return this.state.world.groups.some((group) => group.id === groupId && group.members.includes(person.id))
  }

  /** WRITE on the group's metadata: the admin and user roles, never the viewer role. */
  isWriter(groupId: string, person: Person): boolean {
    return this.isMember(groupId, person) && !this.state.group(groupId).viewers.includes(person.id)
  }

  visible(person: Person | null): SimDocument[] {
    return [...this.documents.values()].filter((document) => this.canRead(document, person)).sort((left, right) => (left.id < right.id ? -1 : 1))
  }

  graphIri(document: SimDocument): string {
    return `${GRAPH_PREFIX}${document.id}`
  }

  summary(document: SimDocument): MetadataDocumentSummary & { revision: string } {
    const head = this.head(document)
    return {
      document_id: document.id,
      group_id: document.groupId,
      document_path: document.path,
      graph_iri: this.graphIri(document),
      public: document.public,
      replicas: Math.min(2, this.state.world.nodes.length),
      created_at: isoTime(document.createdAtMs),
      updated_at: isoTime(head.atMs),
      revision: head.event,
    }
  }

  listItem(document: SimDocument, withSummary: boolean): MetadataDocumentListItem {
    const { revision: _revision, ...summary } = this.summary(document)
    return withSummary ? { ...summary, rocrate_summary: summaryView(this.head(document).crate) } : summary
  }

  newId(kind: string): string {
    return makeUlid(this.state.now(), this.state.seed, 'datasets', kind, ++this.counter)
  }

  /** Adds a revision on the branch; the crate's root is renamed to the graph IRI first. */
  commit(document: SimDocument, crate: Crate, by: string, message: string | undefined, branch = 'main'): Revision {
    const line = document.branches.get(branch) ?? []
    const stored = withGraphRoot(crate, this.graphIri(document))
    const atMs = this.state.now()
    const parents = line[0] ? [line[0].commit] : []
    const revision: Revision = {
      event: this.newId('event'),
      commit: commitId(document.id, branch, parents[0] ?? '', atMs, ++this.counter),
      parents,
      crate: stored,
      atMs,
      by,
      message: message?.trim() || defaultMessage(line[0]?.crate, stored),
    }
    document.branches.set(branch, [revision, ...line])
    this.state.changed()
    return revision
  }

  create(input: { groupId: string; path: string; public: boolean; crate: Crate; by: string; message?: string }): SimDocument {
    const document: SimDocument = {
      id: this.newId('document'),
      groupId: input.groupId,
      path: input.path,
      public: input.public,
      createdAtMs: this.state.now(),
      branches: new Map(),
      tags: new Map(),
      conflicts: [],
      location: { bucket: `datasets-${input.groupId.toLowerCase()}`, prefix: '', default: true },
    }
    document.location.prefix = `${document.id}/`
    this.documents.set(document.id, document)
    this.commit(document, input.crate, input.by, input.message)
    return document
  }

  remove(document: SimDocument) {
    this.documents.delete(document.id)
    this.state.changed()
  }

  /** The documents of every visible kind whose path starts with the prefix at a segment edge. */
  byPrefix(list: SimDocument[], prefix: string | null): SimDocument[] {
    if (!prefix) return list
    const trimmed = prefix.replace(/^\/+|\/+$/g, '')
    return list.filter((document) => document.path === trimmed || document.path.startsWith(`${trimmed}/`))
  }

  version(document: SimDocument, revision: Revision): DatasetVersion {
    const branches = [...document.branches.entries()].filter(([, line]) => line[0]?.commit === revision.commit).map(([name]) => name)
    const tags = [...document.tags.entries()].filter(([, commit]) => commit === revision.commit).map(([name]) => name)
    const person = this.state.world.people.find((entry) => entry.id === revision.by)
    return {
      version: revision.commit,
      parents: revision.parents,
      created_at: isoTime(revision.atMs),
      author: { name: person?.name ?? 'Aruna', email: person?.email ?? 'noreply@aruna.invalid', user_id: person ? person.id : null },
      message: revision.message,
      signed: false,
      metadata_event_id: revision.event,
      branches,
      tags,
    }
  }

  /** Every revision of every branch and kept change, found by commit. */
  findRevision(document: SimDocument, commit: string): Revision | undefined {
    for (const line of document.branches.values()) {
      const found = line.find((revision) => revision.commit === commit)
      if (found) return found
    }
    return document.conflicts.find((kept) => kept.revision.commit === commit)?.revision
  }

  /** The revision and all it descends from, newest first, as `git log` lists them. */
  lineOf(document: SimDocument, head: Revision): Revision[] {
    const found = new Map<string, Revision>()
    const open = [head]
    for (let next = open.pop(); next; next = open.pop()) {
      if (found.has(next.commit)) continue
      found.set(next.commit, next)
      for (const parent of next.parents) {
        const revision = this.findRevision(document, parent)
        if (revision) open.push(revision)
      }
    }
    found.delete(head.commit)
    return [head, ...[...found.values()].sort((left, right) => right.atMs - left.atMs)]
  }

  copyCrate(document: SimDocument, branch = 'main'): Crate {
    return copyOf(this.head(document, branch).crate)
  }
}

/** The area state: made from the seed on first use, dropped by a reset. */
export function datasetStore(state: SimState): DatasetStore {
  return state.area('datasets', () => new DatasetStore(state))
}

// The node names a snapshot after the change when no message was given.
function defaultMessage(before: Crate | undefined, after: Crate): string {
  const name = textOf(rootOf(after)?.name) || 'dataset'
  if (!before) return `Create ${name}`
  const changes: string[] = []
  const was = new Set(before['@graph'].map((entity) => String(entity['@id'])))
  for (const entity of after['@graph']) {
    if (!was.has(String(entity['@id'])) && typesOf(entity).includes('Person')) changes.push(`add ${textOf(entity.name)}`)
  }
  changes.push('change details')
  return `Update ${name}: ${changes.join(', ')}`
}

/** Live documents by purpose, classified from the root as the node's purpose counts do. */
export function documentCounts(state: SimState, groupId: string | null) {
  const store = datasetStore(state)
  const counts = { documents: 0, datasets: 0, profiles: 0, runs: 0 }
  for (const document of store.documents.values()) {
    if (groupId && document.groupId !== groupId) continue
    const root = rootOf(store.head(document).crate)
    counts.documents++
    if (typesOf(root).includes('http://www.w3.org/ns/dx/prof/Profile')) counts.profiles++
    else if (refIds(root?.conformsTo).includes('https://w3id.org/ro/wfrun/process/0.5')) counts.runs++
    else counts.datasets++
  }
  return counts
}
