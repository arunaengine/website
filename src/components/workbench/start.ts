// What the Start window lists: the pinned items, what fits the files selected on the Desk, or what a
// search finds, all from the Catalog's own reads. A file's format comes from its name, as the launch
// page reads it; a workflow fits when the node names that format among the ones it takes.
import { formatOfItem } from '@/lib/workflows/launchMatch'
import { formatLabel, termId } from '@/lib/workflows/portCompat'
import { CATALOG_KINDS, orderItems, type CatalogItem, type CatalogPart } from './catalog'
import type { FileRef } from './types'

export const kindWord = (item: Pick<CatalogItem, 'kind'>) => CATALOG_KINDS.find((entry) => entry.kind === item.kind)!.one

/**
 * The workflow whose launch page a Run of the item opens, which takes files there; null for any other
 * item and for a workflow that starts whole with its other steps, whose start takes values only.
 */
export function launchWorkflow(item: CatalogItem): string | null {
  if (item.kind !== 'workflow') return null
  const to = item.launch && 'to' in item.launch ? item.launch.to : null
  if (to && typeof to === 'object' && 'name' in to) {
    const id = to.name === 'workflow-launch' ? (to.params as Record<string, unknown> | undefined)?.workflowId : null
    return typeof id === 'string' && id ? id : null
  }
  if (!item.automation) return item.workflow?.workflow_id ?? null
  const stages = item.automation.spec.stages
  return stages.length === 1 && stages[0]!.kind === 'run' ? stages[0]!.workflow_id : null
}

/** The formats of the selected files by their names; a folder and an unknown name add none. */
export function selectedFormats(files: readonly FileRef[]): { formats: string[]; files: number; known: number } {
  const leaves = files.filter((file) => file.key && !file.key.endsWith('/'))
  const found = leaves.map((file) => formatOfItem({ kind: 'file', key: file.key, media_type: null }))
  return { formats: [...new Set(found.filter((format): format is string => Boolean(format)))], files: files.length, known: found.filter(Boolean).length }
}

/** The items whose Run opens a launch page of a workflow that takes one of the formats, pinned first. */
export function fittingItems(items: readonly CatalogItem[], formats: readonly string[], pins: readonly string[]): CatalogItem[] {
  if (!formats.length) return []
  const taken = new Map<string, string[]>()
  for (const item of items) if (item.kind === 'workflow' && item.workflow) taken.set(item.workflow.workflow_id, (item.workflow.edam_formats ?? []).map(termId))
  const wanted = new Set(formats)
  return orderItems(items.filter((item) => {
    const id = launchWorkflow(item)
    return Boolean(id) && (taken.get(id!) ?? []).some((format) => wanted.has(format))
  }), pins)
}

const list = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '')

/** The one line over a list of what fits: which formats, and that they come from the file names. */
export function fitLine(chosen: ReturnType<typeof selectedFormats>): string {
  const labels = list(chosen.formats.map((format) => formatLabel(format)))
  const of = chosen.known === chosen.files
    ? chosen.files === 1 ? 'the selected file by its name' : `the ${chosen.files} selected files by their names`
    : `${chosen.known} of the ${chosen.files} selected items by their names`
  return `Workflows that take ${labels}, the format of ${of}.`
}

/** The items whose name, line, source or kind holds the words, pinned first. */
export function searchItems(items: readonly CatalogItem[], text: string, pins: readonly string[]): CatalogItem[] {
  const words = text.trim().toLowerCase()
  if (!words) return []
  return orderItems(items.filter((item) => `${item.name} ${item.about} ${item.from} ${kindWord(item)}`.toLowerCase().includes(words)), pins)
}

const IMPORTS: ReadonlyArray<readonly [RegExp, string, string]> = [
  [/nf-?core|nextflow/, 'nfcore', 'Import an nf-core pipeline'],
  [/workflow ?hub/, 'workflowhub', 'Import from WorkflowHub'],
  [/\bgit\b|github|gitlab/, 'git', 'Import from a Git repository'],
  [/import/, '', 'Import a workflow'],
]

/** A search that asks for an import offers the import page, with its source chosen where the words name one. */
export function importFor(text: string): { source: string; label: string } | null {
  const words = text.trim().toLowerCase()
  const hit = words ? IMPORTS.find(([pattern]) => pattern.test(words)) : undefined
  return hit ? { source: hit[1], label: hit[2] } : null
}

/** "Frankfurt compute did not answer, so workflows and applets there are not known."; null when every node answered. */
export function missingLine(parts: readonly CatalogPart[]): string | null {
  const open = parts.filter((part) => part.missing.length && part.state !== 'loading')
  const nodes = [...new Set(open.flatMap((part) => part.missing))]
  if (!nodes.length) return null
  const kinds = open.map((part) => CATALOG_KINDS.find((entry) => entry.kind === part.kind)!.many.toLowerCase())
  return `${list(nodes)} did not answer, so ${list(kinds)} there are not known.`
}
