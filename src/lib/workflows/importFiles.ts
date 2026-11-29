// What a set of workflow files says before the node checks it: the entry file, its language by
// name and a name for the import. The node's check decides; these only fill the form.
import type { SourceFile, WorkflowLanguage } from '@/lib/api/workflows'

/** Files chosen on this computer, with the entry file and the language chosen for them. */
export interface PickedFiles {
  files: (SourceFile & { size: number })[]
  entry: string
  language: string
}

// Entry files the node looks for first, in this order, at the top of the folder.
const KNOWN_ENTRIES = ['main.nf', 'Snakefile', 'workflow/Snakefile', 'main.wdl', 'workflow.cwl', 'workflow.ga', 'workflow.uwe.yaml']

/** The language a file name names, or null when the name says nothing. */
export function languageOf(path: string): WorkflowLanguage | null {
  const name = path.toLowerCase()
  if (name.endsWith('.uwe.yaml') || name.endsWith('.uwe.yml')) return 'uwe'
  if (name.endsWith('.nf')) return 'nextflow'
  if (name.endsWith('snakefile') || name.endsWith('.smk')) return 'snakemake'
  if (name.endsWith('.cwl')) return 'cwl'
  if (name.endsWith('.wdl')) return 'wdl'
  if (name.endsWith('.ga')) return 'galaxy'
  return null
}

/** The entry file: the one asked for when it is there, else a known entry file, else one whose name names a language. */
export function findEntry(paths: readonly string[], asked = ''): string | null {
  if (asked) return paths.includes(asked) ? asked : null
  const known = KNOWN_ENTRIES.find((entry) => paths.includes(entry))
  if (known) return known
  const top = paths.filter((path) => !path.includes('/'))
  return top.find((path) => languageOf(path)) ?? paths.find((path) => languageOf(path)) ?? (paths.length === 1 ? paths[0]! : null)
}

/** A readable name from a repository, folder or file name: "count-reads" becomes "Count reads". */
export function readableName(text: string): string {
  const base = text.replace(/\/+$/, '').split('/').pop() ?? ''
  const plain = base.replace(/\.(uwe\.ya?ml|nf|smk|cwl|wdl|ga|ya?ml)$/i, '').replace(/[-_]+/g, ' ').trim()
  if (/^(main|workflow|snakefile)$/i.test(plain)) return ''
  return plain ? plain.charAt(0).toUpperCase() + plain.slice(1) : ''
}
