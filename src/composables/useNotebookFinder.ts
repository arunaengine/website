// Finds the notebooks in every bucket of the active group on every node, for the Notebooks tab and
// the picker. The realm object search answers them page by page, so no bucket is listed key by key.
import { computed, ref, shallowRef, watch } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { isNotebookKey } from '@/lib/notebook/document'
import type { FoundNotebook } from '@/lib/notebook/finder'
import { errorMessage } from '@/lib/utils'
import { isHiddenBucket } from '@/lib/workspaces'

// A substring query matches whole name parts of a key, case-sensitive, so each usual spelling of
// the .ipynb ending is asked for; the search offers no case-insensitive match.
const QUERIES = ['ipynb', 'IPYNB', 'Ipynb']
const PAGE = 100

export interface BucketScan {
  notebooks: FoundNotebook[]
  /** The search did not cover the whole bucket, so a missing notebook may still exist. */
  truncated: boolean
}

interface FinderRead {
  held: Map<string, string | null>
  found: Map<string, BucketScan>
  bad: string[]
  unlisted: string[]
}

// The finders of one page share the read another one has under way for the same session and group.
let shared: { key: string; owner: number; done: boolean; promise: Promise<FinderRead | null> } | null = null
let finders = 0

export function useNotebookFinder() {
  const { searchObjects, sessionEpoch } = useAruna()
  const { isTarget, isLocalNode } = useRealmNodes()
  const buckets = ref<string[]>([])
  /** The node holding each bucket; null is the connected node. */
  const nodes = shallowRef(new Map<string, string | null>())
  const scans = shallowRef(new Map<string, BucketScan>())
  const failed = ref<string[]>([])
  /** The nodes that did not answer the search, so notebooks there are not known. */
  const unlisted = ref<string[]>([])
  const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const error = ref<string | null>(null)
  // A newer load, another group or another session drops the answers of the older one.
  let generation = 0
  const self = ++finders

  /** Finds the notebooks, joining the read another finder has under way for the same group. */
  async function load() {
    const run = ++generation
    const groupId = activeGroupId.value
    const key = `${sessionEpoch.value}|${groupId ?? ''}`
    const current = () => run === generation
    state.value = 'loading'
    error.value = null
    try {
      if (!groupId) throw new Error('Choose a group to find its notebooks.')
      const reuse = shared?.key === key && !shared.done && shared.owner !== self
      if (!reuse) {
        const entry = { key, owner: self, done: false, promise: read(groupId, key) }
        entry.promise.finally(() => (entry.done = true)).catch(() => undefined)
        shared = entry
      }
      const result = await shared!.promise
      if (!current() || !result) return
      buckets.value = [...result.held.keys()]
      nodes.value = result.held
      scans.value = result.found
      failed.value = result.bad
      unlisted.value = result.unlisted
      state.value = 'ready'
    } catch (cause) {
      if (!current()) return
      state.value = 'error'
      error.value = errorMessage(cause)
    }
  }

  /**
   * One read of the group's notebooks; null once the session or the group changed. The object
   * search reaches every bucket, distributed ones through their key indexes, so no bucket is listed.
   */
  async function read(groupId: string, key: string): Promise<FinderRead | null> {
    const current = () => key === `${sessionEpoch.value}|${activeGroupId.value ?? ''}`
    const held = new Map<string, string | null>()
    const found = new Map<string, BucketScan>()
    const down = new Set<string>()
    const seen = new Set<string>()
    let partial = false
    const search = async (query: string) => {
      let cursor: string | undefined
      do {
        const page = await searchObjects(query, { limit: PAGE, cursor })
        if (!current()) return
        for (const hit of page.hits) {
          const id = `${hit.issuer_node_id}\n${hit.bucket}\n${hit.key}`
          if (hit.group_id !== groupId || isHiddenBucket(hit.bucket) || !isTarget(hit.issuer_node_id) || !isNotebookKey(hit.key) || seen.has(id)) continue
          seen.add(id)
          const node = isLocalNode(hit.issuer_node_id) ? null : hit.issuer_node_id
          if (!held.has(hit.bucket) || node === null) held.set(hit.bucket, node)
          const scan = found.get(hit.bucket) ?? { notebooks: [], truncated: false }
          found.set(hit.bucket, scan)
          scan.notebooks.push({ bucket: hit.bucket, key: hit.key, size: hit.size ?? undefined, lastModified: hit.updated_at ? new Date(hit.updated_at) : undefined, nodeId: node })
        }
        for (const node of page.coverage.failed_partitions) down.add(node)
        // Without a failed node, an incomplete page left out ranges of a distributed bucket.
        partial ||= !page.coverage.complete && !page.coverage.failed_partitions.length
        cursor = page.next_cursor ?? undefined
      } while (cursor)
    }
    await Promise.all(QUERIES.map(search))
    if (!current()) return null
    for (const scan of found.values()) {
      scan.truncated = partial
      scan.notebooks.sort((a, b) => (b.lastModified?.getTime() ?? 0) - (a.lastModified?.getTime() ?? 0))
    }
    return { held, found, bad: [], unlisted: [...down].sort() }
  }

  watch([activeGroupId, sessionEpoch], () => {
    buckets.value = []
    nodes.value = new Map()
    scans.value = new Map()
    failed.value = []
    unlisted.value = []
    if (state.value !== 'idle') void load()
  })

  const notebooks = computed(() => [...scans.value.values()]
    .flatMap((scan) => scan.notebooks)
    .sort((a, b) => (b.lastModified?.getTime() ?? 0) - (a.lastModified?.getTime() ?? 0)))
  const partial = computed(() => [...scans.value].filter(([, scan]) => scan.truncated).map(([name]) => name))

  return { buckets, nodes, scans, failed, unlisted, partial, state, error, notebooks, load }
}
