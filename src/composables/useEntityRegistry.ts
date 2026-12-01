import { DESCRIPTOR_ID, vocabTypeUri, displayName, findEntity, fromRoCrate, rootId, typeLabel, type DraftEntity } from '@/lib/crate/editor'
import {
  entitiesOfType,
  relatedEntities,
  isRegistry,
  type EntityReference,
} from '@/lib/crate/registry'
import { searchEntities } from '@/lib/api/metadata'
import { resolveEntityId } from '@/lib/crate/issues'
import { isDocumentId } from '@/lib/graphIri'
import { CATALOG_PAGE_SIZE, listCatalogPage } from './aruna/catalog'
import type { ListMetadataResponse, MetadataDocumentListItem } from '@/lib/api'
import { fetchRoCrateRaw } from './aruna/crates'
import { getMetadataDocument, getMetadataItem } from './aruna/documents'
import { mapMetadataDoc } from './aruna/mapping'
import { truncateMiddle } from '@/lib/utils'
import { assertCurrentSession, refreshContext } from './aruna/state'

export interface ReuseSource {
  documentId: string
  title: string
  groupId: string
  public?: boolean
}

export interface ReuseCandidate {
  reference: EntityReference
  entity: DraftEntity
  /** Contextual entities the candidate references directly, copied along with it. */
  related: DraftEntity[]
  source: ReuseSource
}

export interface ReuseSearch {
  candidates: ReuseCandidate[]
  /** Some datasets were not searched or could not be read, so more may exist. */
  partial: boolean
  loadMore?: () => Promise<ReuseSearch>
}

interface SearchOptions {
  groupId?: string
  excludeDocumentId?: string
  query?: string
  details?: boolean
  accept?: (candidate: ReuseCandidate) => boolean
  signal?: AbortSignal
}

const CANDIDATE_LIMIT = 20

function candidatesOf(crate: unknown, type: string | null, source: ReuseSource): ReuseCandidate[] {
  const draft = fromRoCrate(crate)
  const root = rootId(draft)
  const entities = draft.entities.filter((entity) => entity.id !== root)
  return (type ? entitiesOfType(entities, type) : entities)
    .map((entity) => ({ reference: { documentId: source.documentId, entityId: entity.id }, entity, related: relatedEntities(draft, entity), source }))
}

export async function resolveReference(reference: EntityReference): Promise<ReuseCandidate> {
  if (!isDocumentId(reference.documentId) || !reference.entityId) throw new Error('This entity has no saved source dataset.')
  const epoch = refreshContext().epoch
  const [summary, crate] = await Promise.all([
    getMetadataDocument(reference.documentId), fetchRoCrateRaw(reference.documentId),
  ])
  assertCurrentSession(epoch)
  const draft = fromRoCrate(crate)
  const entity = findEntity(draft, reference.entityId) ?? findEntity(draft, resolveEntityId(draft, reference.entityId).id)
  if (!entity || entity.id === rootId(draft)) throw new Error('This entity is no longer in the saved source dataset.')
  return {
    reference,
    entity,
    related: relatedEntities(draft, entity),
    source: {
      documentId: reference.documentId,
      title: displayName(draft.entities.find((item) => item.id === rootId(draft))) || summary.document_path,
      groupId: summary.group_id,
      public: summary.public,
    },
  }
}

/** Recent suggestions and searches share the entire paged group corpus. */
export function findRecentCandidates(options: SearchOptions = {}): Promise<ReuseSearch> {
  return searchCandidates(null, options)
}

export function findCandidates(type: string, options: SearchOptions = {}): Promise<ReuseSearch> {
  return searchCandidates(type, options)
}

