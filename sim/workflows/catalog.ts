// The example tool catalog: uwe tool definitions per group, their summaries and the port match of suggest.
import type { ToolCuration, ToolSummary } from '../../src/lib/api/workflows'
import type { InputPortDef, OutputPortDef } from '../../src/lib/workflows/portCompat'

export const EDAM = {
  fastq: 'http://edamontology.org/format_1930',
  fasta: 'http://edamontology.org/format_1929',
  bam: 'http://edamontology.org/format_2572',
  vcf: 'http://edamontology.org/format_3016',
  gtf: 'http://edamontology.org/format_2306',
  html: 'http://edamontology.org/format_2331',
  tsv: 'http://edamontology.org/format_3475',
  json: 'http://edamontology.org/format_3464',
  zip: 'http://edamontology.org/format_3987',
  csv: 'http://edamontology.org/format_3752',
}

/** A tool definition as uwe's tool-definition crate writes it, with the fields the catalog reads. */
export interface ToolDefinition {
  id: string
  version: string
  title: string
  description?: string
  image?: { name: string }
  curation: ToolCuration
  source: { kind: string; address?: string }
  inputs: InputPortDef[]
  outputs: OutputPortDef[]
  parameters?: Record<string, unknown>
  operations: string[]
  workflow?: boolean
}

export interface ToolRecord {
  groupId: string
  definition: ToolDefinition
}

const file = (name: string, format: string, extra: Partial<InputPortDef> = {}): InputPortDef => ({ name, kind: 'file', formats: [format], required: true, ...extra })
const made = (name: string, format: string, extra: Partial<OutputPortDef> = {}): OutputPortDef => ({ name, kind: 'file', format: { terms: [format] }, ...extra })
const threads = { type: 'object', properties: { threads: { type: 'integer', minimum: 1, default: 4, title: 'Threads' } } }

/** The tools every example group holds, curated or not, as the node's catalog would answer them. */
export const BASE_TOOLS: ToolDefinition[] = [
  {
    id: 'fastp', version: '0.23.4', title: 'fastp', description: 'Trims adapters and low quality ends of reads.', image: { name: 'quay.io/biocontainers/fastp:0.23.4--hadf994f_2' },
    curation: 'curated', source: { kind: 'container' }, operations: ['http://edamontology.org/operation_3192'],
    inputs: [file('reads', EDAM.fastq, { cardinality: 'pair' })],
    outputs: [made('trimmed', EDAM.fastq, { cardinality: 'pair' }), made('report', EDAM.html), made('stats', EDAM.json)],
    parameters: { type: 'object', properties: { qualified_quality_phred: { type: 'integer', default: 15, title: 'Lowest base quality' }, ...threads.properties } },
  },
  {
    id: 'fastqc', version: '0.12.1', title: 'FastQC', description: 'Checks the quality of raw reads.', image: { name: 'quay.io/biocontainers/fastqc:0.12.1--hdfd78af_0' },
    curation: 'curated', source: { kind: 'container' }, operations: ['http://edamontology.org/operation_3218'],
    inputs: [file('reads', EDAM.fastq, { cardinality: 'list' })],
    outputs: [made('report', EDAM.html), made('data', EDAM.zip)],
    parameters: threads,
  },
  {
    id: 'multiqc', version: '1.21', title: 'MultiQC', description: 'Collects the reports of many tools into one page.', image: { name: 'quay.io/biocontainers/multiqc:1.21--pyhdfd78af_0' },
    curation: 'curated', source: { kind: 'container' }, operations: ['http://edamontology.org/operation_2428'],
    inputs: [{ name: 'reports', kind: 'file', cardinality: 'list', formats: [EDAM.html, EDAM.zip, EDAM.json], required: true }],
    outputs: [made('report', EDAM.html)],
  },
  {
    id: 'star', version: '2.7.11b', title: 'STAR', description: 'Aligns RNA-seq reads to a genome.', image: { name: 'quay.io/biocontainers/star:2.7.11b--h43eeafb_0' },
    curation: 'curated', source: { kind: 'container' }, operations: ['http://edamontology.org/operation_3198'],
    inputs: [file('reads', EDAM.fastq, { cardinality: 'pair' }), { name: 'index', kind: 'directory', required: true }],
    outputs: [made('aligned', EDAM.bam, { guarantees: [{ sorted: 'coordinate' }] }), made('log', EDAM.tsv)],
    parameters: threads,
  },
  {
    id: 'featurecounts', version: '2.0.6', title: 'featureCounts', description: 'Counts reads per gene.', image: { name: 'quay.io/biocontainers/subread:2.0.6--he4a0461_0' },
    curation: 'curated', source: { kind: 'container' }, operations: ['http://edamontology.org/operation_3793'],
    inputs: [{ name: 'alignments', kind: 'file', cardinality: 'list', formats: [EDAM.bam], required: true }, file('annotation', EDAM.gtf)],
    outputs: [made('counts', EDAM.tsv), made('summary', EDAM.tsv)],
  },
  {
    id: 'salmon', version: '1.10.3', title: 'Salmon', description: 'Quantifies transcripts without an alignment.', image: { name: 'quay.io/biocontainers/salmon:1.10.3--h6dccd9a_2' },
    curation: 'imported', source: { kind: 'nextflow', address: 'salmon/1.10.3/modules/salmon/main.nf' }, operations: ['http://edamontology.org/operation_3800'],
    inputs: [file('reads', EDAM.fastq, { cardinality: 'pair' }), { name: 'index', kind: 'directory', required: true }],
    outputs: [made('quant', EDAM.tsv)],
  },
  {
    id: 'samtools-sort', version: '1.19', title: 'SAMtools sort', description: 'Sorts alignments by coordinate.', image: { name: 'quay.io/biocontainers/samtools:1.19--h50ea8bc_0' },
    curation: 'curated', source: { kind: 'container' }, operations: ['http://edamontology.org/operation_3802'],
    inputs: [file('alignments', EDAM.bam)],
    outputs: [made('sorted', EDAM.bam, { guarantees: [{ sorted: 'coordinate' }, 'indexed'] })],
  },
  {
    id: 'bcftools-call', version: '1.19', title: 'bcftools call', description: 'Calls variants from sorted alignments.', image: { name: 'quay.io/biocontainers/bcftools:1.19--h8b25389_0' },
    curation: 'imported', source: { kind: 'snakemake', address: 'bcftools-call/1.19/rules/call.smk' }, operations: ['http://edamontology.org/operation_3227'],
    inputs: [file('alignments', EDAM.bam, { conditions: [{ sorted: 'coordinate' }] }), file('reference', EDAM.fasta)],
    outputs: [made('calls', EDAM.vcf)],
  },
  {
    id: 'plot-counts', version: '0.1.0', title: 'Plot counts', description: 'Draws a heat map of gene counts. Written in the group, not checked.',
    curation: 'unchecked', source: { kind: 'other' }, operations: [],
    inputs: [file('counts', EDAM.tsv)],
    outputs: [{ name: 'plot', kind: 'file' }],
  },
]

