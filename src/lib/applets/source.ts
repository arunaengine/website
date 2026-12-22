// The source of an applet as the Source tab edits it: files read as text or kept whole, the edits of
// a person on top of the commit they read, and the commit the node takes (source.rs). The node takes
// at most 1 MiB in one request body (listener.rs), so a larger commit is said before it is sent.
import type { CommitRequest, SourceTree } from '@/lib/api/applets'
import { formatBytes } from '@/lib/utils'

/** The node's limit for one request body, and so for one commit with its encoding. */
export const COMMIT_LIMIT = 1024 * 1024

export interface SourceFile {
  /** The file as text, or null when it is not UTF-8 text. */
  text: string | null
  bytes: number
}

/** A path and its new text; null removes the path. */
export type Edits = Record<string, string | null>

export type EditKind = 'new' | 'changed' | 'deleted'

const METADATA = /(^|\/)(ro-crate-metadata|aruna-metadata)\.json$/
const BAD_PATH = /(^|\/)\.{1,2}(\/|$)|\/$|\/\/|\\/

/** The files of a source tree as the node answered them, contents as base64. */
export function readTree(tree: SourceTree): Map<string, SourceFile> {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  return new Map(tree.files.map((file) => {
    const raw = Uint8Array.from(atob(file.content ?? ''), (char) => char.charCodeAt(0))
    let text: string | null = null
    try {
      text = decoder.decode(raw)
    } catch {
      // Not text: shown with its size, never changed here.
    }
    return [file.path, { text, bytes: raw.length }]
  }))
}

export function encodeText(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** The metadata files stay with the Dataset; the node refuses them in a commit. */
export function lockedPath(path: string): boolean {
  return METADATA.test(path)
}

// A version serves every file of the folder it is made from, also the Dataset's metadata files.
const DATASET_FILES = ['ro-crate-metadata.json', 'aruna-metadata.json']

/** The folder a version should serve: applet/ when it holds an index.html, else the top. */
export function servedFolder(paths: Iterable<string>): string {
  return [...paths].includes('applet/index.html') ? 'applet' : ''
}

/** Whether a folder, listed by paths below it, holds the Dataset's metadata files at its top. */
export function servesMetadata(paths: Iterable<string>): boolean {
  return [...paths].some((path) => DATASET_FILES.includes(path))
}

/** The edits that differ from the files read, each as new, changed or deleted. */
export function editKinds(files: Map<string, SourceFile>, edits: Edits): Map<string, EditKind> {
  const kinds = new Map<string, EditKind>()
  for (const [path, text] of Object.entries(edits)) {
    const base = files.get(path)
    if (text === null) {
      if (base) kinds.set(path, 'deleted')
    } else if (!base) kinds.set(path, 'new')
    else if (base.text !== text) kinds.set(path, 'changed')
  }
  return kinds
}

/** Why a new file's path is not taken, or null. */
export function pathProblem(path: string, taken: (path: string) => boolean): string | null {
  if (!path) return 'Enter a file path.'
  if (BAD_PATH.test(path)) return 'Use a file path inside the source, such as src/Upload.vue.'
  if (lockedPath(path)) return 'This file belongs to the Dataset and cannot be added here.'
  if (taken(path)) return `${path} exists already. Open it in the file list.`
  return null
}

/** The commit of the edits on top of the commit that was read. */
export function commitBody(base: string, message: string, kinds: Map<string, EditKind>, edits: Edits): CommitRequest {
  const files: CommitRequest['files'] = {}
  for (const path of kinds.keys()) {
    const text = edits[path]
    files[path] = text === null || text === undefined ? null : encodeText(text)
  }
  return { base, message, files }
}

const sentBytes = (body: CommitRequest) => new TextEncoder().encode(JSON.stringify(body)).length

/** What stops a commit that the node would refuse for its size, or null when it fits. */
export function sizeProblem(body: CommitRequest): string | null {
  const size = sentBytes(body)
  if (size <= COMMIT_LIMIT) return null
  const sizes = Object.entries(body.files).map(([path, content]) => ({ path, bytes: content ? Math.floor((content.length * 3) / 4) - (content.match(/=+$/)?.[0].length ?? 0) : 0 }))
  const largest = sizes.sort((a, b) => b.bytes - a.bytes)[0]
  const said = `This commit takes ${formatBytes(size)} to send. The node takes at most ${formatBytes(COMMIT_LIMIT)} in one commit.${largest ? ` ${largest.path} is ${formatBytes(largest.bytes)}.` : ''}`
  const alone = largest !== undefined && sentBytes({ ...body, files: { [largest.path]: body.files[largest.path] ?? null } }) > COMMIT_LIMIT
  return `${said} ${alone ? 'A file this large cannot be committed here.' : 'Commit fewer files at a time.'}`
}

/** The words after main was read again: whether it moved, and which edited files changed there. */
export function readAgainNote(before: { commit: string; files: Map<string, SourceFile> } | null, after: { commit: string; files: Map<string, SourceFile> }, edits: Edits): string | null {
  if (!before) return null
  if (before.commit === after.commit) return 'Main has not moved.'
  const touched = Object.keys(edits).filter((path) => before.files.get(path)?.text !== after.files.get(path)?.text).sort()
  const moved = `Main moved to ${after.commit.slice(0, 7)}.`
  if (!touched.length) return `${moved} Your edits are on top of it.`
  return `${moved} ${touched.join(', ')} also changed there. Your text stays; compare it before you commit.`
}

/** The editor's highlighting for a path; plain text for anything it does not know. */
export function editorLanguage(path: string): 'python' | 'javascript' | 'typescript' | 'html' | 'css' | 'shell' | 'text' {
  if (/\.(m?js|cjs|json)$/.test(path)) return 'javascript'
  if (/\.m?ts$/.test(path)) return 'typescript'
  if (/\.(html?|vue|svelte|svg|xml)$/.test(path)) return 'html'
  if (/\.css$/.test(path)) return 'css'
  if (/\.py$/.test(path)) return 'python'
  if (/\.(sh|bash)$/.test(path)) return 'shell'
  return 'text'
}
