// RO-Crate helpers of the simulated node: the root, views and checks the node's exports apply.
export type Entity = Record<string, unknown>

export interface Crate {
  '@context': unknown
  '@graph': Entity[]
  [key: string]: unknown
}

export const DESCRIPTOR_ID = 'ro-crate-metadata.json'
export const CRATE_CONTEXT = 'https://w3id.org/ro/crate/1.2/context'
export const CRATE_SPEC = 'https://w3id.org/ro/crate/1.2'
const SPEC_PREFIX = 'https://w3id.org/ro/crate/'
const DATA_TYPES = new Set(['File', 'Dataset', 'MediaObject', 'ImageObject', 'SoftwareSourceCode', 'ComputationalWorkflow'])

export function isCrate(value: unknown): value is Crate {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Array.isArray((value as Crate)['@graph']))
}

export function copyOf<T>(value: T): T {
  return structuredClone(value)
}

export function refId(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return refId(value[0])
  if (value && typeof value === 'object') return refId((value as Entity)['@id'])
  return undefined
}

export function refIds(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
  return list.map(refId).filter((id): id is string => Boolean(id))
}

export function typesOf(entity: Entity | undefined): string[] {
  const types = entity?.['@type']
  if (typeof types === 'string') return [types]
  return Array.isArray(types) ? types.filter((type): type is string => typeof type === 'string') : []
}

export function rootIdOf(crate: Crate): string | undefined {
  return refId(crate['@graph'].find((entity) => entity['@id'] === DESCRIPTOR_ID)?.about)
}

export function rootOf(crate: Crate): Entity | undefined {
  const id = rootIdOf(crate)
  return crate['@graph'].find((entity) => entity['@id'] === id)
}

export function entityOf(crate: Crate, id: string): Entity | undefined {
  return crate['@graph'].find((entity) => entity['@id'] === id)
}

export function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(', ')
  if (value && typeof value === 'object' && '@value' in value) return textOf((value as Entity)['@value'])
  return ''
}

function isDataEntity(entity: Entity | undefined): boolean {
  return typesOf(entity).some((type) => DATA_TYPES.has(type.split(/[#/]/).pop() ?? type))
}

/** The crate with its root renamed to the document's graph IRI, as the node stores every root. */
export function withGraphRoot(crate: Crate, graphIri: string): Crate {
  const old = rootIdOf(crate)
  const copy = copyOf(crate)
  if (!old || old === graphIri) return copy
  const rename = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(rename)
    if (value && typeof value === 'object') {
      const entity = value as Entity
      if (Object.keys(entity).length === 1 && entity['@id'] === old) return { '@id': graphIri }
      return Object.fromEntries(Object.entries(entity).map(([key, inner]) => [key, rename(inner)]))
    }
    return value
  }
  copy['@graph'] = copy['@graph'].map((entity) => {
    const renamed = rename(entity) as Entity
    if (entity['@id'] === old) renamed['@id'] = graphIri
    return renamed
  })
  return copy
}

/** The ids the root links as parts, in their stored order. */
export function partIds(crate: Crate): string[] {
  return refIds(rootOf(crate)?.hasPart)
}

/** Every data entity below the root, through folders, once each. */
export function dataEntityIds(crate: Crate): string[] {
  const seen = new Set<string>()
  const walk = (id: string) => {
    if (seen.has(id)) return
    const entity = entityOf(crate, id)
    if (!isDataEntity(entity)) return
    seen.add(id)
    for (const child of refIds(entity?.hasPart)) walk(child)
  }
  for (const id of partIds(crate)) walk(id)
  return [...seen]
}

/** The summary view: the descriptor, the root without its parts and every contextual entity. */
export function summaryView(crate: Crate, rootSuffix = ''): Crate {
  const data = new Set(dataEntityIds(crate))
  const rootId = rootIdOf(crate)
  const graph = crate['@graph'].filter((entity) => !data.has(String(entity['@id'])))
  const view = copyOf({ ...crate, '@graph': graph })
  const root = rootOf(view)
  if (root) delete root.hasPart
  return rootSuffix && rootId ? withGraphRoot(view, `${rootId}${rootSuffix}`) : view
}

export interface PageView {
  crate: Crate
  total: number
  returned: number
  nextOffset: number | null
  nextCursor: string | null
}

/** A window over the root-linked data entities, as the node's page view gives it. */
export function pageView(crate: Crate, offset: number, limit: number, after: string | null): PageView {
  const parts = partIds(crate)
  const start = after ? parts.indexOf(after) + 1 : offset
  const window = parts.slice(start, start + limit)
  const base = summaryView(crate)
  const root = rootOf(base)
  if (root) root.hasPart = window.map((id) => ({ '@id': id }))
  const entities = window.map((id) => entityOf(crate, id)).filter((entity): entity is Entity => Boolean(entity))
  const more = start + window.length < parts.length
  const query = `?view=page&limit=${limit}${after ? `&after=${encodeURIComponent(after)}` : start ? `&offset=${start}` : ''}`
  const paged = withGraphRoot({ ...base, '@graph': [...base['@graph'], ...copyOf(entities)] }, `${rootIdOf(crate)}${query}`)
  return { crate: paged, total: parts.length, returned: window.length, nextOffset: more ? start + window.length : null, nextCursor: more ? window.at(-1) ?? null : null }
}

export interface StructuralViolation {
  code: string
  message: string
  pointer?: string | null
  entity_id?: string | null
}

/** The structural RO-Crate rules a write must pass before any Profile is checked. */
export function structuralViolations(value: unknown): StructuralViolation[] {
  if (!isCrate(value)) return [{ code: 'invalid_graph', message: 'The RO-Crate must be a JSON-LD object with an @graph array.', pointer: '/@graph' }]
  const violations: StructuralViolation[] = []
  const descriptor = entityOf(value, DESCRIPTOR_ID)
  if (!descriptor) violations.push({ code: 'missing_descriptor', message: 'The crate has no ro-crate-metadata.json descriptor.', pointer: '/@graph' })
  const spec = refId(descriptor?.conformsTo)
  if (descriptor && !spec?.startsWith(SPEC_PREFIX)) {
    violations.push({ code: 'missing_conforms_to', message: 'The descriptor must conform to an RO-Crate 1.2 or 1.3 specification.', entity_id: DESCRIPTOR_ID })
  }
  const root = rootOf(value)
  if (descriptor && !root) violations.push({ code: 'missing_root', message: 'The descriptor names no root data entity in the graph.', entity_id: DESCRIPTOR_ID })
  if (root && !typesOf(root).includes('Dataset')) violations.push({ code: 'root_not_dataset', message: 'The root data entity must be a Dataset.', entity_id: String(root['@id']) })
  const ids = new Set<string>()
  value['@graph'].forEach((entity, index) => {
    const id = entity['@id']
    if (typeof id !== 'string' || !id) violations.push({ code: 'missing_id', message: 'Every entity needs an @id.', pointer: `/@graph/${index}` })
    else if (ids.has(id)) violations.push({ code: 'duplicate_id', message: `The @id ${id} appears more than once.`, entity_id: id })
    else ids.add(id)
  })
  return violations
}
