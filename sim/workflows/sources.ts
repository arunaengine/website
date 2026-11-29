// Turns the one source of a new version into its files, with the refusals of the node's import.
import type { SourceFile, WorkflowLanguage } from '../../src/lib/api/workflows'
import type { Context } from '../context'
import { refuse } from '../router'
import type { Person } from '../world'
import type { ToolRecord } from './catalog'
import { inspectComposed, inspectFiles, type Inspection } from './check'
import { detectLanguage } from './languages'
import { fetchRepository, inferEntry } from './repositories'

export interface SourceBody {
  git?: { url: string; revision?: string; path?: string; entrypoint?: string }
  objects?: { bucket: string; prefix?: string; keys?: string[]; node_id?: string | null; entrypoint?: string }
  upload?: { files: Array<SourceFile & { encoding?: string }>; entrypoint: string }
  wir?: unknown
  uwe_yaml?: string
}

export interface ReadSource {
  language: WorkflowLanguage
  files: SourceFile[]
  entrypoint: string
  uweYaml: string | null
  /** The commit a Git source was read at. */
  commit?: string | null
}

const KINDS = ['git', 'objects', 'upload', 'wir', 'uwe_yaml'] as const
const MAX_FILES = 1024
const MAX_BYTES = 64 << 20
const UWE_ENTRY = 'workflow.uwe.yaml'
const WIR_ENTRY = 'workflow.wir.json'
const MISMATCH = 'a composed workflow takes only .uwe.yaml versions, and a .uwe.yaml text only a composed workflow'

/** The files of exactly one source; `fixed` is the language of the workflow a version joins. */
export function readSource(context: Context, person: Person, body: SourceBody, asked: WorkflowLanguage | undefined, fixed?: WorkflowLanguage): ReadSource {
  const named = KINDS.filter((kind) => body[kind] !== undefined)
  if (named.length !== 1) refuse(400, 'name exactly one source: git, objects, upload, wir or uwe_yaml')
  const kind = named[0]!
  if (kind === 'uwe_yaml') {
    if (fixed && fixed !== 'uwe') refuse(400, MISMATCH)
    if (typeof body.uwe_yaml !== 'string' || !body.uwe_yaml.trim()) refuse(400, 'the .uwe.yaml text is empty')
    return { language: 'uwe', files: [{ path: UWE_ENTRY, content: body.uwe_yaml }], entrypoint: UWE_ENTRY, uweYaml: body.uwe_yaml }
  }
  if (fixed === 'uwe') refuse(400, MISMATCH)
  if (kind === 'wir') return { language: 'wir', files: [{ path: WIR_ENTRY, content: JSON.stringify(body.wir, null, 2) }], entrypoint: WIR_ENTRY, uweYaml: null }
  const { files, entrypoint, commit = null }: { files: SourceFile[]; entrypoint: string; commit?: string | null } = kind === 'upload' ? uploaded(body.upload!) : kind === 'git' ? fetchRepository(body.git!) : bucketFiles(context, person, body.objects!)
  const entry = files.find((file) => file.path === entrypoint) ?? refuse(400, `the entry file ${entrypoint} is not among the files`)
  const language = asked ?? fixed ?? detectLanguage(entrypoint, entry.content) ?? refuse(400, 'the language of the workflow is not known')
  if (language === 'uwe') refuse(400, MISMATCH)
  if (fixed && language !== fixed) refuse(400, `the files are ${language}, the workflow is ${fixed}`)
  return { language, files, entrypoint, uweYaml: null, commit }
}

export function inspectSource(source: ReadSource, catalog: readonly ToolRecord[], version: number): Inspection {
  if (source.language === 'uwe') return inspectComposed(source.uweYaml ?? '', catalog)
  return inspectFiles(source.language, source.files, source.entrypoint, String(version))
}

function checkPath(path: string) {
  if (!path || path.startsWith('/') || path.split('/').some((part) => part === '..' || part === '')) refuse(400, `the path ${path || '(empty)'} leaves the workflow folder`)
}

function uploaded(upload: { files: Array<SourceFile & { encoding?: string }>; entrypoint: string }): { files: SourceFile[]; entrypoint: string } {
  if (!Array.isArray(upload.files) || !upload.files.length) refuse(400, 'the upload holds no files')
  const files = upload.files.map((file) => {
    checkPath(file.path)
    if (file.encoding !== 'base64') return { path: file.path, content: file.content }
    try {
      return { path: file.path, content: new TextDecoder('utf-8', { fatal: false }).decode(Uint8Array.from(atob(file.content), (char) => char.charCodeAt(0))) }
    } catch {
      return refuse(400, `${file.path} is no base64 text`)
    }
  })
  return { files, entrypoint: upload.entrypoint }
}

// Objects are read on the node that holds the bucket, with READ on each object.
export function bucketFiles(context: Context, person: Person, objects: NonNullable<SourceBody['objects']>): { files: SourceFile[]; entrypoint: string } {
  const { state } = context
  if (objects.node_id && objects.node_id !== context.node.id) refuse(400, 'the bucket is read on the node that holds it; send the import there')
  const bucket = state.bucket(objects.bucket)
  if (!state.group(bucket.groupId).members.includes(person.id)) refuse(403, 'Forbidden')
  state.requireOwner(bucket, context.node, context.url.pathname)
  const prefix = objects.prefix ?? ''
  const keys = objects.keys?.length ? objects.keys : state.store.listVersions(bucket, prefix).filter((entry) => !entry.deleteMarker).map((entry) => entry.key)
  const unique = [...new Set(keys)]
  if (!unique.length) refuse(400, 'no object holds a workflow file')
  // The node's limits (import.rs ObjectFilesOperation): counted before a byte is read.
  if (unique.length > MAX_FILES) refuse(400, `the bucket source exceeds the limit of ${MAX_FILES} files`)
  const heads = unique.map((key) => state.store.head(bucket, key))
  if (heads.reduce((sum, head) => sum + (head?.size ?? 0), 0) > MAX_BYTES) refuse(400, `the workflow files exceed the limit of ${MAX_BYTES} bytes`)
  const files = unique.map((key, index) => {
    const head = heads[index]
    if (!head || head.deleteMarker) refuse(400, `the object ${key}: not found`)
    return { path: key.slice(prefix.length).replace(/^\/+/, '') || key, content: new TextDecoder().decode(state.store.read(head, 0, head.size)) }
  })
  return { files, entrypoint: inferEntry(files, objects.entrypoint) }
}