export function toolSummary(tool: ToolRecord): ToolSummary {
  const definition = tool.definition
  return {
    tool_id: definition.id,
    version: definition.version,
    title: definition.title,
    description: definition.description ?? null,
    language: (definition.source.kind as ToolSummary['language']) ?? null,
    group_id: tool.groupId,
    curation: definition.curation,
    image: definition.image?.name ?? null,
    workflow: definition.workflow ?? false,
    inputs: definition.inputs,
    outputs: definition.outputs,
    parameters: definition.parameters ?? null,
    operations: definition.operations,
  }
}

export function seedTools(groupIds: readonly string[]): ToolRecord[] {
  return groupIds.flatMap((groupId) => BASE_TOOLS.map((definition) => ({ groupId, definition })))
}

/** The definition of a catalog write: uwe needs `id`, `version` and `title`. */
export function readDefinition(value: unknown): ToolDefinition | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const text = (key: string) => (typeof raw[key] === 'string' && (raw[key] as string).trim() ? (raw[key] as string).trim() : null)
  const id = text('id')
  const version = text('version')
  const title = text('title')
  if (!id || !version || !title) return null
  const curation = raw.curation === 'curated' || raw.curation === 'imported' ? raw.curation : 'unchecked'
  const source = raw.source && typeof raw.source === 'object' ? (raw.source as ToolDefinition['source']) : { kind: 'other' }
  return {
    ...(raw as Partial<ToolDefinition>),
    id,
    version,
    title,
    curation,
    source,
    inputs: Array.isArray(raw.inputs) ? (raw.inputs as InputPortDef[]) : [],
    outputs: Array.isArray(raw.outputs) ? (raw.outputs as OutputPortDef[]) : [],
    operations: Array.isArray(raw.operations) ? (raw.operations as string[]) : [],
  }
}

export interface PortQuery {
  direction: 'next' | 'previous'
  kind: unknown
  formats: string[]
}

/** The port of a tool that fits the asked port, `fits` when a format is shared and `unknown` when either names none. */
export function portFit(tool: ToolDefinition, query: PortQuery): { port: string; fit: 'fits' | 'unknown'; scatter: boolean } | null {
  const kind = JSON.stringify(query.kind)
  const ports = query.direction === 'next'
    ? tool.inputs.map((port) => ({ name: port.name, kind: port.kind, formats: port.formats ?? [], list: port.cardinality === 'list' }))
    : tool.outputs.map((port) => ({ name: port.name, kind: port.kind, formats: port.format && 'terms' in port.format ? port.format.terms : [], list: port.cardinality === 'list' }))
  let best: { port: string; fit: 'fits' | 'unknown'; scatter: boolean } | null = null
  for (const port of ports) {
    if (JSON.stringify(port.kind) !== kind) continue
    if (!query.formats.length || !port.formats.length) {
      best ??= { port: port.name, fit: 'unknown', scatter: false }
      continue
    }
    if (port.formats.some((format) => query.formats.includes(format))) return { port: port.name, fit: 'fits', scatter: false }
  }
  return best
}
