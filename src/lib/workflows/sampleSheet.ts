// A sample sheet from picked FASTQ files: mates (`_R1`/`_R2`, `_1`/`_2`) pair into one row per
// sample and lane, the columns follow the nf-schema row schema when it is known, and the sheet is
// written as CSV or TSV. The node checks the sheet again; this check only catches clear mistakes.
import type { PinnedInput } from '@/lib/api/workflows'

/**
 * The address a run reads a pick at: a file names its exact version, a folder ends in `/`, and
 * `holder` is set only when another node holds it, as the node writes `aruna://` addresses.
 */
export function addressOf(pin: PinnedInput, holder: string | null): string {
  const key = pin.key.split('/').map(encodeURIComponent).join('/')
  if (!pin.version_id) return `aruna://${holder ? `${holder}@` : ''}${pin.bucket}/${key}`
  const node = holder ? `&node=${encodeURIComponent(holder)}` : ''
  return `aruna://${pin.bucket}/${key}?version=${encodeURIComponent(pin.version_id)}${node}`
}

// A pick is one file only on its own node; buckets of one name on two nodes are not the same.
const fileKey = (pin: PinnedInput) => `${pin.source_node_id ?? ''}|${pin.bucket}/${pin.key}`

/** Whether `pins` holds exactly this version of the file. */
export const holdsPin = (pins: readonly PinnedInput[], pin: PinnedInput) => pins.some((own) => fileKey(own) === fileKey(pin) && own.version_id === pin.version_id)

export interface SheetRow {
  sample: string
  /** The first read, or the only one of a single-end sample. */
  first: PinnedInput
  second: PinnedInput | null
  /** The other columns, by name. */
  cells: Record<string, string>
}

export type ColumnRole = 'sample' | 'first' | 'second' | 'text'

export interface SheetColumn {
  name: string
  role: ColumnRole
  required: boolean
  pattern?: string
  choices?: string[]
  default?: string
  description?: string
}

export interface SheetProblem {
  /** The row, from 0; null for the sheet as a whole. */
  row: number | null
  column: string | null
  message: string
}

const FASTQ = /\.(?:fastq|fq)(?:\.(?:gz|bz2|zst))?$/i
const MATE = /^(.*?)[._-]R?([12])(?:_\d{3})?$/i
const LANE = /(?:_S\d+)?_L\d{3}$/i

export function isFastq(key: string): boolean {
  return FASTQ.test(key)
}

/** The sample name and mate of a FASTQ file name; a file without a mate number is single-end. */
export function readName(key: string): { base: string; sample: string; mate: 1 | 2 | null } {
  const name = key.split('/').pop() ?? key
  const stem = name.replace(FASTQ, '')
  const match = MATE.exec(stem)
  const base = match ? match[1] : stem
  const mate = match ? (Number(match[2]) as 1 | 2) : null
  const sample = (base.replace(LANE, '') || base).replace(/\s+/g, '_')
  return { base, sample, mate }
}

/**
 * One row per sample and lane: each `_R1` meets the `_R2` of the same folder and name, a file
 * without its mate is single-end. Files that are no FASTQ are left out and returned.
 */
export function pairReads(files: readonly PinnedInput[]): { rows: SheetRow[]; skipped: PinnedInput[] } {
  const skipped: PinnedInput[] = []
  const groups = new Map<string, { sample: string; mates: Array<PinnedInput | null>; singles: PinnedInput[] }>()
  for (const file of files) {
    if (!isFastq(file.key)) {
      skipped.push(file)
      continue
    }
    const name = readName(file.key)
    const folder = file.key.slice(0, file.key.length - (file.key.split('/').pop() ?? '').length)
    const group = `${file.source_node_id ?? ''}|${file.bucket}/${folder}${name.base}`
    const entry = groups.get(group) ?? { sample: name.sample, mates: [null, null], singles: [] }
    groups.set(group, entry)
    if (name.mate === null || entry.mates[name.mate - 1]) entry.singles.push(file)
    else entry.mates[name.mate - 1] = file
  }
  const rows: SheetRow[] = []
  for (const { sample, mates, singles } of groups.values()) {
    const [first, second] = mates
    if (first) rows.push({ sample, first, second, cells: {} })
    else if (second) rows.push({ sample, first: second, second: null, cells: {} })
    for (const single of singles) rows.push({ sample, first: single, second: null, cells: {} })
  }
  return { rows: rows.sort((left, right) => left.sample.localeCompare(right.sample) || left.first.key.localeCompare(right.first.key)), skipped }
}

// ── Columns ──────────────────────────────────────────────────────────────────

export const DEFAULT_COLUMNS: SheetColumn[] = [
  { name: 'sample', role: 'sample', required: true, pattern: '^\\S+$' },
  { name: 'fastq_1', role: 'first', required: true },
  { name: 'fastq_2', role: 'second', required: false },
]

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function isPath(schema: Record<string, unknown>): boolean {
  return schema.format === 'file-path' || schema.format === 'path' || typeof schema.exists === 'boolean'
}

