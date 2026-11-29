// The files of the example workflows: a composed one built in the Studio, imported code with a
// sample sheet, one with problems and a small CWL tool. Plain text, so a check reads them as uploads.
import type { SourceFile, WorkflowLanguage } from '../../src/lib/api/workflows'

export interface ExampleVersion {
  message: string | null
  files: SourceFile[]
  entrypoint: string
}

export interface ExampleWorkflow {
  key: string
  name: string
  description: string
  language: WorkflowLanguage
  visibility: 'group' | 'public'
  versions: ExampleVersion[]
}

const FASTQ = 'http://edamontology.org/format_1930'
const GTF = 'http://edamontology.org/format_2306'

const readQuality = (withReport: boolean, threads: number) => `uwe_version: "1"
name: read-quality
description: Trims reads and checks their quality.
inputs:
  reads:
    type: file
    pair: true
    formats:
      - ${FASTQ}
    description: The two read files of one sample.
steps:
  trim:
    tool: fastp
    version: 0.23.4
    parameters:
      threads: ${threads}
    in:
      reads: reads
  check:
    tool: fastqc
    version: 0.12.1
    in:
      reads: trim/trimmed
${withReport ? `  report:
    tool: multiqc
    version: "1.21"
    in:
      reports: check/report
` : ''}outputs:
  trimmed: trim/trimmed
${withReport ? '  report: report/report\n' : '  quality: check/report\n'}`

const variantDraft = `uwe_version: "1"
name: variant-calls
description: Calls variants from paired reads. A draft that does not check yet.
inputs:
  reads:
    type: file
    pair: true
    formats:
      - ${FASTQ}
  reference:
    type: file
    formats:
      - http://edamontology.org/format_1929
steps:
  align:
    tool: bwa-mem2
    version: 2.2.1
    in:
      reads: reads
  count:
    tool: featurecounts
    version: 2.0.6
    in:
      annotation: reference
outputs:
  counts: count/counts
`

const rnaseq = (strand: boolean) => `#!/usr/bin/env nextflow
nextflow.enable.dsl = 2

params.input = null
params.genome_index = null
params.annotation = null
params.outdir = 'results'
${strand ? "params.strandedness = 'reverse'\n" : ''}
process FASTP {
    container 'quay.io/biocontainers/fastp:0.23.4--hadf994f_2'
    input:
    tuple val(sample), path(reads)
    output:
    tuple val(sample), path('*.trimmed.fastq.gz'), emit: reads
    script:
    """
    fastp -i \${reads[0]} -I \${reads[1]} -o \${sample}_1.trimmed.fastq.gz -O \${sample}_2.trimmed.fastq.gz
    """
}

process STAR_ALIGN {
    container 'quay.io/biocontainers/star:2.7.11b--h43eeafb_0'
    input:
    tuple val(sample), path(reads)
    path index
    output:
    path '*.bam', emit: bam
    script:
    """
    STAR --genomeDir \${index} --readFilesIn \${reads} --outSAMtype BAM SortedByCoordinate --outFileNamePrefix \${sample}.
    """
}

process FEATURECOUNTS {
    container 'quay.io/biocontainers/subread:2.0.6--he4a0461_0'
    input:
    path bams
    path annotation
    output:
    path 'counts.tsv'
    script:
    """
    featureCounts -a \${annotation} -o counts.tsv \${bams}
    """
}

workflow {
    samples = Channel.fromPath(params.input).splitCsv(header: true).map { row -> tuple(row.sample, [file(row.fastq_1), file(row.fastq_2)]) }
    FASTP(samples)
    STAR_ALIGN(FASTP.out.reads, params.genome_index)
    FEATURECOUNTS(STAR_ALIGN.out.bam.collect(), params.annotation)
}
`

const rnaseqSchema = (strand: boolean) => JSON.stringify({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'RNA-seq counts',
  type: 'object',
  $defs: {
    input_output_options: {
      title: 'Input and output',
      type: 'object',
      required: ['input', 'genome_index', 'annotation'],
      properties: {
        input: { type: 'string', format: 'file-path', mimetype: 'text/csv', schema: 'assets/schema_input.json', description: 'A sample sheet with one row per sample.' },
        genome_index: { type: 'string', format: 'directory-path', description: 'The STAR index of the genome.' },
        annotation: { type: 'string', format: 'file-path', fileFormat: [GTF], description: 'The gene annotation as GTF.' },
        outdir: { type: 'string', format: 'directory-path', default: 'results' },
      },
    },
    ...(strand ? {
      analysis_options: {
        title: 'Analysis',
        type: 'object',
        properties: {
          strandedness: { type: 'string', enum: ['auto', 'unstranded', 'forward', 'reverse'], default: 'reverse', description: 'Strand orientation of the sequencing library.' },
          min_mapped_reads: { type: 'integer', minimum: 0, maximum: 100, default: 5, description: 'Samples with fewer mapped reads, in percent, are left out.', hidden: true },
        },
      },
    } : {}),
  },
  allOf: [{ $ref: '#/$defs/input_output_options' }, ...(strand ? [{ $ref: '#/$defs/analysis_options' }] : [])],
}, null, 2)

