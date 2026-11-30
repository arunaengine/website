// The rows of the Files window as a person reads them: names, sizes, where each is stored, and a
// plain line for a link whose file is gone, whose bucket may no longer be read or whose node is silent.
import type { ListedObject } from '@/lib/api'
import { formatCount } from '@/lib/formatCount'
import { formatBytes } from '@/lib/utils'
import { linkId, type FileLink } from '../myfiles'
import type { FileRef } from '../types'
import { FOLDER_PAGE, type LinkState } from './reads'

export interface Row {
  /** Unique in the window and in the Desk's selection. */
  id: string
  kind: 'collection' | 'bucket' | 'folder' | 'file'
  name: string
  /** The size or count as shown; empty when it is not known. */
  size: string
  /** Bytes of a file whose size is known; null for folders and unknown sizes. */
  bytes: number | null
  /** The bucket and folder that hold it; null inside a folder, where the place line says it. */
  where: string | null
  nodeId: string | null
  /** A line under the name for a link that cannot be read as it is. */
  note: string | null
  /** False for a link that is gone or may no longer be read. */
  opens: boolean
  loading: boolean
  link: FileLink | null
  /** What selecting the row selects: the file or folder, or every link of a collection. */
  refs: FileRef[]
  /** The link a row inside an opened folder lies under; it opens and previews through it. */
  under?: FileLink | null
}

/** What an opened row holds: its rows, a read under way, or why it could not be read. */
export type Branch = { state: 'loading' } | { state: 'failed'; text: string } | { state: 'ready'; rows: Row[]; more: boolean }

/** One line of the tree: a row with its depth, or a line under an opened row. */
export type TreeEntry =
  | { type: 'row'; id: string; row: Row; depth: number; open: boolean | null }
  | { type: 'note'; id: string; owner: Row; depth: number; state: 'loading' | 'failed' | 'empty' | 'more'; text: string }

/** A collection, bucket or folder that can open in place; a file or a link that cannot be read cannot. */
export const opensInPlace = (row: Row) => row.kind !== 'file' && row.opens

/** The rows with every opened one followed by what it holds, one level deeper, as deep as opened. */
export function treeEntries(rows: Row[], opened: ReadonlySet<string>, branchOf: (row: Row) => Branch | null, depth = 0): TreeEntry[] {
  return rows.flatMap((row): TreeEntry[] => {
    const open = opensInPlace(row) && opened.has(row.id)
    const own: TreeEntry = { type: 'row', id: row.id, row, depth, open: opensInPlace(row) ? open : null }
    if (!open) return [own]
    const note = (state: 'loading' | 'failed' | 'empty' | 'more', text: string): TreeEntry => ({ type: 'note', id: `${row.id}#${state}`, owner: row, depth: depth + 1, state, text })
    const branch = branchOf(row)
    if (!branch || branch.state === 'loading') return [own, note('loading', 'Reading')]
    if (branch.state === 'failed') return [own, note('failed', branch.text)]
    if (!branch.rows.length) return [own, note('empty', row.kind === 'collection' ? 'This collection is empty.' : 'This folder is empty.')]
    return [own, ...treeEntries(branch.rows, opened, branchOf, depth + 1), ...(branch.more ? [note('more', 'Load more')] : [])]
  })
}

export const leafOf = (key: string) => key.replace(/\/$/, '').split('/').pop() ?? key
export const parentOf = (key: string) => key.replace(/[^/]+\/?$/, '')
const items = (count: number) => (count === 1 ? '1 item' : `${formatCount(count)} items`)

/** The size of a link, or its count of entries, from what its node answered. */
export function sizeText(state: LinkState | undefined): string {
  switch (state?.state) {
    case 'file':
      return state.size === null ? '' : formatBytes(state.size)
    case 'folder':
      return state.more ? `More than ${formatCount(FOLDER_PAGE)} items` : items(state.count)
    case 'bucket':
      if (state.bytes === null) return 'Size not reported'
      return state.complete ? formatBytes(state.bytes) : `At least ${formatBytes(state.bytes)}`
    case 'empty':
      return 'No files'
    default:
      return ''
  }
}

/** Why a link shows no size: gone, no access, or its node did not answer. */
export function noteOf(state: LinkState | undefined, nodeName: string): string | null {
  switch (state?.state) {
    case 'gone':
      return state.what === 'file' ? 'Deleted from its bucket.' : 'Its bucket was deleted.'
    case 'denied':
      return 'You may no longer read its bucket.'
    case 'offline':
      return `Not known: ${nodeName} did not answer.`
    case 'failed':
      return `Not known: ${state.message.replace(/\.?$/, '.')}`
    default:
      return null
  }
}