/** The columns of the row schema of an nf-schema sample sheet; a schema by address gets the usual three. */
export function sheetColumns(sheetSchema: unknown): SheetColumn[] {
  const rowSchema = isRecord(sheetSchema) ? (isRecord(sheetSchema.items) ? sheetSchema.items : sheetSchema) : null
  const properties = rowSchema && isRecord(rowSchema.properties) ? rowSchema.properties : null
  if (!properties || !Object.keys(properties).length) return DEFAULT_COLUMNS.map((column) => ({ ...column }))
  const required = new Set(Array.isArray(rowSchema!.required) ? rowSchema!.required.filter((name): name is string => typeof name === 'string') : [])
  const columns: SheetColumn[] = []
  let paths = 0
  for (const [name, raw] of Object.entries(properties)) {
    const schema = isRecord(raw) ? raw : {}
    const meta = Array.isArray(schema.meta) ? schema.meta : typeof schema.meta === 'string' ? [schema.meta] : []
    let role: ColumnRole = 'text'
    if (name === 'sample' || meta.includes('id')) role = columns.some((column) => column.role === 'sample') ? 'text' : 'sample'
    else if (name === 'fastq_1' || (isPath(schema) && paths === 0 && name !== 'fastq_2')) role = 'first'
    else if (name === 'fastq_2' || (isPath(schema) && paths === 1)) role = 'second'
    if (role === 'first' || role === 'second') paths++
    columns.push({
      name,
      role,
      required: required.has(name),
      pattern: typeof schema.pattern === 'string' ? schema.pattern : undefined,
      choices: Array.isArray(schema.enum) ? schema.enum.map(String) : undefined,
      default: schema.default === undefined || schema.default === null ? undefined : String(schema.default),
      description: typeof schema.description === 'string' ? schema.description : typeof schema.errorMessage === 'string' ? schema.errorMessage : undefined,
    })
  }
  return columns
}

/**
 * The exact version of a read and, unless the run's node `target` holds it, its holder: the
 * sheet is read as written, so a newer head or a bucket of the same name elsewhere never counts.
 */
function readAddress(pin: PinnedInput, target: string | null): string {
  const holder = pin.source_node_id ?? null
  return addressOf(pin, holder && holder !== target ? holder : null)
}

/** The text of one cell of a row; `target` is the node the run reads the sheet on, when known. */
export function cellText(row: SheetRow, column: SheetColumn, target: string | null = null): string {
  if (column.role === 'sample') return row.sample
  if (column.role === 'first') return readAddress(row.first, target)
  if (column.role === 'second') return row.second ? readAddress(row.second, target) : ''
  return row.cells[column.name] ?? column.default ?? ''
}

// ── Text ─────────────────────────────────────────────────────────────────────

export type Delimiter = ',' | '\t'

/** A cell quoted when it holds the delimiter, a quote or a line break (RFC 4180). */
export function quoteCell(text: string, delimiter: Delimiter): string {
  return text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function sheetText(rows: readonly SheetRow[], columns: readonly SheetColumn[], delimiter: Delimiter = ',', target: string | null = null): string {
  const lines = [columns.map((column) => quoteCell(column.name, delimiter)).join(delimiter)]
  for (const row of rows) lines.push(columns.map((column) => quoteCell(cellText(row, column, target), delimiter)).join(delimiter))
  return `${lines.join('\n')}\n`
}

/** The delimiter a sheet file name asks for. */
export function delimiterOf(name: string): Delimiter {
  return /\.tsv$/i.test(name) ? '\t' : ','
}

function matches(pattern: string, text: string): boolean | null {
  try {
    return new RegExp(pattern, 'u').test(text)
  } catch {
    return null
  }
}

/** Clear mistakes: a missing required value, a value outside its pattern or choices, the same row twice. */
export function checkSheet(rows: readonly SheetRow[], columns: readonly SheetColumn[]): SheetProblem[] {
  const problems: SheetProblem[] = []
  if (!rows.length) problems.push({ row: null, column: null, message: 'The sheet has no samples.' })
  const seen = new Set<string>()
  rows.forEach((row, index) => {
    for (const column of columns) {
      const text = cellText(row, column)
      if (!text) {
        if (column.required) problems.push({ row: index, column: column.name, message: `${column.name} is required.` })
        continue
      }
      // A file name pattern of nf-schema still holds for a read whose address names its version.
      const plain = column.role === 'first' || column.role === 'second' ? text.split('?')[0]! : text
      if (column.pattern && matches(column.pattern, text) === false && !matches(column.pattern, plain)) problems.push({ row: index, column: column.name, message: `${column.name} does not match ${column.pattern}.` })
      if (column.choices && !column.choices.includes(text)) problems.push({ row: index, column: column.name, message: `${column.name} must be one of ${column.choices.join(', ')}.` })
    }
    if (row.second && fileKey(row.second) === fileKey(row.first)) {
      problems.push({ row: index, column: null, message: 'Both reads are the same file.' })
    }
    const key = `${row.sample}|${fileKey(row.first)}`
    if (seen.has(key)) problems.push({ row: index, column: null, message: `${row.sample} has this read twice.` })
    seen.add(key)
  })
  return problems
}

/** Every file the sheet names, each once, in row order. */
export function sheetFiles(rows: readonly SheetRow[]): PinnedInput[] {
  const found = new Map<string, PinnedInput>()
  for (const row of rows) {
    for (const file of [row.first, row.second]) if (file) found.set(`${fileKey(file)}/${file.version_id}`, file)
  }
  return [...found.values()]
}
