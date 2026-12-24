// Where a notebook and its files live in the workspace bucket, and the working
// copy the browser keeps between saves. Every PUT is a kept version; the
// portal saves on demand and two seconds after the last change.
import type { NotebookAruna, NotebookMount } from './nbformat'
import { dependencyFileName } from './runtimes'

export const NOTEBOOK_PREFIX = 'notebooks/'
export const NOTEBOOK_SUFFIX = '.ipynb'
/** The kernel's working directory; the bucket is mounted in a folder below it. */
export const SESSION_WORKDIR = '/work'
/** What a notebook without a stored choice ran with: the data/ folder of its bucket. */
export const STORED_MOUNT: NotebookMount = { prefix: 'data/', path: '/work/data' }
/** A new notebook mirrors its whole bucket. */
export const NEW_MOUNT: NotebookMount = { prefix: '', path: '/work/data' }
export const AUTOSAVE_DELAY_MS = 2_000

/** A typed bucket folder as a key prefix: empty for the whole bucket, else `/` terminated. */
export function mountPrefix(folder: string): string {
  const clean = folder.trim().split('/').filter(Boolean).join('/')
  return clean ? `${clean}/` : ''
}

/** Where the bucket appears in the kernel, cleaned; older notebooks kept the data/ folder. */
export function notebookMount(meta: Pick<NotebookAruna, 'mount'> | null | undefined): NotebookMount {
  const mount = meta?.mount
  if (!mount || typeof mount.prefix !== 'string' || typeof mount.path !== 'string') return STORED_MOUNT
  const path = `/${mount.path.split('/').filter(Boolean).join('/')}`
  const bare = path === '/' || path === SESSION_WORKDIR
  return { prefix: mountPrefix(mount.prefix), path: bare ? STORED_MOUNT.path : path }
}

/** The mount folder relative to the working directory, for example `data`. */
export function mountFolder(mount: NotebookMount): string {
  return mount.path.startsWith(`${SESSION_WORKDIR}/`) ? mount.path.slice(SESSION_WORKDIR.length + 1) : mount.path
}

/** Folder part of a key, trailing slash included; empty at the bucket root. */
export function keyFolder(key: string): string {
  const cut = key.lastIndexOf('/')
  return cut < 0 ? '' : key.slice(0, cut + 1)
}

/** A notebook may live in any folder; `notebooks/` is only the default. */
export function notebookKey(name: string, folder: string = NOTEBOOK_PREFIX): string {
  const clean = folder.replace(/^\/+|\/+$/g, '')
  return `${clean ? `${clean}/` : ''}${name}${NOTEBOOK_SUFFIX}`
}

/** The name inside the key, used for the file names beside the notebook. */
export function notebookName(key: string): string {
  const base = key.split('/').filter(Boolean).pop() ?? key
  return isNotebookKey(base) ? base.slice(0, -NOTEBOOK_SUFFIX.length) : base
}

export function isNotebookKey(key: string): boolean {
  return key.toLowerCase().endsWith(NOTEBOOK_SUFFIX)
}

/** Key of the dependency list the session stages, beside the notebook. */
export function dependencyKey(key: string, kind: 'requirements' | 'conda' | 'deno'): string {
  return `${keyFolder(key)}${notebookName(key)}.${dependencyFileName(kind)}`
}

/** A file name that is safe as an object key segment. */
export function notebookSlug(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'notebook'
  )
}

// ── Working copy ─────────────────────────────────────────────────────────────
// Unsaved edits live in this browser only, keyed by bucket and key, so a reload
// or a lost connection does not drop them.

const WORKING_COPY_PREFIX = 'aruna.notebook.'

export interface WorkingCopy {
  text: string
  changed_at_ms: number
  /** The stored version the edits began from; null when nothing was stored. */
  base_version?: string | null
}

export function workingCopyKey(scope: string, bucket: string, key: string): string {
  return `${WORKING_COPY_PREFIX}${JSON.stringify([scope, bucket, key])}`
}

function store(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function readWorkingCopy(scope: string, bucket: string, key: string): WorkingCopy | null {
  try {
    const raw = store()?.getItem(workingCopyKey(scope, bucket, key))
    if (!raw) return null
    const parsed = JSON.parse(raw) as WorkingCopy
    if (typeof parsed?.text !== 'string') return null
    return { text: parsed.text, changed_at_ms: Number(parsed.changed_at_ms) || 0, base_version: parsed.base_version }
  } catch {
    return null
  }
}

export function writeWorkingCopy(scope: string, bucket: string, key: string, text: string, nowMs: number, version?: string | null): void {
  try {
    const copy: WorkingCopy = { text, changed_at_ms: nowMs, base_version: version }
    store()?.setItem(workingCopyKey(scope, bucket, key), JSON.stringify(copy))
  } catch {
    // A full or blocked store only costs the unsaved copy, never the notebook.
  }
}

export function clearWorkingCopy(scope: string, bucket: string, key: string): void {
  try {
    store()?.removeItem(workingCopyKey(scope, bucket, key))
  } catch {
    // Nothing to do; the next save overwrites it.
  }
}

// ── Resume point ─────────────────────────────────────────────────────────────
// The last event id this browser saw for one session job, so a reload picks the
// stream up where it left off instead of at the state the node reports now.

const RESUME_PREFIX = 'aruna.notebook.resume.'

export function readResumePoint(scope: string, jobId: string): number {
  try {
    const raw = store()?.getItem(`${RESUME_PREFIX}${JSON.stringify([scope, jobId])}`)
    const id = Number(raw)
    return Number.isSafeInteger(id) && id > 0 ? id : 0
  } catch {
    return 0
  }
}

export function writeResumePoint(scope: string, jobId: string, eventId: number): void {
  try {
    store()?.setItem(`${RESUME_PREFIX}${JSON.stringify([scope, jobId])}`, String(eventId))
  } catch {
    // Without it a reload resumes at the state the node reports.
  }
}

export function clearResumePoint(scope: string, jobId: string): void {
  try {
    store()?.removeItem(`${RESUME_PREFIX}${JSON.stringify([scope, jobId])}`)
  } catch {
    // Nothing to do; a stale point only replays events the node still holds.
  }
}

/** True when a changed notebook has been quiet long enough to save. */
export function autosaveDue(changedAtMs: number | null, nowMs: number): boolean {
  if (!changedAtMs) return false
  return nowMs - changedAtMs >= AUTOSAVE_DELAY_MS
}
