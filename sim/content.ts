// File content made on read from the seed and the file's key, by kind, cut to the exact size.
import { createRandom, hashParts } from './random'

export type FileKind = 'text' | 'csv' | 'tsv' | 'deseq' | 'fastq' | 'json' | 'image' | 'binary'

const KIND_TYPES: Record<FileKind, string> = {
  text: 'text/plain',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  deseq: 'text/tab-separated-values',
  fastq: 'text/plain',
  json: 'application/json',
  image: 'image/png',
  binary: 'application/octet-stream',
}

export function kindOf(key: string): FileKind {
  const name = key.toLowerCase()
  if (/\.(fastq|fq)$/.test(name)) return 'fastq'
  if (name.endsWith('.csv')) return 'csv'
  if (name === 'results.tsv' || name.endsWith('/results.tsv')) return 'deseq'
  if (name.endsWith('.tsv')) return 'tsv'
  if (name.endsWith('.json')) return 'json'
  if (name.endsWith('.png')) return 'image'
  if (/\.(txt|md|log)$/.test(name)) return 'text'
  return 'binary'
}

export function contentType(key: string): string {
  return KIND_TYPES[kindOf(key)]
}

/** The made-up bytes of a file, `size` long; binary files are made lazily by range instead. */
export function textContent(source: string, size: number): Uint8Array {
  const kind = kindOf(source)
  if (kind === 'image') return imageContent(source)
  if (kind === 'deseq') return new TextEncoder().encode(deseqContent(source))
  const random = createRandom('content', source)
  const lines: string[] = []
  let length = 0
  const header = headerLine(kind)
  if (header) {
    lines.push(header)
    length += header.length + 1
  }
  for (let index = 0; length < size; index++) {
    const line = contentLine(kind, index, random)
    lines.push(line)
    length += line.length + 1
  }
  let text = lines.join('\n') + '\n'
  if (kind === 'json') text = jsonContent(source)
  const bytes = new TextEncoder().encode(text)
  return kind === 'json' ? bytes : bytes.slice(0, size)
}

function headerLine(kind: FileKind): string | null {
  if (kind === 'csv') return 'sample_id,condition,replicate,yield_g,collected'
  if (kind === 'tsv') return 'gene_id\tsample\tcount\ttpm'
  if (kind === 'text') return 'Example data made up by the simulated node. It is not real research data.'
  return null
}

function contentLine(kind: FileKind, index: number, random: ReturnType<typeof createRandom>): string {
  const sample = `S${String((index % 24) + 1).padStart(2, '0')}`
  if (kind === 'csv') {
    return `${sample},${random.pick(['control', 'drought', 'heat'])},${(index % 3) + 1},${(random.next() * 90 + 10).toFixed(2)},2026-0${(index % 9) + 1}-1${index % 9}`
  }
  if (kind === 'tsv') return `GENE${String(index).padStart(5, '0')}\t${sample}\t${random.int(5000)}\t${(random.next() * 300).toFixed(3)}`
  if (kind === 'fastq') {
    const bases = random.text('ACGT', 60)
    return `@read_${index} ${sample}\n${bases}\n+\n${random.text('ABCDEFGHI#', 60)}`
  }
  return `Line ${index + 1}: ${random.pick(['Seedlings watered.', 'Plate read twice.', 'Sensor calibrated.', 'Batch shipped to the sequencing core.'])}`
}

const DESEQ_ROWS = 400

/**
 * A DESeq2 results table: most genes unchanged, about one in twenty clearly up or down, and padj
 * left empty where independent filtering drops genes with low counts, as DESeq2 writes them.
 */
function deseqContent(source: string): string {
  const random = createRandom('deseq', source)
  const normal = () => Math.sqrt(-2 * Math.log(1 - random.next())) * Math.cos(2 * Math.PI * random.next())
  const rows = Array.from({ length: DESEQ_ROWS }, (_, index) => {
    const baseMean = Math.exp(5 + 1.6 * normal())
    const draw = random.next()
    const shift = draw < 0.05 ? 2.4 : draw < 0.1 ? -2.4 : 0
    const lfcSE = 0.08 + 1.2 / Math.sqrt(baseMean)
    const log2FoldChange = shift + normal() * (shift ? 0.6 : lfcSE)
    const stat = log2FoldChange / lfcSE
    return { gene: `AT${1 + (index % 5)}G${String(10_010 + index * 40).padStart(5, '0')}`, baseMean, log2FoldChange, lfcSE, stat, pvalue: 2 * normalTail(Math.abs(stat)) }
  })
  const kept = rows.filter((row) => row.baseMean >= 12)
  const adjusted = adjust(kept.map((row) => row.pvalue))
  const number = (value: number) => String(Number(value.toPrecision(6)))
  const lines = rows.map((row) => {
    const at = kept.indexOf(row)
    const padj = at < 0 ? '' : number(adjusted[at]!)
    return [row.gene, number(row.baseMean), number(row.log2FoldChange), number(row.lfcSE), number(row.stat), number(row.pvalue), padj].join('\t')
  })
  return ['gene_id\tbaseMean\tlog2FoldChange\tlfcSE\tstat\tpvalue\tpadj', ...lines].join('\n') + '\n'
}