const sheetSchema = JSON.stringify({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'array',
  items: {
    type: 'object',
    required: ['sample', 'fastq_1'],
    properties: {
      sample: { type: 'string', pattern: '^\\S+$' },
      fastq_1: { type: 'string', format: 'file-path', pattern: '^\\S+\\.f(ast)?q\\.gz$' },
      fastq_2: { type: 'string', format: 'file-path', pattern: '^\\S+\\.f(ast)?q\\.gz$' },
      condition: { type: 'string', enum: ['control', 'drought', 'heat'] },
    },
  },
}, null, 2)

const amplicons = `configfile: "config.yaml"

rule all:
    input: "results/asv_table.tsv"

rule trim_primers:
    input: config["reads"]
    output: "trimmed/{sample}.fastq.gz"
    shell: "cutadapt -g {config[primer]} -o {output} {input}"

rule denoise:
    input: rules.trim_primers.output
    output: "results/asv_table.tsv"
    script: "scripts/denoise.R"

rule plot:
    input: rules.denoise.output
    output: "results/richness.png"
`

const hello = `cwlVersion: v1.2
class: CommandLineTool
baseCommand: echo
inputs:
  message:
    type: string
    default: Hello from the simulated node
    inputBinding:
      position: 1
outputs:
  said:
    type: stdout
stdout: said.txt
`

const text = (path: string, content: string): SourceFile => ({ path, content })

export const EXAMPLES: ExampleWorkflow[] = [
  {
    key: 'quality', name: 'Read quality', description: 'Trims paired reads with fastp and checks them with FastQC and MultiQC.', language: 'uwe', visibility: 'public',
    versions: [
      { message: 'First version from the Studio', files: [text('workflow.uwe.yaml', readQuality(false, 4))], entrypoint: 'workflow.uwe.yaml' },
      { message: 'Adds a MultiQC report', files: [text('workflow.uwe.yaml', readQuality(true, 4))], entrypoint: 'workflow.uwe.yaml' },
      { message: 'Uses eight threads for trimming', files: [text('workflow.uwe.yaml', readQuality(true, 8))], entrypoint: 'workflow.uwe.yaml' },
    ],
  },
  {
    key: 'rnaseq', name: 'RNA-seq counts', description: 'Counts reads per gene from a sample sheet. Imported from Nextflow files.', language: 'nextflow', visibility: 'group',
    versions: [
      { message: 'Imported from uploaded files', entrypoint: 'main.nf', files: [text('main.nf', rnaseq(false)), text('nextflow_schema.json', rnaseqSchema(false)), text('assets/schema_input.json', sheetSchema)] },
      { message: 'Adds the strandedness parameter', entrypoint: 'main.nf', files: [text('main.nf', rnaseq(true)), text('nextflow_schema.json', rnaseqSchema(true)), text('assets/schema_input.json', sheetSchema)] },
    ],
  },
  {
    key: 'amplicons', name: 'Soil amplicons', description: 'Denoises amplicon reads into a table of sequence variants.', language: 'snakemake', visibility: 'group',
    versions: [{ message: 'Imported from the bucket', entrypoint: 'Snakefile', files: [text('Snakefile', amplicons), text('config.yaml', 'reads: raw/S01_R1.fastq\nprimer: GTGYCAGCMGCCGCGGTAA\n')] }],
  },
  {
    key: 'variants', name: 'Variant calls', description: 'A draft that names a tool the catalog does not hold.', language: 'uwe', visibility: 'group',
    versions: [{ message: 'Draft', files: [text('workflow.uwe.yaml', variantDraft)], entrypoint: 'workflow.uwe.yaml' }],
  },
  {
    key: 'hello', name: 'Say hello', description: 'A one step CWL tool for a first run.', language: 'cwl', visibility: 'group',
    versions: [{ message: null, files: [text('hello.cwl', hello)], entrypoint: 'hello.cwl' }],
  },
]
