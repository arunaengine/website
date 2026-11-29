// My files: a person's own links to files and folders and their collections, kept in the account's
// attribute `ui.workbench.files`. A link moves and copies nothing; saves run one after another.
import { computed, effectScope, shallowRef, watch, type ComputedRef } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { request } from '@/composables/aruna/state'
import type { UserInfoResponse } from '@/lib/api'
import { errorMessage, formatBytes } from '@/lib/utils'
import { formatCount } from '@/lib/formatCount'
import type { FileRef } from './types'

/** The account attribute that holds My files. */
export const FILES_KEY = 'ui.workbench.files'
/** The most bytes the node keeps in one attribute value. */
export const VALUE_LIMIT = 4096
const ATTRIBUTE_LIMIT = 128

/** One link of My files: where the file or folder is stored, and the collection it is in. */
export interface FileLink extends FileRef {
  nodeId: string
  /** The group that owns the bucket; its S3 session reads and writes the file. */
  groupId: string
  /** The collection the link is in; null keeps it at the top of My files. */
  collection: string | null
}

export type LinkTarget = Omit<FileLink, 'collection'>

/** Where the last save stands. Only `saving` and `saved` mean the account holds what shows. */
export type SaveState =
  | { state: 'idle' | 'saving' | 'saved' }
  | { state: 'failed' | 'too-large'; message: string }
  | { state: 'conflict'; message: string; theirs: string | undefined }

interface Content {
  links: FileLink[]
  collections: string[]
}

/** The same file or folder on the same node, wherever it sits in My files. */
export const linkId = (link: Pick<FileLink, 'nodeId' | 'bucket' | 'key'>) => `${link.nodeId}|${link.bucket}|${link.key}`

// Node ids, group ids and collection names are long and repeat, so each is stored once and links
// point at them by position: [node, group, bucket, key] with the collection's position fifth.
export function encodeFiles({ links, collections }: Content): string {
  const nodes: string[] = []
  const groups: string[] = []
  const at = (list: string[], value: string) => {
    const found = list.indexOf(value)
    return found >= 0 ? found : list.push(value) - 1
  }
  const rows = links.map((link) => {
    const row: Array<string | number> = [at(nodes, link.nodeId), at(groups, link.groupId), link.bucket, link.key]
    if (link.collection !== null) row.push(collections.indexOf(link.collection))
    return row
  })
  return JSON.stringify({ v: 1, n: nodes, g: groups, c: collections, l: rows })
}

/** The stored value read back; null when it is not of a form this portal knows, so it is never overwritten. */
export function decodeFiles(text: string | undefined): Content | null {
  if (text === undefined) return { links: [], collections: [] }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  const strings = (list: unknown): list is string[] => Array.isArray(list) && list.every((entry) => typeof entry === 'string')
  if (typeof value !== 'object' || value === null) return null
  const { v, n, g, c, l } = value as Record<string, unknown>
  if (v !== 1 || !strings(n) || !strings(g) || !strings(c) || !Array.isArray(l)) return null
  const links: FileLink[] = []
  for (const row of l) {
    if (!Array.isArray(row) || row.length < 4) return null
    const [node, group, bucket, key, place] = row as unknown[]
    const nodeId = typeof node === 'number' ? n[node] : undefined
    const groupId = typeof group === 'number' ? g[group] : undefined
    const collection = typeof place === 'number' ? c[place] : undefined
    if (!nodeId || !groupId || typeof bucket !== 'string' || typeof key !== 'string') return null
    if (place !== undefined && collection === undefined) return null
    links.push({ nodeId, groupId, bucket, key, collection: collection ?? null })
  }
  return { links, collections: c }
}

const bytes = (text: string) => new TextEncoder().encode(text).length

const content = shallowRef<Content | null>(null)
// True while the stored value is of a newer or unknown form: it shows nothing and changes nothing.
const unreadable = shallowRef(false)
const status = shallowRef<SaveState>({ state: 'idle' })
// The value this tab last read or wrote; a save checks the account still holds it.
let known: string | undefined
// A value a save sent without an answer; finding it in the account later means that save arrived.
let sent: string | undefined
let edits = 0
let savedEdit = 0
let saveQueue: Promise<unknown> = Promise.resolve()
let installed = false