// The upper tail of the standard normal distribution (Abramowitz and Stegun 7.1.26).
function normalTail(value: number): number {
  const x = value / Math.SQRT2
  const t = 1 / (1 + 0.3275911 * x)
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))))
  return 0.5 * poly * Math.exp(-x * x)
}

/** Benjamini-Hochberg adjusted p-values, in the order given. */
function adjust(pvalues: number[]): number[] {
  const order = pvalues.map((value, index) => ({ value, index })).sort((left, right) => right.value - left.value)
  const adjusted = new Array<number>(pvalues.length)
  let smallest = 1
  order.forEach(({ value, index }, rank) => {
    smallest = Math.min(smallest, (value * pvalues.length) / (pvalues.length - rank))
    adjusted[index] = smallest
  })
  return adjusted
}

function jsonContent(source: string): string {
  const random = createRandom('json', source)
  const record = {
    note: 'Example metadata made up by the simulated node.',
    instrument: random.pick(['NovaSeq 6000', 'MinION', 'Orbitrap Exploris']),
    operator: random.pick(['Lena Fischer', 'Jonas Weber']),
    runs: Array.from({ length: 3 + random.int(4) }, (_, index) => ({ id: `run-${index + 1}`, reads: random.int(9_000_000) })),
  }
  return JSON.stringify(record, null, 2) + '\n'
}

/** Bytes `start` to `end` (exclusive) of a binary file, the same for every read. */
export function binaryRange(source: string, start: number, end: number): Uint8Array {
  const bytes = new Uint8Array(Math.max(0, end - start))
  const blockSize = 4096
  for (let block = Math.floor(start / blockSize); block * blockSize < end; block++) {
    const random = createRandom('block', source, block)
    const blockStart = block * blockSize
    for (let offset = 0; offset < blockSize; offset++) {
      const at = blockStart + offset
      const value = random.int(256)
      if (at >= start && at < end) bytes[at - start] = value
    }
  }
  return bytes
}

// A small uncompressed PNG: stored deflate blocks need no compression library.
const imageCache = new Map<string, Uint8Array>()

function imageContent(source: string): Uint8Array {
  const cached = imageCache.get(source)
  if (cached) return cached
  const width = 96
  const height = 64
  const hue = hashParts('hue', source) % 360
  const rows: number[] = []
  for (let y = 0; y < height; y++) {
    rows.push(0)
    for (let x = 0; x < width; x++) {
      const wave = Math.sin((x + hue) / 9) * 12 + height / 2
      const [red, green, blue] = y > wave ? shade(hue, 0.55) : shade(hue + 40, 0.85)
      rows.push(red, green, blue)
    }
  }
  const header = new Uint8Array([0, 0, 0, width, 0, 0, 0, height, 8, 2, 0, 0, 0])
  const png = concat([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', storedZlib(new Uint8Array(rows))),
    chunk('IEND', new Uint8Array()),
  ])
  imageCache.set(source, png)
  return png
}

function shade(hue: number, light: number): [number, number, number] {
  const angle = ((hue % 360) * Math.PI) / 180
  const value = (offset: number) => Math.round(255 * light * (0.6 + 0.4 * Math.cos(angle + offset)))
  return [value(0), value(2.1), value(4.2)]
}

function storedZlib(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array([0x78, 0x01])]
  for (let at = 0; at < data.length; at += 65535) {
    const piece = data.subarray(at, Math.min(data.length, at + 65535))
    const last = at + 65535 >= data.length ? 1 : 0
    parts.push(new Uint8Array([last, piece.length & 255, piece.length >> 8, ~piece.length & 255, (~piece.length >> 8) & 255]), piece)
  }
  let a = 1
  let b = 0
  for (const byte of data) {
    a = (a + byte) % 65521
    b = (b + a) % 65521
  }
  parts.push(bigEndian((b << 16) | a))
  return concat(parts)
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typed = concat([new TextEncoder().encode(type), data])
  return concat([bigEndian(data.length), typed, bigEndian(crc32(typed))])
}

function crc32(data: Uint8Array): number {
  let crc = ~0
  for (const byte of data) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return ~crc >>> 0
}

function bigEndian(value: number): Uint8Array {
  return new Uint8Array([(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255])
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const joined = new Uint8Array(total)
  let at = 0
  for (const part of parts) {
    joined.set(part, at)
    at += part.length
  }
  return joined
}
