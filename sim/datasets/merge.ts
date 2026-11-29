// Three-way merge of crate metadata, as the node checks a merge before Git runs it.
import type { Crate, Entity } from './crate'

/** One property both sides changed to different values (merge.rs PropertyConflict). */
export interface Clash {
  entity: string
  property: string
  source: unknown[]
  target: unknown[]
}

const values = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined ? [] : [value])
// Values compare as sets, as the node does.
const same = (left: unknown[], right: unknown[]) => {
  const key = (list: unknown[]) => JSON.stringify(list.map((value) => JSON.stringify(value)).sort())
  return key(left) === key(right)
}

/** `target` with what `source` changed since `base`; a value that both changed differently clashes. */
export function mergeCrates(base: Crate, target: Crate, source: Crate): { crate: Crate; clashes: Clash[] } {
  const index = (crate: Crate) => new Map(crate['@graph'].map((entity) => [String(entity['@id']), entity]))
  const was = index(base)
  const theirs = index(source)
  const merged = new Map([...index(target)].map(([id, entity]) => [id, structuredClone(entity)]))
  const clashes: Clash[] = []
  for (const id of new Set([...was.keys(), ...theirs.keys()])) {
    const before = was.get(id)
    const after = theirs.get(id)
    const entity: Entity = merged.get(id) ?? { '@id': id }
    const names = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})].filter((name) => name !== '@id'))
    let clashed = false
    for (const name of names) {
      const from = values(before?.[name])
      const to = values(after?.[name])
      if (same(from, to)) continue
      const now = values(entity[name])
      if (same(now, to)) continue
      if (!same(now, from)) {
        clashes.push({ entity: id, property: name, source: to, target: now })
        clashed = true
        continue
      }
      if (after?.[name] === undefined) delete entity[name]
      else entity[name] = structuredClone(after[name])
    }
    if (before && !after && !clashed) merged.delete(id)
    else if (after || merged.has(id)) merged.set(id, entity)
  }
  return { crate: { ...target, '@graph': [...merged.values()] }, clashes }
}