function adopt(attributes: Record<string, string>) {
  known = attributes[FILES_KEY]
  const read = decodeFiles(known)
  unreadable.value = read === null
  content.value = read ?? { links: [], collections: [] }
  savedEdit = edits
}

function install() {
  if (installed) return
  installed = true
  effectScope(true).run(() => {
    const { sessionEpoch, userInfo } = useAruna()
    let session = ''
    // Read once per session and person; another tab's change arrives through `refresh`.
    watch(
      [sessionEpoch, () => userInfo.value?.user.user_id, () => userInfo.value?.user.attributes],
      ([epoch, userId, attributes]) => {
        if (`${epoch} ${userId ?? ''}` !== session) {
          session = `${epoch} ${userId ?? ''}`
          content.value = null
          unreadable.value = false
          status.value = { state: 'idle' }
          known = undefined
          sent = undefined
        }
        if (userId && attributes && !content.value) adopt(attributes)
      },
      { immediate: true },
    )
  })
}

/** The result of adding links: how many were new, or why none were added. */
export type AddResult = { added: number; already: number } | { refused: string }

/** The person's links and collections and every change to them. One state serves the whole app. */
export function useMyFiles() {
  install()
  const { sessionEpoch, userInfo } = useAruna()

  const pending = () => savedEdit !== edits

  function commit(next: Content) {
    content.value = next
    edits += 1
    void save()
  }

  /** How many of `extra` still fit, in their order, beside the links there are. */
  function fitting(extra: FileLink[]): number {
    const now = content.value
    if (!now) return 0
    let count = 0
    while (count < extra.length && bytes(encodeFiles({ ...now, links: [...now.links, ...extra.slice(0, count + 1)] })) <= VALUE_LIMIT) count += 1
    return count
  }

  /** Links files and folders, into a collection when one is named; a link that is there already stays where it is. */
  function add(targets: LinkTarget[], collection: string | null = null): AddResult {
    const now = content.value
    if (!now || unreadable.value) return { refused: 'My files cannot be changed here.' }
    const have = new Set(now.links.map(linkId))
    const fresh: FileLink[] = []
    for (const target of targets) {
      if (have.has(linkId(target))) continue
      have.add(linkId(target))
      fresh.push({ ...target, collection })
    }
    const collections = collection && !now.collections.includes(collection) ? [...now.collections, collection] : now.collections
    const next = { links: [...now.links, ...fresh], collections }
    if (bytes(encodeFiles(next)) > VALUE_LIMIT) {
      const room = fitting(fresh)
      const total = formatCount(now.links.length)
      return {
        refused: room
          ? `My files holds ${total} links and has room for ${formatCount(room)} more of these ${formatCount(fresh.length)}. Choose fewer, or remove links you no longer need.`
          : `My files is full with ${total} links. Remove links you no longer need to add others.`,
      }
    }
    if (fresh.length || collections !== now.collections) commit(next)
    return { added: fresh.length, already: targets.length - fresh.length }
  }

  /** Makes an empty collection; a name in use is refused. */
  function createCollection(name: string): string | null {
    const now = content.value
    const clean = name.trim()
    if (!now || unreadable.value || !clean) return 'Give the collection a name.'
    if (now.collections.some((entry) => entry.toLowerCase() === clean.toLowerCase())) return 'A collection of this name is in My files already.'
    const next = { ...now, collections: [...now.collections, clean] }
    if (bytes(encodeFiles(next)) > VALUE_LIMIT) return 'My files is full. Remove links you no longer need to make a collection.'
    commit(next)
    return null
  }

  /** Removes links, and collections with the links in them. The files stay where they are. */
  function remove(ids: string[], collections: string[] = []) {
    const now = content.value
    if (!now || unreadable.value) return
    const drop = new Set(ids)
    const links = now.links.filter((link) => !drop.has(linkId(link)) && !(link.collection && collections.includes(link.collection)))
    commit({ links, collections: now.collections.filter((name) => !collections.includes(name)) })
  }

  /** Puts links into a collection, or back at the top of My files with null; says why when it cannot. */
  function move(ids: string[], collection: string | null): string | null {
    const now = content.value
    if (!now || unreadable.value || (collection && !now.collections.includes(collection))) return 'My files cannot be changed here.'
    const chosen = new Set(ids)
    const next = { ...now, links: now.links.map((link) => (chosen.has(linkId(link)) ? { ...link, collection } : link)) }
    if (bytes(encodeFiles(next)) > VALUE_LIMIT) return `My files is full with ${formatCount(now.links.length)} links and cannot keep this change. Remove links you no longer need.`
    commit(next)
    return null
  }

  async function saveNow(epoch: number) {
    if (epoch !== sessionEpoch.value || !content.value || unreadable.value || !pending()) return
    const revision = edits
    const empty = !content.value.links.length && !content.value.collections.length
    const value = empty ? undefined : encodeFiles(content.value)
    // The add checks keep a value under the limit; a value over it is not cut and not sent.
    if (value !== undefined && bytes(value) > VALUE_LIMIT) {
      status.value = { state: 'too-large', message: `My files is too large to save: its ${formatCount(content.value.links.length)} links take ${formatBytes(bytes(value))} of ${formatBytes(VALUE_LIMIT)}. Remove links you no longer need.` }
      return
    }
    status.value = { state: 'saving' }
    try {
      const me = await request<UserInfoResponse>('/access/users/me')
      if (epoch !== sessionEpoch.value) return
      const account = me.user.attributes
      if (account[FILES_KEY] !== undefined && account[FILES_KEY] === sent) known = account[FILES_KEY]
      if (account[FILES_KEY] !== known) {
        status.value = { state: 'conflict', message: 'My files was changed in another tab or window.', theirs: account[FILES_KEY] }
        return
      }
      if (value !== undefined && known === undefined && Object.keys(account).length >= ATTRIBUTE_LIMIT) {
        status.value = { state: 'failed', message: 'Your account holds as many settings as it can. Delete a layout to save My files.' }
        return
      }
      if (value === known) {
        savedEdit = revision
        status.value = { state: 'saved' }
        return
      }
      sent = value
      const body = value === undefined ? { remove_attributes: [FILES_KEY] } : { set_attributes: { [FILES_KEY]: value } }
      const updated = await request<UserInfoResponse>('/access/users/me', { method: 'PATCH', body: JSON.stringify(body) })
      if (epoch !== sessionEpoch.value) return
      userInfo.value = updated
      known = value
      sent = undefined
      savedEdit = revision
      status.value = { state: 'saved' }
      if (pending()) void save()
    } catch (err) {
      if (epoch !== sessionEpoch.value) return
      status.value = { state: 'failed', message: `My files could not be saved: ${errorMessage(err).replace(/\.?$/, '.')} It stays here as it is.` }
    }
  }

  /** Saves what changed, after any save that runs; a save of an ended session never reaches the next. */
  function save(): Promise<void> {
    const epoch = sessionEpoch.value
    const run = saveQueue.then(() => saveNow(epoch))
    saveQueue = run.catch(() => undefined)
    return run
  }

  /** After a conflict: shows the other tab's My files and drops this tab's change. */
  function takeTheirs() {
    const now = status.value
    if (now.state !== 'conflict') return
    adopt(now.theirs === undefined ? {} : { [FILES_KEY]: now.theirs })
    status.value = { state: 'saved' }
  }

  /** After a conflict: saves this tab's My files over the other one. */
  function keepMine() {
    const now = status.value
    if (now.state !== 'conflict') return
    known = now.theirs
    void save()
  }

  /** Reads the account again, as when the page comes back to the front, and shows another tab's change. */
  async function refresh() {
    const epoch = sessionEpoch.value
    const before = edits
    if (!content.value || pending() || status.value.state === 'saving') return
    try {
      const me = await request<UserInfoResponse>('/access/users/me')
      if (epoch !== sessionEpoch.value || edits !== before || pending()) return
      if (me.user.attributes[FILES_KEY] !== known) adopt(me.user.attributes)
    } catch {
      // The next save reads the account again and says what went wrong.
    }
  }

  return {
    ready: computed(() => content.value !== null),
    unreadable: computed(() => unreadable.value),
    links: computed(() => content.value?.links ?? []) as ComputedRef<FileLink[]>,
    collections: computed(() => content.value?.collections ?? []) as ComputedRef<string[]>,
    status: computed(() => status.value),
    add,
    fitting,
    createCollection,
    remove,
    move,
    save,
    takeTheirs,
    keepMine,
    refresh,
  }
}
