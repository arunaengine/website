// The Git repositories the simulated node can fetch, by address, and the refusals of the node's
// egress Git fetch (aruna runtime/egress git_fetch.rs, ops-work workflows/import.rs) for the others.
import type { SourceFile } from '../../src/lib/api/workflows'
import { hashParts } from '../random'
import { refuse } from '../router'

const HELLO = 'process HELLO {\n  script:\n  "echo hello"\n}\nworkflow {\n  HELLO()\n}\n'
const SNAKEFILE = 'rule all:\n    input: "counts.tsv"\n\nrule count:\n    output: "counts.tsv"\n    shell: "echo 1 > {output}"\n'
// Bytes of a picture: no UTF-8 text, so the node stores and returns them as base64.
const PICTURE = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0xff, 0x00))
const LIMIT = 64 << 20

interface Repository {
  files: SourceFile[]
  /** Bytes the repository holds beyond its files, for one above the limit. */
  extraBytes?: number
}

const REPOSITORIES: Record<string, Repository> = {
  'github.com/nf-core/demo': { files: [{ path: 'main.nf', content: HELLO }, { path: 'nextflow.config', content: 'params.input = null\n' }] },
  'github.com/nf-core/rnaseq': { files: [{ path: 'main.nf', content: HELLO }, { path: 'nextflow.config', content: 'params.input = null\n' }, { path: 'conf/base.config', content: 'process.cpus = 4\n' }] },
  'github.com/lab/count-reads': {
    files: [
      { path: 'main.nf', content: HELLO },
      { path: 'nextflow.config', content: 'process.cpus = 2\n' },
      { path: 'README.md', content: '# Count reads\n' },
      { path: 'docs/logo.png', content: PICTURE, encoding: 'base64' },
    ],
  },
  'git.example.org/plant/count-reads': { files: [{ path: 'workflow/Snakefile', content: SNAKEFILE }, { path: 'README.md', content: '# Count reads\n' }] },
  'github.com/lab/huge': { files: [{ path: 'main.nf', content: HELLO }], extraBytes: 70 << 20 },
}
const PRIVATE = new Set(['github.com/lab/private'])
const UNREACHABLE = new Set(['git.unreachable.example.org'])
// Hosts the egress screen refuses, as an internal or a private address resolves.
const BLOCKED = new Set(['git.lab.internal', 'localhost'])
const ENTRIES = ['main.nf', 'Snakefile', 'workflow/Snakefile', 'workflow.uwe.yaml', 'workflow.wir.json']

/** The named entry file, the only file, or the one standard entry file (import.rs infer_entrypoint). */
export function inferEntry(files: SourceFile[], explicit?: string): string {
  if (explicit) return explicit
  if (files.length === 1) return files[0]!.path
  const found = ENTRIES.filter((entry) => files.some((file) => file.path === entry))
  return found.length === 1 ? found[0]! : refuse(400, 'name the entry file of a workflow with several files')
}

export interface Fetched {
  files: SourceFile[]
  entrypoint: string
  commit: string
}

/** Fetches a repository the node knows, or refuses as the node's Git fetch does. */
export function fetchRepository(git: { url: string; revision?: string; path?: string; entrypoint?: string }): Fetched {
  let url: URL
  try {
    url = new URL(git.url)
  } catch {
    return refuse(400, 'the Git URL: relative URL without a base')
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) refuse(400, 'the Git URL must be an https address without credentials')
  const named = (text?: string) => text === undefined || (Boolean(text) && !text.startsWith('-') && !text.includes('..') && !/\s/.test(text))
  if (!named(git.revision)) refuse(400, 'the Git revision is no name')
  for (const path of [git.path, git.entrypoint]) if (path !== undefined && (!path || path.startsWith('/') || path.split('/').includes('..'))) refuse(400, `the path ${path || '(empty)'} leaves the workflow folder`)
  if (BLOCKED.has(url.hostname)) refuse(400, `host \`${url.hostname}\` resolved to no allowed address`)
  if (UNREACHABLE.has(url.hostname)) refuse(503, 'Git request: connection timed out')
  const address = `${url.hostname}${url.pathname.replace(/\.git$/, '').replace(/\/+$/, '')}`
  if (PRIVATE.has(address)) refuse(400, 'Git repository requires authentication')
  const repository = REPOSITORIES[address] ?? refuse(400, 'Git repository was not found')
  const folder = git.path ? `${git.path.replace(/\/+$/, '')}/` : ''
  const files = repository.files.filter((file) => file.path.startsWith(folder)).map((file) => ({ ...file, path: file.path.slice(folder.length) }))
  const size = files.reduce((sum, file) => sum + new TextEncoder().encode(file.content).length, 0) + (repository.extraBytes ?? 0)
  if (size > LIMIT) refuse(400, `the files hold ${size} bytes, above the limit of ${LIMIT}`)
  const entrypoint = inferEntry(files, git.entrypoint)
  if (!files.some((file) => file.path === entrypoint)) refuse(400, `the entry file ${entrypoint} is not among the files`)
  return { files, entrypoint, commit: (hashParts(address, git.revision ?? 'HEAD') >>> 0).toString(16).padStart(8, '0').repeat(5) }
}
