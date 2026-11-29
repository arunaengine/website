// What the node that holds each link says about it, and the listing of one open folder. Every read
// asks that node through REST and is dropped when the session, the group or a newer read took over.
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { getBucketUsage, listBucketObjects } from '@/composables/aruna/storage'
import { useAruna } from '@/composables/useAruna'
import { ApiError, type ListedObject } from '@/lib/api'
import { errorMessage } from '@/lib/utils'
import { linkId, type FileLink } from '../myfiles'

/** What a link points at now, as its node answered. */
export type LinkState =
  | { state: 'loading' }
  | { state: 'file'; size: number | null; modified: string | null }
  | { state: 'folder'; count: number; more: boolean }
  | { state: 'bucket'; bytes: number | null; objects: number; complete: boolean }
  | { state: 'empty' }
  | { state: 'gone'; what: 'file' | 'bucket' }
  | { state: 'denied' }
  | { state: 'offline' }
  | { state: 'failed'; message: string }

/** Entries one listing gives for a folder; more than this counts as "more than". */
export const FOLDER_PAGE = 1000
// Links are read a few at a time, so a long My files does not flood one node.
const PARALLEL = 4

/** A refused or unanswered read, named for the person: no access, gone, or the node did not answer. */
export function failureOf(err: unknown): LinkState {
  if (err instanceof ApiError) {
    if (err.status === 401 || err.status === 403) return { state: 'denied' }
    if (err.status === 404) return { state: 'gone', what: 'bucket' }
    if (err.status >= 500 || err.status === 0) return { state: 'offline' }
    return { state: 'failed', message: errorMessage(err) }
  }
  return { state: 'offline' }
}

/** Reads one link on the node that holds its bucket. */
export async function readLink(link: FileLink, signal?: AbortSignal): Promise<LinkState> {
  try {
    if (!link.key) {
      const usage = await getBucketUsage(link.bucket, link.nodeId)
      return { state: 'bucket', bytes: usage.current_bytes ?? null, objects: usage.objects, complete: usage.complete }
    }
    if (link.key.endsWith('/')) {
      const page = await listBucketObjects(link.bucket, { prefix: link.key, delimiter: '/', limit: FOLDER_PAGE }, link.nodeId, signal)
      const count = page.objects.filter((item) => item.key !== link.key).length + page.prefixes.length
      return count ? { state: 'folder', count, more: Boolean(page.next_cursor) } : { state: 'empty' }
    }
    // The exact key sorts first among the keys that start with it.
    const page = await listBucketObjects(link.bucket, { prefix: link.key, limit: 1 }, link.nodeId, signal)
    const found = page.objects[0]
    return found?.key === link.key ? { state: 'file', size: found.size ?? null, modified: found.last_modified ?? null } : { state: 'gone', what: 'file' }
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') throw err
    return failureOf(err)
  }
}

/** The state of every link, read again when the session or the group of the top bar changes. */
export function useLinkStates(links: Readonly<Ref<FileLink[]>>, groupId: Readonly<Ref<string | null>>) {
  const { sessionEpoch } = useAruna()
  const states = shallowRef(new Map<string, LinkState>())
  let generation = 0
  let controller = new AbortController()
  const scope = computed(() => `${sessionEpoch.value}|${groupId.value ?? ''}`)

  function put(id: string, next: LinkState) {
    const map = new Map(states.value)
    map.set(id, next)
    states.value = map
  }

  async function run(queue: FileLink[], mine: number, signal: AbortSignal) {
    const worker = async () => {
      for (let link = queue.shift(); link; link = queue.shift()) {
        try {
          const next = await readLink(link, signal)
          if (mine === generation) put(linkId(link), next)
        } catch {
          return
        }
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker))
  }

  /** Reads the named links again, or all of them; their rows show loading until the answer. */
  function reload(ids?: string[]) {
    const wanted = ids ? links.value.filter((link) => ids.includes(linkId(link))) : links.value
    const map = new Map(states.value)
    for (const link of wanted) map.set(linkId(link), { state: 'loading' })
    states.value = map
    void run([...wanted], generation, controller.signal)
  }

  // A new session or group drops every answer still on its way and reads all links again.
  watch(
    scope,
    () => {
      generation += 1
      controller.abort()
      controller = new AbortController()
      states.value = new Map()
      reload()
    },
    { immediate: false },
  )
  // A link added later is read once; a removed one leaves the map.
  watch(
    () => links.value.map(linkId).join('\n'),
    () => {
      const ids = new Set(links.value.map(linkId))
      const missing = links.value.filter((link) => !states.value.has(linkId(link)))
      if ([...states.value.keys()].some((id) => !ids.has(id))) states.value = new Map([...states.value].filter(([id]) => ids.has(id)))
      if (missing.length) {
        const map = new Map(states.value)
        for (const link of missing) map.set(linkId(link), { state: 'loading' })
        states.value = map
        void run(missing, generation, controller.signal)
      }
    },
    { immediate: true },
  )
  onScopeDispose(() => controller.abort())

  return { states, reload }
}

/** One open folder: its subfolders and files as one listing of its node gives them. */
export interface FolderListing {
  folders: string[]
  files: ListedObject[]
  /** More entries follow than one listing gives. */
  more: boolean
  /** Parts of the list came from a copy and may miss recent changes. */
  stale: boolean
}

/** Lists the open folder on its node; `starts` narrows a long folder to names that start with it. */
export function useFolder(place: Readonly<Ref<{ nodeId: string; bucket: string; prefix: string } | null>>, groupId: Readonly<Ref<string | null>>) {
  const { sessionEpoch } = useAruna()
  const listing = shallowRef<FolderListing | null>(null)
  const state = shallowRef<LinkState>({ state: 'loading' })
  const starts = ref('')
  let generation = 0
  let controller: AbortController | null = null

  async function load() {
    const mine = ++generation
    controller?.abort()
    controller = new AbortController()
    const at = place.value
    listing.value = null
    if (!at) return
    state.value = { state: 'loading' }
    try {
      const page = await listBucketObjects(at.bucket, { prefix: at.prefix + starts.value, delimiter: '/', limit: FOLDER_PAGE }, at.nodeId, controller.signal)
      if (mine !== generation) return
      listing.value = {
        folders: page.prefixes,
        files: page.objects.filter((item) => item.key !== at.prefix && !item.key.endsWith('/')),
        more: Boolean(page.next_cursor),
        stale: Boolean(page.stale_ranges?.length),
      }
      state.value = { state: 'folder', count: page.prefixes.length + page.objects.length, more: Boolean(page.next_cursor) }
    } catch (err) {
      if (mine !== generation || (err as { name?: string })?.name === 'AbortError') return
      state.value = failureOf(err)
    }
  }

  watch(
    [() => (place.value ? `${place.value.nodeId}|${place.value.bucket}|${place.value.prefix}` : ''), sessionEpoch, groupId],
    () => {
      starts.value = ''
      void load()
    },
    { immediate: true },
  )
  onScopeDispose(() => controller?.abort())

  return { listing, state, starts, load }
}