async function searchCandidates(type: string | null, options: SearchOptions): Promise<ReuseSearch> {
  if (options.details) return searchDocuments(type, options)
  const { epoch, client } = refreshContext()
  let group = options.groupId || undefined
  let cursor: string | undefined
  let more = true
  const seen = new Set<string>()
  const cursors = new Set<string>()
  // The title of each source dataset, read once from its metadata; one that cannot be read shows
  // its shortened ID.
  const titles = new Map<string, Promise<string>>()
  async function named(candidates: ReuseCandidate[]): Promise<ReuseCandidate[]> {
    const untitled = candidates.filter((candidate) => !candidate.source.title)
    for (const { source } of untitled) {
      if (!titles.has(source.documentId)) titles.set(source.documentId, getMetadataItem(source.documentId)
        .then((item) => mapMetadataDoc(item).title, () => truncateMiddle(source.documentId)))
    }
    await Promise.all(untitled.map(async ({ source }) => {
      source.title = await titles.get(source.documentId)!
    }))
    options.signal?.throwIfAborted()
    assertCurrentSession(epoch)
    return candidates
  }
  async function loadMore(): Promise<ReuseSearch> {
    const candidates: ReuseCandidate[] = []
    while (more && candidates.length < CANDIDATE_LIMIT) {
      options.signal?.throwIfAborted()
      assertCurrentSession(epoch)
      const query = { group_id: group, entity_type: type ? vocabTypeUri(type) : undefined, q: options.query?.trim() || undefined,
        cursor, limit: CANDIDATE_LIMIT - candidates.length }
      let page: Awaited<ReturnType<typeof searchEntities>>
      try {
        page = await searchEntities(query, client, options.signal)
      } catch (error) {
        options.signal?.throwIfAborted()
        assertCurrentSession(epoch)
        if (!candidates.length) throw error
        return { candidates: await named(candidates), partial: true, loadMore }
      }
      options.signal?.throwIfAborted()
      assertCurrentSession(epoch)
      for (const item of page.entities as Array<(typeof page.entities)[number] & { document_name?: string | null }>) {
        if (item.document_id === options.excludeDocumentId || item.subject_iri === DESCRIPTOR_ID) continue
        const reference = { documentId: item.document_id, entityId: item.subject_iri }
        const key = JSON.stringify(reference)
        if (seen.has(key)) continue
        seen.add(key)
        const candidate: ReuseCandidate = {
          reference, related: [],
          entity: { id: item.subject_iri, types: item.types, properties: item.name ? { name: [{ kind: 'text', value: item.name }] } : {} },
          source: { documentId: item.document_id, title: item.document_name?.trim() ?? '', groupId: group ?? '', public: group ? undefined : true },
        }
        if (!options.accept || options.accept(candidate)) candidates.push(candidate)
      }
      cursor = page.next_cursor ?? undefined
      if (cursor) {
        // A node that repeats a page would loop; the candidates found so far stay, as a partial list.
        if (cursors.has(cursor)) {
          more = false
          return { candidates: await named(candidates), partial: true }
        }
        cursors.add(cursor)
      } else if (group) {
        group = undefined
        cursors.clear()
      } else more = false
    }
    return { candidates: await named(candidates), partial: false, ...(more ? { loadMore } : {}) }
  }
  return loadMore()
}

// Dataset titles and identifier properties are only available in the full documents.
async function searchDocuments(type: string | null, options: SearchOptions): Promise<ReuseSearch> {
  const epoch = refreshContext().epoch
  const needle = options.query?.trim().toLowerCase() ?? ''
  let scope: 'group' | 'public' = options.groupId ? 'group' : 'public'
  let offset = 0
  let exhausted = false
  let finished = false
  let partial = false
  const documents: MetadataDocumentListItem[] = []
  const pending: ReuseCandidate[] = []
  const seen = new Set<string>()
  function current() {
    assertCurrentSession(epoch)
    options.signal?.throwIfAborted()
  }
  async function loadMore(): Promise<ReuseSearch> {
    const candidates: ReuseCandidate[] = []
    while (candidates.length < CANDIDATE_LIMIT) {
      current()
      if (pending.length) {
        candidates.push(pending.shift()!)
        continue
      }
      if (documents.length) {
        const document = documents.shift()!
        if (seen.has(document.document_id) || document.document_id === options.excludeDocumentId
          || document.document_path.startsWith('profiles/')) continue
        if (scope === 'group' && document.group_id !== options.groupId) continue
        if (scope === 'public' && (!document.public || document.group_id === options.groupId)) continue
        seen.add(document.document_id)
        try {
          const crate = await fetchRoCrateRaw(document.document_id, options.signal)
          current()
          if (isRegistry(crate)) continue
          const draft = fromRoCrate(crate)
          const title = displayName(findEntity(draft, rootId(draft))) || document.document_path
          const found = candidatesOf(crate, type, { documentId: document.document_id, title,
            groupId: document.group_id, public: document.public })
          pending.push(...found.filter((candidate) => (!options.accept || options.accept(candidate))
            && (!needle || [displayName(candidate.entity), candidate.entity.id, title,
              ...candidate.entity.types.map(typeLabel),
              ...(candidate.entity.properties.identifier ?? []).map((value) => value.value)]
              .some((value) => value.toLowerCase().includes(needle)))))
        } catch {
          current()
          partial = true
        }
        continue
      }
      if (exhausted) {
        if (scope === 'public') { finished = true; break }
        scope = 'public'
        offset = 0
        exhausted = false
      }
      let page: ListMetadataResponse
      try {
        page = await listCatalogPage({ groupId: scope === 'group' ? options.groupId : undefined,
          offset, limit: CATALOG_PAGE_SIZE, order: 'recent', signal: options.signal })
      } catch (error) {
        current()
        if (!candidates.length) throw error
        partial = true
        return { candidates, partial, loadMore }
      }
      current()
      documents.push(...page.documents)
      exhausted = page.total_returned < page.limit
      const next = page.offset + page.total_returned
      if (!exhausted && next <= offset) throw new Error('Dataset discovery did not advance.')
      offset = next
    }
    current()
    return { candidates, partial, ...(finished ? {} : { loadMore }) }
  }
  return loadMore()
}
