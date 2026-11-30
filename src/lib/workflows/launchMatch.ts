// Starting a workflow from picked data: the EDAM format of each file by its name or media type,
// workflows ranked by how many picked files they take, and the picks placed on the input fields
// of a workflow's form. Every pick keeps its exact version and the node that holds it.
import type { PinnedInput, WorkflowSummary } from '@/lib/api/workflows'
import { parseDataIdentity } from '@/lib/crate/dataIdentity'
import { isLeafFile, type DataEntity } from '@/lib/dataEntities'
import { formatLabel, termId } from './portCompat'
import { isFastq } from './sampleSheet'
import { fieldKind, formFields, isOutputPathField, type FieldKind, type FormField } from './schemaForm'

/** A picked file or folder; a folder's key is its prefix and it has no version of its own. */
export interface LaunchItem {
  kind: 'file' | 'folder'
  bucket: string
  key: string
  version_id: string
  source_node_id: string | null
  size_bytes?: number | null
  media_type?: string | null
  /** The dataset the pick came from. */
  dataset_id?: string | null
}

const EXTENSIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\.(?:fastq|fq)(?:\.(?:gz|bz2|zst))?$/i, 'format_1930'],
  [/\.(?:fasta|fa|fna|faa|ffn)(?:\.(?:gz|bz2))?$/i, 'format_1929'],
  [/\.bam$/i, 'format_2572'],
  [/\.sam$/i, 'format_2573'],
  [/\.vcf(?:\.gz)?$/i, 'format_3016'],
  [/\.bed(?:\.gz)?$/i, 'format_3003'],
  [/\.gff3?(?:\.gz)?$/i, 'format_1975'],
  [/\.tsv$/i, 'format_3475'],
  [/\.csv$/i, 'format_3752'],
  [/\.json$/i, 'format_3464'],
  [/\.txt$/i, 'format_2330'],
]
const MEDIA_TYPES: Record<string, string> = {
  'text/csv': 'format_3752',
  'text/tab-separated-values': 'format_3475',
  'application/json': 'format_3464',
}

/** The EDAM format of a picked file, by its name first and its media type second; null if unknown. */
export function formatOfItem(item: Pick<LaunchItem, 'kind' | 'key' | 'media_type'>): string | null {
  if (item.kind !== 'file') return null
  const byName = EXTENSIONS.find(([pattern]) => pattern.test(item.key))?.[1]
  if (byName) return byName
  const media = item.media_type?.split(';')[0].trim().toLowerCase()
  return (media && MEDIA_TYPES[media]) || null
}