const refOf = (link: FileLink): FileRef => ({ nodeId: link.nodeId, bucket: link.bucket, key: link.key })

/** The rows of My files at its top, or of one collection. */
export function linkRows(links: FileLink[], collections: string[], states: ReadonlyMap<string, LinkState>, inside: string | null, nodeName: (id: string) => string): Row[] {
  const top: Row[] = inside === null
    ? collections.map((name) => {
        const members = links.filter((link) => link.collection === name)
        return { id: `collection:${name}`, kind: 'collection', name, size: items(members.length), bytes: null, where: 'My files', nodeId: null, note: null, opens: true, loading: false, link: null, refs: members.map(refOf) }
      })
    : []
  const shown = links.filter((link) => link.collection === inside).map((link): Row => {
    const state = states.get(linkId(link))
    const kind = !link.key ? 'bucket' : link.key.endsWith('/') ? 'folder' : 'file'
    const blocked = state?.state === 'gone' || state?.state === 'denied'
    return {
      id: linkId(link),
      kind,
      name: kind === 'bucket' ? link.bucket : kind === 'folder' ? `${leafOf(link.key)}/` : leafOf(link.key),
      size: sizeText(state),
      bytes: state?.state === 'file' ? state.size : null,
      where: kind === 'bucket' ? '' : `${link.bucket}/${parentOf(link.key)}`,
      nodeId: link.nodeId,
      note: noteOf(state, nodeName(link.nodeId)),
      opens: !blocked,
      loading: !state || state.state === 'loading',
      link,
      refs: [refOf(link)],
    }
  })
  return [...top, ...shown]
}

/** The rows of an open folder: its subfolders first, then its files. */
export function folderRows(nodeId: string | null, bucket: string, folders: string[], files: ListedObject[]): Row[] {
  const base = { where: null, nodeId, note: null, opens: true, loading: false, link: null }
  return [
    ...folders.map((key): Row => ({ ...base, id: `${nodeId}|${bucket}|${key}`, kind: 'folder', name: `${leafOf(key)}/`, size: '', bytes: null, refs: [{ nodeId, bucket, key }] })),
    ...files.map((file): Row => ({ ...base, id: `${nodeId}|${bucket}|${file.key}`, kind: 'file', name: leafOf(file.key), size: file.size == null ? '' : formatBytes(file.size), bytes: file.size ?? null, refs: [{ nodeId, bucket, key: file.key }] })),
  ]
}

/** One selected row as the foot line counts it. */
export interface Picked {
  refs: FileRef[]
  /** Bytes of the selected files whose size is known. */
  bytes: number
  /** Selected files with a known size. */
  sized: number
  /** True when every part of it has a known size. */
  whole: boolean
}

export function pickOf(row: Row, states: ReadonlyMap<string, LinkState>, links: FileLink[]): Picked {
  if (row.kind === 'collection') {
    const members = links.filter((link) => `collection:${link.collection}` === row.id)
    const sizes = members.map((link) => states.get(linkId(link))).map((state) => (state?.state === 'file' ? state.size : null))
    const known = sizes.filter((size): size is number => size !== null)
    return { refs: row.refs, bytes: known.reduce((sum, size) => sum + size, 0), sized: known.length, whole: known.length === sizes.length }
  }
  return { refs: row.refs, bytes: row.bytes ?? 0, sized: row.bytes === null ? 0 : 1, whole: row.kind === 'file' && row.bytes !== null }
}

/** "2 selected, 1.2 MiB"; with folders or unknown sizes the bytes name the files they count. */
export function selectionLine(picked: Picked[]): string {
  const count = `${formatCount(picked.length)} selected`
  const sized = picked.reduce((sum, entry) => sum + entry.sized, 0)
  if (!sized) return count
  const bytes = formatBytes(picked.reduce((sum, entry) => sum + entry.bytes, 0))
  if (picked.every((entry) => entry.whole)) return `${count}, ${bytes}`
  return `${count}, ${bytes} in ${sized === 1 ? '1 file' : `${formatCount(sized)} files`}`
}

/** The selection handed to the Desk: every file and folder once. */
export function selectedRefs(picked: Picked[]): FileRef[] {
  const seen = new Set<string>()
  return picked.flatMap((entry) => entry.refs).filter((ref) => {
    const id = `${ref.nodeId}|${ref.bucket}|${ref.key}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}
