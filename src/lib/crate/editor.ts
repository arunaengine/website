// The dataset editor's working model: one flat list of entities, each with a
// type list and property values the UI can edit one row at a time. It is the
// only thing the editor page reads or writes; the RO-Crate JSON-LD is produced
// on the way out and parsed on the way in, keeping whatever this model cannot
// express verbatim.

import { crateTypeOf } from '@/lib/crateType'
import { rorOf } from '@/lib/identifiers'
import { slugify, uniqueId } from '@/lib/profiles/emit'
import { entityTypeWords } from '@/lib/profiles/entityTypes'
import { isAbsoluteUri, isRecord, normalizeTypeUri, SCHEMA_ORG, termNameFromUri } from '@/lib/profiles/uri'
import { datatypeKind, type VocabIndex, type VocabTerm } from '@/lib/profiles/vocabulary'
import { primaryEntityInput } from '@/lib/profiles/sources'
import { validateRequiredInstances } from '@/lib/profiles/validate'
import type { ProfilePropertyRule } from '@/lib/profiles/types'
import { isHttpUrl } from '@/lib/utils'
import { classifyRoCrateSpecIri } from '@/lib/rocrateVersions'
import { orphanedDataEntities } from './orphans'
import { contextIri, contextVersion, DEFAULT_CRATE_VERSION, normalizeContext, specIri } from './version'

export { DATA_TYPES, isDataType } from './orphans'

export const ROOT_ID = './'
export const DESCRIPTOR_ID = 'ro-crate-metadata.json'
const LONG_TEXT = 100

export type DraftValueKind =
  | 'text'
  | 'longtext'
  | 'number'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'url'
  | 'reference'

export interface DraftValue {
  kind: DraftValueKind
  value: string
  /** A URL a profile asks for as a link, so it is written as a reference. */
  link?: boolean
}

export interface DraftEntity {
  id: string
  types: string[]
  properties: Record<string, DraftValue[]>
  /** Values no row can express (nested objects, mixed lists), kept verbatim. */
  extra?: Record<string, unknown>
}

export interface CrateDraft {
  entities: DraftEntity[]
  visibility: 'group' | 'public'
  groupId?: string
  path?: string
  /** The node's id for a stored dataset; the node mints it when it is created. */
  documentId?: string
  /** The imported crate's @context and descriptor entity, preserved on save. */
  context?: unknown
  descriptor?: Record<string, unknown>
}

export interface RemovedReference {
  entityId: string
  property: string
}

export type IssueSeverity = 'error' | 'warning'

export interface LiveIssue {
  key: string
  severity: IssueSeverity
  message: string
  entityId: string
  property?: string
}