/** The formats of the picked files, the most common first. */
export function selectionFormats(items: readonly LaunchItem[]): Array<{ format: string; label: string; count: number }> {
  const counts = new Map<string, number>()
  for (const item of items) {
    const format = formatOfItem(item)
    if (format) counts.set(format, (counts.get(format) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([format, count]) => ({ format, label: formatLabel(format), count }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label))
}

export interface RankedWorkflow {
  workflow: WorkflowSummary
  /** Labels of the picked formats the workflow takes. */
  matches: string[]
  /** How many picked files have a format the workflow takes. */
  score: number
}

/** Workflows that take more of the picked files first; the node's order breaks ties. */
export function rankWorkflows(workflows: readonly WorkflowSummary[], formats: ReturnType<typeof selectionFormats>): RankedWorkflow[] {
  return workflows
    .map((workflow, order) => {
      const taken = new Set((workflow.edam_formats ?? []).map(termId))
      const found = formats.filter((entry) => taken.has(entry.format))
      return { workflow, matches: found.map((entry) => entry.label), score: found.reduce((sum, entry) => sum + entry.count, 0), order }
    })
    .sort((left, right) => right.score - left.score || left.order - right.order)
    .map(({ order: _order, ...ranked }) => ranked)
}

// ── Placing picks on the form ────────────────────────────────────────────────

export interface LaunchMatch {
  binds: Array<{ pointer: string; pins: PinnedInput[]; many: boolean }>
  /** FASTQ files for a sample sheet field; the user reviews the sheet before it is written. */
  sheet: { pointer: string; files: PinnedInput[] } | null
  unmatched: LaunchItem[]
}

type Slot = { field: FormField; kind: FieldKind; many: boolean }

const pinOf = (item: LaunchItem): PinnedInput => ({ bucket: item.bucket, key: item.key, version_id: item.version_id, source_node_id: item.source_node_id })

function slotsOf(form: FormField): Slot[] {
  const slots: Slot[] = []
  for (const field of formFields(form).slice(1)) {
    if (isOutputPathField(field)) continue
    if (field.kind === 'array' && field.items) {
      const kind = fieldKind(field.items)
      if (kind === 'file' || kind === 'directory' || kind === 'path') slots.push({ field, kind, many: true })
    } else if (field.kind === 'file' || field.kind === 'directory' || field.kind === 'path' || field.kind === 'sample-sheet') {
      slots.push({ field, kind: field.kind, many: false })
    }
  }
  // Required fields take picks first; within each, the form's order stays.
  return [...slots.filter((slot) => slot.field.required), ...slots.filter((slot) => !slot.field.required)]
}

/** How well a file fits a field: below zero it does not; a named format beats an open field. */
function fit(slot: Slot, item: LaunchItem): number {
  if (item.kind === 'folder') return slot.kind === 'directory' ? 2 : slot.kind === 'path' ? 1 : -1
  if (slot.kind === 'directory') return -1
  if (!slot.field.fileFormats.length) return slot.kind === 'path' ? 0.5 : 1
  const format = formatOfItem(item)
  if (!format) return 0
  return slot.field.fileFormats.map(termId).includes(format) ? 2 : -1
}

/**
 * Places picks on the form: one file on the best single file field, many files on a list field
 * or offered as a sample sheet, folders on folder fields. What fits nowhere stays unmatched.
 */
export function matchLaunchItems(form: FormField, items: readonly LaunchItem[]): LaunchMatch {
  const slots = slotsOf(form)
  const used = new Set<string>()
  const placed = new Set<LaunchItem>()
  const binds: LaunchMatch['binds'] = []
  let sheet: LaunchMatch['sheet'] = null
  const files = items.filter((item) => item.kind === 'file')
  const folders = items.filter((item) => item.kind === 'folder')
  const free = (many: boolean, kinds: FieldKind[]) => slots.filter((slot) => slot.many === many && kinds.includes(slot.kind) && !used.has(slot.field.pointer))
  const take = (slot: Slot, picked: LaunchItem[]) => {
    used.add(slot.field.pointer)
    picked.forEach((item) => placed.add(item))
    binds.push({ pointer: slot.field.pointer, pins: picked.map(pinOf), many: slot.many })
  }
  const best = (candidates: Slot[], score: (slot: Slot) => number) =>
    candidates.map((slot) => ({ slot, value: score(slot) })).filter((entry) => entry.value >= 0).sort((left, right) => right.value - left.value)[0]?.slot

  if (files.length > 1) {
    const list = best(free(true, ['file', 'path']), (slot) => {
      const fits = files.filter((item) => fit(slot, item) >= 0)
      return fits.length ? fits.reduce((sum, item) => sum + fit(slot, item), 0) : -1
    })
    const sheetSlot = free(false, ['sample-sheet'])[0]
    const reads = files.filter((item) => isFastq(item.key))
    if (list) take(list, files.filter((item) => fit(list, item) >= 0))
    else if (sheetSlot && reads.length) {
      used.add(sheetSlot.field.pointer)
      reads.forEach((item) => placed.add(item))
      sheet = { pointer: sheetSlot.field.pointer, files: reads.map(pinOf) }
    }
  }
  // Single fields take the remaining files one each, the best fit first.
  for (const item of files) {
    if (placed.has(item)) continue
    const slot = best(free(false, ['file', 'path']), (candidate) => fit(candidate, item))
    if (slot) take(slot, [item])
  }
  const leftover = files.filter((item) => !placed.has(item))
  if (leftover.length) {
    const list = best(free(true, ['file', 'path']), (slot) => (leftover.some((item) => fit(slot, item) >= 0) ? 1 : -1))
    if (list) take(list, leftover.filter((item) => fit(list, item) >= 0))
    else {
      const sheetSlot = free(false, ['sample-sheet'])[0]
      const reads = leftover.filter((item) => isFastq(item.key))
      if (sheetSlot && reads.length && !sheet) {
        used.add(sheetSlot.field.pointer)
        reads.forEach((item) => placed.add(item))
        sheet = { pointer: sheetSlot.field.pointer, files: reads.map(pinOf) }
      }
    }
  }
  for (const item of folders) {
    const slot = best(free(false, ['directory', 'path']), (candidate) => fit(candidate, item))
    if (slot) take(slot, [item])
  }
  const leftFolders = folders.filter((item) => !placed.has(item))
  if (leftFolders.length) {
    const list = free(true, ['directory', 'path'])[0]
    if (list) take(list, leftFolders)
  }
  return { binds, sheet, unmatched: items.filter((item) => !placed.has(item)) }
}

// ── Picks from a dataset ─────────────────────────────────────────────────────

/** A dataset file or folder in a bucket; node and version stay null where the crate does not say. */
export interface DatasetPick {
  kind: 'file' | 'folder'
  bucket: string
  key: string
  version_id: string | null
  node_id: string | null
  size_bytes: number | null
  media_type: string | null
}

const VERSION_IN_URL = /^s3:\/\/[^?]+\?versionId=([^&/]+)$/

/** The files and folders of a dataset that sit in a bucket; files elsewhere cannot feed a run. */
export function datasetPicks(entities: readonly DataEntity[], endpoint?: string | null): DatasetPick[] {
  const picks: DatasetPick[] = []
  const seen = new Set<string>()
  for (const entity of entities) {
    const identity = parseDataIdentity(entity, endpoint)
    if (!identity.s3) continue
    const folder = !isLeafFile(entity.types)
    const key = folder && !identity.s3.key.endsWith('/') ? `${identity.s3.key}/` : identity.s3.key
    const id = `${identity.s3.bucket}/${key}`
    if (seen.has(id)) continue
    seen.add(id)
    const urls = entity.contentUrls?.length ? entity.contentUrls : entity.contentUrl ? [entity.contentUrl] : []
    const pinned = urls.map((url) => VERSION_IN_URL.exec(url)?.[1]).find(Boolean) ?? identity.arn?.version ?? null
    const size = Number(entity.contentSize)
    picks.push({
      kind: folder ? 'folder' : 'file',
      bucket: identity.s3.bucket,
      key,
      version_id: folder ? '' : pinned,
      node_id: identity.arn?.nodeId ?? null,
      size_bytes: !folder && entity.contentSize && Number.isFinite(size) ? size : null,
      media_type: entity.encodingFormat ?? null,
    })
  }
  return picks
}
