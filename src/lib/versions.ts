// Display rules for the dataset History tab: values, property changes, authors
// and the error codes of the versions API.
import {
  ApiError,
  type DatasetBranch,
  type DatasetVersion,
  type EntityChange,
  type FileChange,
  type FileChangeKind,
  type PropertyChange,
  type VersionComparison,
} from '@/lib/api'
import { errorMessage } from '@/lib/utils'

export const NO_VALUE = 'no value'

/** One JSON value as text; links show their id. */
export function valueText(value: unknown): string {
  if (value === null || value === undefined) return NO_VALUE
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value === 'object' && !Array.isArray(value)) {
    const id = (value as Record<string, unknown>)['@id']
    if (typeof id === 'string' && Object.keys(value).length === 1) return id
  }
  return JSON.stringify(value)
}

export interface PropertyRow {
  name: string
  /** Several values on a side: the columns list removed and added items. */
  multiple: boolean
  before: string[]
  after: string[]
}

// Values compare as sets, so a multi-valued property shows only what changed.
export function propertyRow(property: PropertyChange): PropertyRow {
  const before = property.before.map(valueText)
  const after = property.after.map(valueText)
  if (before.length <= 1 && after.length <= 1) {
    return { name: property.name, multiple: false, before: before.length ? before : [NO_VALUE], after: after.length ? after : [NO_VALUE] }
  }
  return {
    name: property.name,
    multiple: true,
    before: before.filter((value) => !after.includes(value)),
    after: after.filter((value) => !before.includes(value)),
  }
}

/** The name to show for a version's author; resolved names win for node-made versions. */
export function authorName(version: DatasetVersion, resolved?: string | null): string {
  if (version.author.user_id && resolved) return resolved
  return version.author.name
}

/** The columns of the history: kind, date, change, author, version and the menu; a phone stacks the middle ones. */
export const VERSION_COLUMNS = 'grid-cols-[auto_minmax(0,1fr)_auto] sm:grid-cols-[2rem_9rem_minmax(0,1fr)_9rem_5rem_2rem]'

export function shortVersion(version: string): string {
  return version.slice(0, 8)
}

/** Selector values of tags carry this prefix; Git refuses ":" in branch names. */
export const TAG_PREFIX = 'tag:'

// main first, then drafts by name, the snapshot branch aruna last.
export function visibleBranches(branches: DatasetBranch[]): DatasetBranch[] {
  const rank = (name: string) => (name === 'main' ? 0 : name === 'aruna' ? 2 : 1)
  return [...branches].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
}

export function branchLabel(name: string): string {
  if (name === 'main') return 'main (current version)'
  if (name === 'aruna') return 'Snapshots by Aruna'
  return name
}

const FILE_CHANGES: Record<FileChangeKind, string> = { added: 'Added', modified: 'Changed', deleted: 'Removed' }

export function fileChangeLabel(change: FileChangeKind): string {
  return FILE_CHANGES[change] ?? change
}

export interface PreviewEntity {
  entity: EntityChange
  properties: Array<PropertyRow & { both: boolean }>
}

export interface MergePreview {
  /** Null when the metadata of a side cannot be read. */
  entities: PreviewEntity[] | null
  files: FileChange[]
  /** Values the target also changed to something else: the merge stops there. */
  clashes: number
}

// What a merge changes on its target: the source's own changes since the base, with Before
// as the target holds it now. `own` compares base with the source, `theirs` base with the target.
export function mergePreview(own: VersionComparison, theirs: VersionComparison): MergePreview {
  if (!own.entities || !theirs.entities) return { entities: null, files: own.files, clashes: 0 }
  const onTarget = new Map(theirs.entities.flatMap((entity) => entity.properties.map((property) => [`${entity.id} ${property.name}`, property])))
  const same = (left: unknown[], right: unknown[]) => JSON.stringify(left) === JSON.stringify(right)
  let clashes = 0
  const entities: PreviewEntity[] = []
  for (const entity of own.entities) {
    const properties: PreviewEntity['properties'] = []
    for (const property of entity.properties) {
      const target = onTarget.get(`${entity.id} ${property.name}`)
      const now = target ? target.after : property.before
      if (same(now, property.after)) continue
      const both = Boolean(target) && !same(target!.after, property.after)
      if (both) clashes += 1
      properties.push({ ...propertyRow({ name: property.name, before: now, after: property.after }), both })
    }
    if (properties.length) entities.push({ entity, properties })
  }
  return { entities, files: own.files, clashes }
}

export type HistoryProblem = 'missing' | 'not-holder' | 'unsupported' | 'forbidden' | 'error'

// A 404 without a versions code comes from a node that predates these routes.
export function historyProblem(err: unknown): HistoryProblem {
  if (!(err instanceof ApiError)) return 'error'
  if (err.code === 'branch_missing') return 'missing'
  if (err.code === 'not_holder') return 'not-holder'
  if (err.status === 401 || err.status === 403) return 'forbidden'
  if (!err.code && [404, 405, 501].includes(err.status)) return 'unsupported'
  return 'error'
}

/** Message for a failed write, by the error codes of the versions API. */
export function writeMessage(err: unknown, target = 'The branch'): string {
  if (!(err instanceof ApiError)) return errorMessage(err)
  if (err.status === 412 || err.code === 'stale') return `${target} changed. Reload and try again.`
  if (err.code === 'exists') return 'A branch or tag with this name already exists.'
  if (err.code === 'invalid') return 'This name cannot be used. Use letters, numbers, ".", "_", "-" or "/", without spaces or "..".'
  const clash = /^refs\/(heads|tags)\/.+ clashes with refs\/(heads|tags)\/(.+)$/.exec(err.message)
  if (err.code === 'refused' && clash) return `This name cannot be used: it clashes with the ${clash[2] === 'heads' ? 'branch' : 'tag'} ${clash[3]}.`
  if (err.code === 'locked') return 'Another change is being saved. Try again in a moment.'
  if (err.code === 'not_found') return 'The version or name was not found. Reload and try again.'
  if (err.status === 403) return 'You do not have write access to this dataset.'
  if (err.code === 'git_unavailable' || err.status === 503) return 'History is not available right now. Try again later.'
  return errorMessage(err)
}