function values(value: unknown): unknown[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

/** The values of a property no row can show, kept from the crate as it was read. */
export function keptValues(entity: DraftEntity | undefined, property: string): unknown[] {
  return values(entity?.extra?.[property])
}

function idOf(value: unknown): string {
  if (typeof value === 'string') return value
  return isRecord(value) && typeof value['@id'] === 'string' ? value['@id'] : ''
}

export function rootId(draft: CrateDraft): string {
  return draft.entities[0]?.id ?? ROOT_ID
}

export function rootEntity(draft: CrateDraft): DraftEntity | undefined {
  return draft.entities[0]
}

/** Whether the dataset is the record of a run, by the run profile its root declares. */
export function isRunRecord(draft: CrateDraft): boolean {
  const conformsToIds = rootEntity(draft)?.properties.conformsTo?.map((entry) => entry.value)
  return crateTypeOf({ type: '', conformsToIds }).endsWith('-run')
}

export function findEntity(draft: CrateDraft, id: string): DraftEntity | undefined {
  return draft.entities.find((entity) => entity.id === id)
}

/** The first text of a property, also of a value with a language, which has no row. */
function firstText(entity: DraftEntity | undefined, property: string): string {
  const typed = entity?.properties[property]?.[0]?.value.trim()
  if (typed) return typed
  const kept = keptValues(entity, property).map((value) => (isRecord(value) ? value['@value'] : value))
  return kept.find((value): value is string => typeof value === 'string' && Boolean(value.trim()))?.trim() ?? ''
}

/** Name, else a given/family name pair, else the raw identifier; a dataset without a name says so. */
export function displayName(entity: DraftEntity | undefined): string {
  if (!entity) return ''
  const first = (property: string) => firstText(entity, property)
  const name = first('name')
  if (name) return name
  const person = [first('givenName'), first('familyName')].filter(Boolean).join(' ')
  return person || (entity.id === './' ? 'Unnamed dataset' : entity.id)
}

/** The name someone gave, without the identifier fallback of displayName. */
export function entityName(entity: DraftEntity | undefined): string {
  return firstText(entity, 'name')
}

/** The form names are compared in: trimmed, casefolded, one space between words. */
export function normalizedName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** The bare ROR id an entity carries, in its identifier or as its own id. */
export function entityRor(entity: DraftEntity): string | undefined {
  const carried = [entity.id, ...(entity.properties.identifier ?? []).map((value) => value.value)]
  for (const value of carried) {
    const id = rorOf(value)
    if (id) return id
  }
  return undefined
}

/**
 * An entity already in the draft that stands for the same thing: same type, and
 * either the same normalized name or the same ror.org id. No fuzzy scoring.
 */
export function findSimilarEntity(
  draft: CrateDraft,
  type: string,
  name: string,
): DraftEntity | undefined {
  const wanted = normalizedName(name)
  if (!wanted) return undefined
  const label = typeLabel(type)
  const ror = rorOf(name.trim())
  return draft.entities.find((entity) => {
    if (!entity.types.some((candidate) => typeLabel(candidate) === label)) return false
    if (ror && entityRor(entity) === ror) return true
    return normalizedName(entityName(entity)) === wanted
  })
}

export function typeLabel(type: string): string {
  return termNameFromUri(type)
}

// ContainerImage and the like fall back to their words, "Container image".
const TYPE_NAMES: Readonly<Record<string, string>> = {
  IndividualProduct: 'Instrument',
  CreateAction: 'Run',
  SoftwareApplication: 'Software',
  SoftwareSourceCode: 'Source code',
  ComputerLanguage: 'Programming language',
  DefinedTerm: 'Term',
  PropertyValue: 'Value',
  GeoCoordinates: 'Coordinates',
  ContactPoint: 'Contact',
  MediaObject: 'File',
  CreativeWork: 'Creative work',
  ScholarlyArticle: 'Article',
  ComputationalWorkflow: 'Workflow',
  HowTo: 'How-to',
}

/** The plain name a type is shown by; typeLabel stays the schema name. */
export function typeName(type: string): string {
  const label = typeLabel(type)
  return TYPE_NAMES[label] ?? entityTypeWords(type)
}

// RO-Crate names a data entity File; schema.org calls the same thing a
// MediaObject, which is where its properties are declared.
const TYPE_ALIASES: Readonly<Record<string, string>> = { File: 'MediaObject' }

/** The vocabulary URI a crate type stands for. */
export function vocabTypeUri(type: string): string {
  const name = typeLabel(type)
  return normalizeTypeUri(TYPE_ALIASES[name] ?? type)
}

export function vocabTypes(entity: DraftEntity): string[] {
  return entity.types.map(vocabTypeUri)
}

/** The types offered first when adding an entity. */
export const CURATED_TYPES = [
  'Person',
  'Organization',
  'File',
  'Dataset',
  'Place',
  'ScholarlyArticle',
  'CreativeWork',
  'ContactPoint',
  'SoftwareSourceCode',
  'Event',
  'DefinedTerm',
]

const ID_HINTS: Readonly<Record<string, string>> = {
  Person: 'An ORCID identifies a person best, e.g. https://orcid.org/0000-0002-1825-0097.',
  Organization: 'A ROR id identifies an organization best, e.g. https://ror.org/03yrm5c26.',
  ScholarlyArticle: 'A DOI identifies a publication best, e.g. https://doi.org/10.1000/xyz123.',
  CreativeWork: 'A DOI identifies a published work best, e.g. https://doi.org/10.1000/xyz123.',
  Dataset: 'A DOI or the dataset URL identifies it best.',
  Place: 'A GeoNames URL identifies a place best, e.g. https://sws.geonames.org/2921044/.',
  ContactPoint: 'An email address works well here, e.g. mailto:team@example.org.',
}

/** What makes a good identifier for this type, shown while creating one. */
export function idHint(type: string): string {
  return ID_HINTS[typeLabel(type)]
    ?? 'Keep the generated identifier, or use a URL that identifies this thing.'
}

/** The ids the root lists under hasPart: the crate's data entities. */
export function partIds(draft: CrateDraft): Set<string> {
  const root = rootEntity(draft)
  return new Set((root?.properties.hasPart ?? []).map((value) => value.value))
}

/** Root properties the dedicated form owns; the row list leaves them out. */
export const ROOT_FORM_PROPERTIES = [
  'name',
  'description',
  'datePublished',
  'license',
  'keywords',
  'conformsTo',
]

/** The entity type a root form value is promoted to for "More details". */
export const PROMOTED_TYPES: Readonly<Record<string, string>> = {
  license: 'CreativeWork',
}

export const LICENSE_PRESETS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'https://creativecommons.org/licenses/by/4.0/', label: 'CC BY 4.0' },
  { value: 'https://creativecommons.org/licenses/by-sa/4.0/', label: 'CC BY-SA 4.0' },
  { value: 'https://creativecommons.org/publicdomain/zero/1.0/', label: 'CC0 1.0' },
  { value: 'https://spdx.org/licenses/MIT.html', label: 'MIT' },
  { value: 'https://www.apache.org/licenses/LICENSE-2.0', label: 'Apache 2.0' },
]

/** Well-known values a property's editor offers beside its free input. */
export const VALUE_PRESETS: Readonly<Record<string, ReadonlyArray<{ value: string; label: string }>>> = {
  license: LICENSE_PRESETS,
}

/** One entry of a type list: a crate type name or class IRI with its label. */
export interface TypeOption {
  type: string
  label: string
  description?: string
}

export type EntityGroup = 'root' | 'data' | 'contextual'

export function entityGroup(draft: CrateDraft, entity: DraftEntity, parts = partIds(draft)): EntityGroup {
  if (entity.id === rootId(draft)) return 'root'
  return parts.has(entity.id) ? 'data' : 'contextual'
}

/** Root first, then the data entities, then everything else. */
export function orderedEntities(draft: CrateDraft): DraftEntity[] {
  const parts = partIds(draft)
  const rank = (entity: DraftEntity) => {
    const group = entityGroup(draft, entity, parts)
    return group === 'root' ? 0 : group === 'data' ? 1 : 2
  }
  return [...draft.entities].sort((a, b) => rank(a) - rank(b))
}

