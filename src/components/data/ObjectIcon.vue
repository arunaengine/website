<script setup lang="ts">
import {
  Folder,
  FileText,
  FileJson,
  FileSpreadsheet,
  FileArchive,
  FileImage,
  FileAudio,
  FileVideo,
  FileCode2,
  Binary,
  Dna,
  File,
} from '@lucide/vue'
import { computed, type Component } from 'vue'

// An icon in the color of the file's kind; folders are filled in the site's blue. The kind is the
// tooltip.
const props = defineProps<{ name: string; folder?: boolean; class?: string }>()

const KINDS: [string[], Component, string][] = [
  [['fa', 'fasta', 'fna'], Dna, 'genome sequence'],
  [['faa'], Dna, 'protein sequences'],
  [['ffn', 'frn'], Dna, 'gene sequences'],
  [['fq', 'fastq'], Dna, 'sequencing reads'],
  [['sam', 'bam', 'cram', 'paf'], Dna, 'alignment'],
  [['embl', 'gb', 'gbk', 'gbff'], FileText, 'EMBL or GenBank annotation'],
  [['gff', 'gff3', 'gtf', 'bed'], FileText, 'GFF3 annotation'],
  [['csv', 'tsv', 'xlsx', 'parquet', 'vcf'], FileSpreadsheet, 'table'],
  [['json', 'jsonld'], FileJson, 'JSON'],
  [['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'tiff', 'bmp'], FileImage, 'image'],
  [['mp4', 'mkv', 'webm', 'mov', 'avi'], FileVideo, 'video'],
  [['mp3', 'wav', 'flac', 'ogg'], FileAudio, 'audio'],
  [['py', 'r', 'js', 'ts', 'sh', 'rs', 'ipynb'], FileCode2, 'code'],
  [['nc', 'h5', 'hdf5', 'bin'], Binary, 'binary data'],
  [['zip', 'tar', 'gz', 'zst', 'xz', '7z', 'bz2'], FileArchive, 'archive'],
  [['pdf', 'txt', 'md', 'log'], FileText, 'text'],
]
// Sequences and tables are what people look for, so they stand out; text stays quiet.
const COLORS = new Map<Component, string>([
  [Dna, 'text-sky-700 dark:text-aruna-aqua'],
  [FileSpreadsheet, 'text-status-ok'],
  [FileImage, 'text-aruna-indigo dark:text-indigo-300'],
  [FileVideo, 'text-aruna-indigo dark:text-indigo-300'],
  [FileCode2, 'text-sky-700 dark:text-aruna-sky'],
  [FileJson, 'text-cyan-800 dark:text-aruna-aqua'],
  [FileArchive, 'text-status-warn'],
])
const colorOf = (icon: Component) => COLORS.get(icon) ?? 'text-muted-foreground'
const COMPRESSED = ['gz', 'zst', 'xz', 'bz2']
const kindOf = (ext: string) => KINDS.find(([exts]) => exts.includes(ext))

const pick = computed<{ icon: Component; kind: string; color: string }>(() => {
  if (props.folder) return { icon: Folder, kind: 'folder', color: 'fill-primary/25 text-primary' }
  const parts = props.name.toLowerCase().split('.').slice(1)
  const ext = parts.at(-1) ?? ''
  // A compressed sequence or table keeps the icon of what it holds.
  const inner = COMPRESSED.includes(ext) && parts.length > 1 ? kindOf(parts.at(-2)!) : undefined
  if (inner && inner[1] !== FileArchive) return { icon: inner[1], kind: `compressed ${inner[2]}`, color: colorOf(inner[1]) }
  const found = kindOf(ext)
  return { icon: found?.[1] ?? File, kind: found?.[2] ?? 'file', color: found ? colorOf(found[1]) : 'text-muted-foreground' }
})
</script>

<template>
  <span class="inline-flex shrink-0" :title="pick.kind">
    <component :is="pick.icon" :class="[pick.color, $props.class]" aria-hidden="true" />
  </span>
</template>
