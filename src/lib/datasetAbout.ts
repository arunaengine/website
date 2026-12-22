import { crateGraph, crateRootId, stringProp, typesOf } from '@/lib/dataEntities'
import { unlistedFiles } from '@/lib/bucketLayout'
import { toArray } from '@/lib/contextualEntities'
import { prettifyKey } from '@/lib/cratePresenter'
import { isArunaUserId, readableIri } from '@/lib/identifiers'
import { formatBinary, formatDate, isHttpUrl } from '@/lib/utils'

export interface IdentifierLink {
  text: string
  href?: string
}

export interface AboutFacts {
  published: string
  modified: string
  size: string
  version: string
  /** Files the crate lists or its folders declare; zero means none known, not an empty dataset. */
  files: number
  identifiers: IdentifierLink[]
  /** The DOI link a citation leads with, when the crate gives one. */
  doi?: string
}

/** Root properties the About facts show, so the remaining property list skips them. */
export const ABOUT_KEYS = new Set(['datePublished', 'dateModified', 'contentSize', 'identifier', 'version'])

const DOI = /^(?:doi:|https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/\S+)$/i

function identifierLink(value: unknown, byId: Map<string, Record<string, unknown>>): IdentifierLink | null {
  const target = value && typeof value === 'object' ? byId.get(stringProp(value) ?? '') : undefined
  const raw = (target ? stringProp(target.value) ?? stringProp(target.url) ?? stringProp(target.name) : stringProp(value))?.trim()
  if (!raw) return null
  const doi = raw.match(DOI)?.[1]
  if (doi) return { text: `doi.org/${doi}`, href: `https://doi.org/${doi}` }
  return isHttpUrl(raw) ? { text: raw.replace(/^https?:\/\//, ''), href: raw } : { text: raw }
}

const dateOf = (value: unknown) => {
  const text = stringProp(value) ?? ''
  // Only an ISO date reads as a date; free text stays as written.
  return /^\d{4}-\d{2}-\d{2}/.test(text) && Number.isFinite(Date.parse(text)) ? formatDate(text.length === 10 ? `${text}T12:00:00` : text) : text
}

export function aboutFacts(crate: unknown): AboutFacts {
  const graph = crateGraph(crate)
  const byId = new Map(graph.map((entity) => [String(entity['@id']), entity]))
  const root = byId.get(crateRootId(crate) ?? '')
  const sizeText = stringProp(root?.contentSize)?.trim() ?? ''
  const identifiers = toArray(root?.identifier)
    .map((value) => identifierLink(value, byId))
    .filter((link): link is IdentifierLink => Boolean(link))
  return {
    published: dateOf(root?.datePublished),
    modified: dateOf(root?.dateModified),
    size: sizeText && Number.isFinite(Number(sizeText)) ? formatBinary(Number(sizeText)) : sizeText,
    version: stringProp(root?.version) ?? '',
    files: graph.filter((entity) => typesOf(entity).some((type) => type === 'File' || type.endsWith('MediaObject'))).length + unlistedFiles(crate),
    identifiers,
    doi: identifiers.find((link) => link.href?.startsWith('https://doi.org/'))?.href,
  }
}

export interface CitationParts {
  authors: string[]
  year: string
  title: string
  publisher: string
  link: string
}

/** "Doe, A., Roe, B. (2026). Title. Publisher. https://doi.org/..."; without authors the title leads. */
export function citationText(parts: CitationParts): string {
  const year = parts.year ? `(${parts.year})` : ''
  const head = parts.authors.length ? [[parts.authors.join(', '), year].filter(Boolean).join(' '), parts.title] : [[parts.title.replace(/\.$/, ''), year].filter(Boolean).join(' ')]
  return [...head, parts.publisher, parts.link].filter(Boolean).map((part) => part.replace(/\.$/, '')).join('. ')
}

/**
 * Who the header names: a run's agents, else the root's authors or creators, by entity name.
 * An unnamed Aruna user carries `userId`, so the page can show the user's name instead of the id.
 */
export function bylineOf(crate: unknown, action?: Record<string, unknown>): Array<{ id: string; name: string; userId?: string }> {
  const graph = crateGraph(crate)
  const root = graph.find((entity) => entity['@id'] === crateRootId(crate))
  const source = action ? toArray(action.agent) : toArray(root?.author).length ? toArray(root?.author) : toArray(root?.creator)
  const seen = new Set<string>()
  return source.flatMap((value) => {
    const id = stringProp(value) ?? ''
    if (!id || seen.has(id)) return []
    seen.add(id)
    const entity = graph.find((candidate) => candidate['@id'] === id)
    const name = stringProp(entity?.name) || (value && typeof value === 'object' ? '' : id)
    const userId = stringProp(entity?.name) ? undefined : [stringProp(entity?.identifier), id.replace(/^#agent-/, '')].find(isArunaUserId)
    return [{ id, name: name || readableIri(id), ...(userId ? { userId } : {}) }]
  })
}

/** The crate's entities that point at one id, with the property that does it. */
export function referencesTo(crate: unknown, id: string): Array<{ id: string; name: string; property: string }> {
  const out: Array<{ id: string; name: string; property: string }> = []
  for (const entity of crateGraph(crate)) {
    const from = String(entity['@id'])
    if (from === id || from === 'ro-crate-metadata.json') continue
    for (const [key, value] of Object.entries(entity)) {
      if (key.startsWith('@')) continue
      if (toArray(value).some((entry) => entry && typeof entry === 'object' && stringProp(entry) === id)) {
        out.push({ id: from, name: stringProp(entity.name) || readableIri(from), property: prettifyKey(key) })
      }
    }
  }
  return out
}