export function autoId(name: string, used: Iterable<string>): string {
  const taken = new Set(used)
  return uniqueId(`#${slugify(name) || 'entity'}`, taken)
}

// ---------------------------------------------------------------------------
// Value kinds
// ---------------------------------------------------------------------------

const KIND_BY_DATATYPE: Readonly<Record<string, DraftValueKind>> = {
  text: 'text',
  longtext: 'longtext',
  number: 'number',
  integer: 'number',
  boolean: 'boolean',
  date: 'date',
  datetime: 'datetime',
  url: 'url',
  email: 'text',
}

/** The property term behind a crate key, which may be a name, CURIE or URI. */
export function propertyTerm(vocab: VocabIndex | null, key: string): VocabTerm | undefined {
  if (!vocab) return undefined
  return vocab.property(key) ?? vocab.propertyNamed(key)
}

/**
 * What a row calls its property: the profile's own label, else the
 * vocabulary's, else the key. A rule label that only repeats the key is the
 * parser's fallback, not a configured name, so the vocabulary still speaks.
 */
/** Everyday names of properties whose vocabulary label only experts know. */
const PLAIN_LABELS: Record<string, string> = { hasPart: 'Files' }

export function propertyLabel(vocab: VocabIndex | null, key: string, rule?: ProfilePropertyRule | null): string {
  const own = rule?.label?.trim() ?? ''
  if (own && own !== key) return own
  return PLAIN_LABELS[key] ?? (propertyTerm(vocab, key)?.label?.trim() || key)
}

/** The value kinds a property accepts, from its range; text when unknown. */
export function valueKindsFor(vocab: VocabIndex | null, key: string): DraftValueKind[] {
  const term = propertyTerm(vocab, key)
  const kinds: DraftValueKind[] = []
  for (const target of term?.targets ?? []) {
    const datatype = datatypeKind(target)
    const kind = datatype ? KIND_BY_DATATYPE[datatype] : 'reference'
    if (kind && !kinds.includes(kind)) kinds.push(kind)
  }
  if (kinds.length) return kinds
  const bare = term?.kind ? KIND_BY_DATATYPE[term.kind] : undefined
  return [bare ?? (term?.kind === 'entity' ? 'reference' : 'text')]
}

/** The kinds a row may offer: an unknown range still allows text and a link. */
export function allowedKinds(vocab: VocabIndex | null, key: string): DraftValueKind[] {
  const kinds = valueKindsFor(vocab, key)
  if (propertyTerm(vocab, key)?.targets?.length) return kinds
  return [...new Set<DraftValueKind>([...kinds, 'text', 'reference'])]
}

/** Reference properties of `sourceTypes` whose range accepts `targetTypes`. */
export function linkProperties(
  vocab: VocabIndex | null,
  sourceTypes: string[],
  targetTypes: string[],
): VocabTerm[] {
  if (!vocab || !targetTypes.length) return []
  const wanted = new Set(targetTypes.map(vocabTypeUri))
  return vocab
    .propertiesForTypes(sourceTypes.map(vocabTypeUri))
    .filter((term) => vocab.classesInRange(term.targets).some((klass) => wanted.has(klass.uri)))
}

export const VALUE_KIND_LABELS: Readonly<Record<DraftValueKind, string>> = {
  text: 'Text',
  longtext: 'Long text',
  number: 'Number',
  boolean: 'Yes or no',
  date: 'Date',
  datetime: 'Date and time',
  url: 'URL',
  reference: 'Reference',
}

export function defaultValue(kind: DraftValueKind): DraftValue {
  return { kind, value: kind === 'boolean' ? 'false' : '' }
}

/** What a plain string looks like: a date, a URL, or short or long text. */
export function textKind(value: string): DraftValueKind {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'date'
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return 'datetime'
  if (/^https?:\/\//.test(value)) return 'url'
  return value.length > LONG_TEXT ? 'longtext' : 'text'
}

function valueFrom(raw: unknown): DraftValue | undefined {
  if (typeof raw === 'string') return { kind: textKind(raw), value: raw }
  if (typeof raw === 'number') return { kind: 'number', value: String(raw) }
  if (typeof raw === 'boolean') return { kind: 'boolean', value: String(raw) }
  if (isRecord(raw) && typeof raw['@id'] === 'string' && Object.keys(raw).length === 1) {
    return { kind: 'reference', value: raw['@id'] }
  }
  return undefined
}

/** The rows a JSON-LD value stands for; undefined when no row can express it. */
export function draftValues(raw: unknown): DraftValue[] | undefined {
  const list = values(raw).map(valueFrom)
  if (!list.length || !list.every(Boolean)) return undefined
  return dedupeReferences(list as DraftValue[])
}

/** A crate may name the same target twice; the first occurrence wins. */
function dedupeReferences(list: DraftValue[]): DraftValue[] {
  const seen = new Set<string>()
  return list.filter((value) => {
    if (value.kind !== 'reference') return true
    if (seen.has(value.value)) return false
    seen.add(value.value)
    return true
  })
}

/** Whether a value is written as a reference: one by kind, or a web address asked for as a link. */
export function pointsAway(value: DraftValue): boolean {
  return value.kind === 'reference' || Boolean(value.link && isHttpUrl(value.value) && !/\s/.test(value.value.trim()))
}

function jsonFrom(value: DraftValue): unknown {
  if (pointsAway(value)) return { '@id': value.link ? value.value.trim() : value.value }
  if (value.kind === 'boolean') return value.value === 'true'
  if (value.kind === 'number') {
    const parsed = Number(value.value)
    return value.value.trim() && Number.isFinite(parsed) ? parsed : value.value
  }
  return value.value
}

// ---------------------------------------------------------------------------
// Draft edits (pure: every function answers a new draft)
// ---------------------------------------------------------------------------

function withEntities(draft: CrateDraft, entities: DraftEntity[]): CrateDraft {
  return { ...draft, entities }
}

function mapEntity(draft: CrateDraft, id: string, change: (entity: DraftEntity) => DraftEntity): CrateDraft {
  return withEntities(draft, draft.entities.map((entity) => (entity.id === id ? change(entity) : entity)))
}

export function newDraft(options: Partial<CrateDraft> = {}): CrateDraft {
  const today = new Date().toISOString().slice(0, 10)
  return {
    entities: [{
      id: ROOT_ID,
      types: ['Dataset'],
      properties: {
        name: [defaultValue('text')],
        description: [defaultValue('longtext')],
        datePublished: [{ kind: 'date', value: today }],
        license: [defaultValue('url')],
      },
    }],
    visibility: 'group',
    ...options,
  }
}

export function addEntity(
  draft: CrateDraft,
  options: { type: string; name?: string; id?: string; properties?: Record<string, DraftValue[]> },
): { draft: CrateDraft; entity: DraftEntity } {
  const name = options.name?.trim() ?? ''
  const id = options.id?.trim() || autoId(name || typeLabel(options.type), draft.entities.map((entity) => entity.id))
  const entity: DraftEntity = {
    id,
    types: [isAbsoluteUri(options.type) ? options.type : typeLabel(options.type)],
    properties: {
      ...(name ? { name: [{ kind: 'text' as const, value: name }] } : {}),
      ...options.properties,
    },
  }
  const existing = findEntity(draft, id)
  if (existing) return { draft, entity: existing }
  return { draft: withEntities(draft, [...draft.entities, entity]), entity }
}

/** Drops an entity and every reference to it, reporting what pointed at it. */
export function removeEntity(
  draft: CrateDraft,
  id: string,
): { draft: CrateDraft; removed: RemovedReference[] } {
  const removed: RemovedReference[] = []
  const entities: DraftEntity[] = []
  for (const entity of draft.entities) {
    if (entity.id === id) continue
    const properties: Record<string, DraftValue[]> = {}
    for (const [property, list] of Object.entries(entity.properties)) {
      const kept = list.filter((value) => !(value.kind === 'reference' && value.value === id))
      if (kept.length !== list.length) removed.push({ entityId: entity.id, property })
      if (kept.length) properties[property] = kept
    }
    entities.push({ ...entity, properties })
  }
  return { draft: withEntities(draft, entities), removed }
}

/** Renames an entity, rewriting every reference that pointed at the old id. */
export function renameEntity(draft: CrateDraft, id: string, nextId: string): CrateDraft {
  const target = nextId.trim()
  if (!target || target === id || findEntity(draft, target)) return draft
  const entities = draft.entities.map((entity) => ({
    ...entity,
    id: entity.id === id ? target : entity.id,
    properties: Object.fromEntries(Object.entries(entity.properties).map(([property, list]) => [
      property,
      list.map((value) => (value.kind === 'reference' && value.value === id ? { ...value, value: target } : value)),
    ])),
  }))
  return withEntities(draft, entities)
}

export function setTypes(draft: CrateDraft, id: string, types: string[]): CrateDraft {
  const unique = [...new Set(types.map((type) => isAbsoluteUri(type) ? type : typeLabel(type)).filter(Boolean))]
  if (!unique.length) return draft
  return mapEntity(draft, id, (entity) => ({ ...entity, types: unique }))
}

export function setProperty(
  draft: CrateDraft,
  id: string,
  property: string,
  list: DraftValue[],
): CrateDraft {
  return mapEntity(draft, id, (entity) => {
    const properties = { ...entity.properties }
    if (list.length) properties[property] = list
    else delete properties[property]
    return { ...entity, properties }
  })
}

export function addValue(draft: CrateDraft, id: string, property: string, value: DraftValue): CrateDraft {
  const entity = findEntity(draft, id)
  return setProperty(draft, id, property, [...(entity?.properties[property] ?? []), value])
}

/** Removing the last value of a property drops the property itself. */
export function removeValue(draft: CrateDraft, id: string, property: string, index: number): CrateDraft {
  const list = findEntity(draft, id)?.properties[property] ?? []
  return setProperty(draft, id, property, list.filter((_, position) => position !== index))
}

export function updateValue(
  draft: CrateDraft,
  id: string,
  property: string,
  index: number,
  value: string,
): CrateDraft {
  const list = findEntity(draft, id)?.properties[property] ?? []
  return setProperty(draft, id, property, list.map((entry, position) =>
    (position === index ? { ...entry, value } : entry)))
}

export function changeKind(
  draft: CrateDraft,
  id: string,
  property: string,
  index: number,
  kind: DraftValueKind,
): CrateDraft {
  const list = findEntity(draft, id)?.properties[property] ?? []
  return setProperty(draft, id, property, list.map((entry, position) =>
    (position === index ? { kind, value: entry.value } : entry)))
}

/** A reference to a URL outside the crate, which "More details" may describe. */
export function isExternalReference(draft: CrateDraft, value: DraftValue): boolean {
  const text = value.value.trim()
  return value.kind === 'reference' && isAbsoluteUri(text) && !findEntity(draft, text)
}

/**
 * Turns one literal value into a linked entity of `type`: a URL becomes the
 * entity's identifier, a preset keeps its label as the name, plain text becomes
 * the name, and an email address becomes a mailto contact.
 */
export function promoteValue(
  draft: CrateDraft,
  entityId: string,
  property: string,
  index: number,
  type: string,
): { draft: CrateDraft; entity: DraftEntity } | undefined {
  const value = findEntity(draft, entityId)?.properties[property]?.[index]
  const text = value?.value.trim() ?? ''
  if (!value || !text) return undefined
  if (value.kind === 'reference' && !isExternalReference(draft, value)) return undefined
  const preset = VALUE_PRESETS[property]?.find((candidate) => candidate.value === text)
  const email = !isAbsoluteUri(text) && /^[^\s@]+@[^\s@]+$/.test(text) ? text : ''
  const url = isAbsoluteUri(text) ? text : ''
  const name = preset?.label ?? (url ? '' : email ? '' : text)
  const properties: Record<string, DraftValue[]> = {
    ...(name ? { name: [{ kind: 'text', value: name }] } : {}),
    ...(url && !preset ? { url: [{ kind: 'url', value: url }] } : {}),
    ...(email ? { email: [{ kind: 'text', value: email }] } : {}),
  }
  const id = url || (email ? `mailto:${email}` : '')
  const created = addEntity(draft, { type, ...(id ? { id } : { name }), properties })
  return {
    draft: updateReference(created.draft, entityId, property, index, created.entity.id),
    entity: created.entity,
  }
}

function updateReference(draft: CrateDraft, id: string, property: string, index: number, target: string): CrateDraft {
  const list = findEntity(draft, id)?.properties[property] ?? []
  return setProperty(draft, id, property, list.map((entry, position) =>
    (position === index ? { kind: 'reference' as const, value: target } : entry)))
}

export interface ReferenceUse {
  entityId: string
  property: string
  index: number
}

/** Every place in the draft that points at this entity. */
export function referencesTo(draft: CrateDraft, id: string): ReferenceUse[] {
  const uses: ReferenceUse[] = []
  for (const entity of draft.entities) {
    for (const [property, list] of Object.entries(entity.properties)) {
      for (const [index, value] of list.entries()) {
        if (value.kind === 'reference' && value.value === id) uses.push({ entityId: entity.id, property, index })
      }
    }
  }
  return uses
}

// ---------------------------------------------------------------------------
// RO-Crate conversion
// ---------------------------------------------------------------------------

export function toRoCrate(draft: CrateDraft): Record<string, unknown> {
  const context = draft.context ?? contextIri(DEFAULT_CRATE_VERSION)
  const { conformsTo: extraConforms, ...descriptor } = draft.descriptor ?? {}
  const spec = { '@id': specIri(contextVersion(context)) }
  const kept = values(extraConforms)
  const graph: Record<string, unknown>[] = [{
    '@id': DESCRIPTOR_ID,
    '@type': 'CreativeWork',
    conformsTo: kept.length ? [spec, ...kept] : spec,
    about: { '@id': rootId(draft) },
    ...descriptor,
  }]
  for (const entity of draft.entities) {
    const node: Record<string, unknown> = {
      '@id': entity.id,
      '@type': entity.types.length === 1 ? entity.types[0] : entity.types,
    }
    for (const [property, list] of Object.entries(entity.properties)) {
      // An empty row is a prompt in the editor, not a value in the crate.
      const filled = list.filter((value) => value.kind === 'boolean' || value.value.trim())
      if (!filled.length) continue
      // The node takes one publication date of the dataset, so a typed one replaces the kept one.
      const single = property === 'datePublished' && entity.id === rootId(draft)
      const encoded = [...(single ? [] : keptValues(entity, property)), ...filled.map(jsonFrom)]
      node[property] = encoded.length === 1 ? encoded[0] : encoded
    }
    for (const [property, value] of Object.entries(entity.extra ?? {})) node[property] ??= value
    graph.push(node)
  }
  return { '@context': context, '@graph': graph }
}

export function fromRoCrate(
  crateValue: unknown,
  options: Partial<Pick<CrateDraft, 'groupId' | 'path' | 'visibility'>> = {},
): CrateDraft {
  const crate = isRecord(crateValue) ? crateValue : {}
  const graph = values(crate['@graph']).filter(isRecord)
  const descriptorNode = graph.find((node) => node['@id'] === DESCRIPTOR_ID)
  const root = idOf(descriptorNode?.about) || ROOT_ID
  const entities: DraftEntity[] = []
  for (const node of graph) {
    const id = typeof node['@id'] === 'string' ? node['@id'] : ''
    if (!id || id === DESCRIPTOR_ID) continue
    const types = values(node['@type']).map(String).filter(Boolean)
    const properties: Record<string, DraftValue[]> = {}
    const extra: Record<string, unknown> = {}
    for (const [property, raw] of Object.entries(node)) {
      if (property === '@id' || property === '@type') continue
      const list = raw === undefined ? undefined : draftValues(raw)
      if (list) properties[property] = list
      else extra[property] = raw
    }
    entities.push({
      id,
      types: types.length ? types : ['Thing'],
      properties,
      ...(Object.keys(extra).length ? { extra } : {}),
    })
  }
  const rootIndex = entities.findIndex((entity) => entity.id === root)
  if (rootIndex > 0) entities.unshift(...entities.splice(rootIndex, 1))
  const { ['@id']: _id, ['@type']: _type, conformsTo, about: _about, ...descriptor } = descriptorNode ?? {}
  const extraConforms = values(conformsTo).filter((entry) => classifyRoCrateSpecIri(idOf(entry)).kind === 'non-spec')
  if (extraConforms.length) descriptor.conformsTo = extraConforms
  return {
    entities: entities.length ? entities : newDraft().entities,
    visibility: options.visibility ?? 'group',
    ...(options.groupId ? { groupId: options.groupId } : {}),
    ...(options.path ? { path: options.path } : {}),
    ...(crate['@context'] === undefined ? {} : { context: normalizeContext(crate['@context']) }),
    ...(Object.keys(descriptor).length ? { descriptor } : {}),
  }
}

// ---------------------------------------------------------------------------
// Advisory issues
// ---------------------------------------------------------------------------

// The node rejects a crate without name, description or datePublished; a
// missing license only reads badly.
const ROOT_EXPECTED: Array<{ property: string; message: string; severity: IssueSeverity }> = [
  { property: 'name', message: 'The dataset needs a name.', severity: 'error' },
  { property: 'description', message: 'Describe what the dataset contains.', severity: 'error' },
  { property: 'license', message: 'State a license so others know the terms of reuse.', severity: 'warning' },
  { property: 'datePublished', message: 'Add the date the dataset was published.', severity: 'error' },
]

function filled(entity: DraftEntity | undefined, property: string): boolean {
  return Boolean(entity?.properties[property]?.some((value) => value.value.trim())) || keptValues(entity, property).length > 0
}

/** The keys that can hold the property of a rule: its own name, its address, and the name schema.org has for it. */
function ruleKeys(rule: ProfilePropertyRule): string[] {
  const uri = rule.propertyUri.replace(/^https:\/\/schema\.org\//, SCHEMA_ORG)
  return [rule.valueName, rule.propertyUri, ...(uri.startsWith(SCHEMA_ORG) ? [termNameFromUri(uri)] : [])]
}

/** The rules a profile puts on one entity type, by how strongly it asks. */
export interface ProfileShape {
  /** What the profile calls an entity of this type, e.g. "Run action". */
  label: string
  required: ProfilePropertyRule[]
  recommended: ProfilePropertyRule[]
  optional: ProfilePropertyRule[]
}

/** What a selected profile asks of the draft, checked as suggestions. */
export interface ProfileExpectation {
  name: string
  /** The rules on the dataset itself. */
  root: ProfileShape
  /** The rules on every other described type, by type label. */
  shapes: Record<string, ProfileShape>
  types: string[]
  /** List rules naming the entries their property must contain, e.g. hasPart. */
  contents: ProfilePropertyRule[]
}

/** The rules a profile puts on one entity of the draft, root or contextual. */
export function profileShape(
  draft: CrateDraft,
  entity: DraftEntity,
  profile: ProfileExpectation | null,
  parts = partIds(draft),
): ProfileShape | undefined {
  if (!profile) return undefined
  if (entity.id === rootId(draft)) return profile.root
  // A folder is described where it was picked, not by a root shape. A file has the rules of MediaObject.
  const types = parts.has(entity.id) ? entity.types.filter((type) => typeLabel(type) !== 'Dataset') : entity.types
  return types.map((type) => profile.shapes[typeLabel(type)] ?? profile.shapes[typeLabel(vocabTypeUri(type))]).find(Boolean)
}

/** The rule one shape holds for a property, whatever its obligation. */
export function shapeRule(
  shape: ProfileShape | undefined | null,
  property: string,
): ProfilePropertyRule | undefined {
  if (!shape) return undefined
  return [...shape.required, ...shape.recommended, ...shape.optional]
    .find((rule) => rule.valueName === property)
}

function ruleMessage(
  profile: ProfileExpectation,
  shape: ProfileShape,
  rule: ProfilePropertyRule,
  severity: IssueSeverity,
  isRoot: boolean,
): string {
  const verb = severity === 'error' ? 'requires' : 'recommends'
  return `${profile.name} ${verb} ${rule.label}${isRoot ? '' : ` on the ${shape.label.toLowerCase()}`}.`
}

/** A profile that requires what the dataset form only advises speaks for it. */
function overridesForm(profile: ProfileExpectation, property: string): boolean {
  const form = ROOT_EXPECTED.find((expected) => expected.property === property)
  return form?.severity === 'warning'
    && profile.root.required.some((rule) => rule.valueName === property)
}

/** What the profile misses on each entity: MUST blocks, SHOULD advises. */
function shapeIssues(
  draft: CrateDraft,
  profile: ProfileExpectation,
  shapes: Map<string, ProfileShape | undefined>,
): LiveIssue[] {
  const issues: LiveIssue[] = []
  for (const entity of draft.entities) {
    const shape = shapes.get(entity.id)
    if (!shape) continue
    const isRoot = entity.id === rootId(draft)
    const wanted: Array<[ProfilePropertyRule[], IssueSeverity]> = [
      [shape.required, 'error'],
      [shape.recommended, 'warning'],
    ]
    for (const [rules, severity] of wanted) {
      for (const rule of rules) {
        if (ruleKeys(rule).some((key) => filled(entity, key))) continue
        // The dataset's own form already names these, unless the profile asks harder.
        if (isRoot
          && ROOT_EXPECTED.some((expected) => expected.property === rule.valueName)
          && !overridesForm(profile, rule.valueName)) continue
        issues.push({
          key: `profile:${entity.id}:${rule.valueName}`,
          severity,
          message: ruleMessage(profile, shape, rule, severity, isRoot),
          entityId: entity.id,
          property: rule.valueName,
        })
      }
    }
    for (const rule of [...shape.required, ...shape.recommended, ...shape.optional]) {
      if (!NUMERIC_KINDS.has(rule.kind)) continue
      const rows = entity.properties[rule.valueName] ?? []
      if (!rows.some((value) => value.kind !== 'reference' && value.value.trim() && !numeric(value.value, rule.kind))) continue
      issues.push({
        key: `profile:number:${entity.id}:${rule.valueName}`,
        severity: 'error',
        message: `${rule.label} on ${displayName(entity)} must be a ${rule.kind === 'integer' ? 'whole number' : 'number'}.`,
        entityId: entity.id,
        property: rule.valueName,
      })
    }
  }
  return issues
}

const NUMERIC_KINDS: ReadonlySet<string> = new Set(['number', 'integer'])

/** Whether a value reads as a finite number, or a whole one for an integer rule. */
function numeric(value: string, kind = 'number'): boolean {
  const text = value.trim()
  if (!text || !Number.isFinite(Number(text))) return false
  return kind !== 'integer' || Number.isInteger(Number(text))
}

/** Whether a rule takes a link outside the dataset, which is typed as a URL. */
export function linksOutside(rule: ProfilePropertyRule | null | undefined): boolean {
  return rule?.kind === 'entity' && primaryEntityInput(rule.entitySources) === 'existing-external'
}

/** The literal kind a property is meant to hold: the profile's rule first, else the vocabulary. */
function literalKind(vocab: VocabIndex | null, shape: ProfileShape | undefined, property: string, typed: ProfileShape[]): 'number' | 'text' | 'url' | undefined {
  const rule = shapeRule(shape, property)
  if (rule) {
    if (NUMERIC_KINDS.has(rule.kind)) return 'number'
    if (linksOutside(rule)) return 'url'
    return rule.kind === 'text' || rule.kind === 'longtext' ? 'text' : undefined
  }
  const term = propertyTerm(vocab, property)
  // A version is a name made of digits: 3.10 follows 3.9, although the vocabulary calls it a number.
  if (term?.name === 'version' && !typed.some((entry) => NUMERIC_KINDS.has(shapeRule(entry, property)?.kind ?? ''))) return 'text'
  return term?.kind && NUMERIC_KINDS.has(term.kind) ? 'number' : undefined
}

// Re-types rows that read the same either way: a coordinate imported as the
// text "50.6" becomes a number where the profile or vocabulary expects one, and
// a number becomes text where text is asked for. The rest is reported.
export function alignValueKinds(
  draft: CrateDraft,
  vocab: VocabIndex | null,
  profile: ProfileExpectation | null,
): CrateDraft {
  const parts = partIds(draft)
  let changed = false
  const entities = draft.entities.map((entity) => {
    const shape = profileShape(draft, entity, profile, parts)
    // A linked file has no shape here, yet the node checks it by the rules of its type; those of a
    // Dataset are meant for the root.
    const typed = entity.types.filter((type) => typeLabel(type) !== 'Dataset')
      .flatMap((type) => profile?.shapes[typeLabel(vocabTypeUri(type))] ?? [])
    let touched = false
    const properties = { ...entity.properties }
    for (const [property, list] of Object.entries(properties)) {
      const expected = literalKind(vocab, shape, property, typed)
      if (!expected) continue
      const next = list.map((value) => {
        // Only a profile's own rule may cost digits: "007" would be written as 7.
        const exact = String(Number(value.value)) === value.value.trim() || shapeRule(shape, property)
        if (expected === 'number' && value.kind === 'text' && numeric(value.value) && exact) return { ...value, kind: 'number' as const }
        if (expected === 'url' && !value.link && (value.kind === 'url' || (isExternalReference(draft, value) && textKind(value.value) === 'url'))) {
          return { kind: 'url' as const, value: value.value, link: true }
        }
        if (expected === 'text' && value.kind === 'number') return { ...value, kind: 'text' as const }
        return value
      })
      if (next.every((value, index) => value === list[index])) continue
      properties[property] = next
      touched = true
    }
    if (touched) changed = true
    return touched ? { ...entity, properties } : entity
  })
  return changed ? withEntities(draft, entities) : draft
}

/** The rows of one property as the profile validator reads them. */
function ruleEntries(draft: CrateDraft, property: string): Array<{ id: string; name?: string }> {
  return (rootEntity(draft)?.properties[property] ?? [])
    .filter((value) => value.value.trim())
    .map((value) => ({ id: value.value, name: entityName(findEntity(draft, value.value)) || undefined }))
}

/** Everything the editor can say about a draft on its own, all advisory. */
export function liveIssues(
  draft: CrateDraft,
  vocab: VocabIndex | null = null,
  profile: ProfileExpectation | null = null,
): LiveIssue[] {
  const issues: LiveIssue[] = []
  const root = rootEntity(draft)
  const ids = new Set(draft.entities.map((entity) => entity.id))
  const parts = partIds(draft)
  const shapes = new Map(draft.entities.map((entity) =>
    [entity.id, profileShape(draft, entity, profile, parts)] as const))

  for (const expected of ROOT_EXPECTED) {
    if (filled(root, expected.property)) continue
    if (profile && overridesForm(profile, expected.property)) continue
    issues.push({
      key: `root:${expected.property}`,
      severity: expected.severity,
      message: expected.message,
      entityId: rootId(draft),
      property: expected.property,
    })
  }

  for (const entity of draft.entities) {
    const isRoot = entity.id === rootId(draft)
    const shape = shapes.get(entity.id)
    // A row the profile asks for is named by its own rule, once.
    const governed = new Set([...(shape?.required ?? []), ...(shape?.recommended ?? [])]
      .map((rule) => rule.valueName))
    if (!isRoot && !filled(entity, 'name') && !governed.has('name')) {
      issues.push({
        key: `name:${entity.id}`,
        severity: 'warning',
        message: `${entity.id} has no name.`,
        entityId: entity.id,
        property: 'name',
      })
    }
    for (const [property, list] of Object.entries(entity.properties)) {
      const targets = vocab ? propertyTerm(vocab, property)?.targets ?? [] : []
      const allowed = new Set(vocab ? vocab.classesInRange(targets).map((term) => term.uri) : [])
      for (const [index, value] of list.entries()) {
        if (isRoot && ROOT_EXPECTED.some((expected) => expected.property === property)) continue
        if (!value.value.trim() && value.kind !== 'boolean') {
          if (governed.has(property)) continue
          issues.push({
            key: `empty:${entity.id}:${property}:${index}`,
            severity: 'warning',
            message: `${property} on ${displayName(entity)} has no value yet.`,
            entityId: entity.id,
            property,
          })
          continue
        }
        if (value.kind !== 'reference') continue
        if (!ids.has(value.value) && !isAbsoluteUri(value.value)) {
          issues.push({
            key: `missing:${entity.id}:${property}:${index}`,
            severity: 'error',
            message: `${property} on ${displayName(entity)} points at ${value.value}, which is not in this dataset.`,
            entityId: entity.id,
            property,
          })
          continue
        }
        const target = findEntity(draft, value.value)
        if (!target || !allowed.size || parts.has(target.id)) continue
        if (target.types.some((type) => allowed.has(normalizeTypeUri(type)))) continue
        const expected = targets.filter((uri) => !datatypeKind(uri)).map(typeLabel).join(', ')
        issues.push({
          key: `range:${entity.id}:${property}:${index}`,
          severity: 'warning',
          message: `${property} usually points at ${expected}, not ${target.types.join(', ')}.`,
          entityId: entity.id,
          property,
        })
      }
    }
  }

  // The node refuses a data entity it cannot reach from the root through
  // hasPart, so the editor names it before Validate does.
  for (const entity of orphanedDataEntities(draft)) {
    issues.push({
      key: `orphan:${entity.id}`,
      severity: 'error',
      message: `${displayName(entity)} is not part of this dataset. Link it as a part or remove it.`,
      entityId: entity.id,
    })
  }

  if (profile) issues.push(...shapeIssues(draft, profile, shapes))
  // What a profile asks a parts list to contain, on the row that holds it.
  for (const rule of profile?.contents ?? []) {
    for (const found of validateRequiredInstances(rule, ruleEntries(draft, rule.valueName))) {
      issues.push({
        key: `contents:${rule.valueName}:${found.message}`,
        severity: found.severity,
        message: `${profile?.name}: ${found.message}${found.hint ? ` ${found.hint}` : ''}`,
        entityId: rootId(draft),
        property: rule.valueName,
      })
    }
  }
  for (const type of profile?.types ?? []) {
    const label = typeLabel(type)
    if (draft.entities.some((entity) => entity.types.some((candidate) => typeLabel(candidate) === label))) continue
    issues.push({
      key: `profileType:${type}`,
      severity: 'warning',
      message: `${profile?.name} expects a ${label}.`,
      entityId: rootId(draft),
    })
  }
  return issues
}

/** A crate key for a picked term: a bare name for schema.org, else the URI. */
export function propertyKey(term: VocabTerm): string {
  return term.uri.startsWith(SCHEMA_ORG) ? term.name : term.uri
}

/** Namespace the node uses for crate terms outside the bundled vocabulary. */
export const ARUNA_TERMS = 'https://w3id.org/aruna/terms/'
const CURIE = /^[A-Za-z][\w-]*:[\w-]+$/
const SIMPLE_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/

// A plain name that no context defines is dropped by JSON-LD expansion on the
// node, so it is minted as an absolute IRI under the node's own namespace.
export function customPropertyKey(vocab: VocabIndex | null, text: string): string {
  if (isAbsoluteUri(text) || CURIE.test(text)) return text
  if (!SIMPLE_NAME.test(text) || vocab?.propertyNamed(text)) return ''
  return `${ARUNA_TERMS}${text}`
}
