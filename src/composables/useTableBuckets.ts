// Which buckets are table buckets: bucket lists name no kind, so each node is asked for the
// table buckets of a group, every page of them. An answer belongs to the session and the request
// that asked: only the newest read of a node and group lands. A bucket whose node has not
// answered, or failed to, has no known kind.
import { ref } from 'vue'
import { nodeClientReady, nodeInfo, sessionEpoch } from '@/composables/aruna/state'
import { ApiError } from '@/lib/api/client'
import { StaleStep } from '@/lib/stepFailure'
import { createTableBucket, listTableBuckets, probeBucketKind, type BucketKind, type TableBucketView } from '@/lib/api/tables'
import { errorMessage } from '@/lib/utils'

type Answer =
  | { state: 'loading' }
  | { state: 'ready'; names: Set<string>; at: number }
  | { state: 'failed'; error: string; status: number | null; at: number }

type Probe = { state: 'loading' } | { state: 'ready'; kind: BucketKind; at: number } | { state: 'failed'; error: string; at: number }

// An answer older than this is read again the next time a list asks, as the bucket list is.
export const KIND_FRESH_MS = 15_000

// Shared by every list and page of the portal, so a node is asked once per session and group.
const answers = ref(new Map<string, Answer>())
// One bucket's kind, asked of its node's catalog when the group's list may not be read.
const probes = ref(new Map<string, Probe>())
// The newest read of each node and group, or bucket; an older read that answers late is dropped.
const generations = new Map<string, number>()
// Table buckets this session created, with the stamp of their create. The first complete list
// read or bucket question that started later names the truth, so it retires the entry.
const created = new Map<string, Map<string, number>>()
// Counts creates, so a kind read again once a create named a new table bucket.
const createdRevision = ref(0)
// Keys with a read on its way, by its generation. A shown answer that turned old asks only once.
const inflight = new Map<string, number>()
// Orders creates, list reads and bucket questions by when they started.
let stamp = 0

function nodeKey(nodeId: string | null | undefined): string {
  return !nodeId || nodeId === nodeInfo.value?.node.peer_id ? 'local' : nodeId
}

// Another account or API base has another epoch, so it starts with no answers at all.
function keyOf(groupId: string, nodeId: string | null | undefined, epoch = sessionEpoch.value): string {
  return `${epoch}|${groupId}|${nodeKey(nodeId)}`
}

function probeKey(bucket: string, nodeId: string | null | undefined, epoch = sessionEpoch.value): string {
  return `${epoch}|${nodeKey(nodeId)}|bucket:${bucket}`
}

function next(key: string): number {
  const generation = (generations.get(key) ?? 0) + 1
  generations.set(key, generation)
  inflight.set(key, generation)
  return generation
}

function settle(key: string, generation: number) {
  if (inflight.get(key) === generation) inflight.delete(key)
}

const fresh = (epoch: number) => ([known]: [string, unknown]) => known.startsWith(`${epoch}|`)

// The newest read of each key; a read superseded by a newer one answers with that one.
const latest = new Map<string, Promise<unknown>>()

/**
 * Reads the group's table buckets on the node. Resolves with the answer that landed: its own,
 * or, when a newer read superseded it, the newer one's. Null once the session changed.
 */
function load(groupId: string, nodeId: string | null | undefined, now: () => number): Promise<Answer | null> {
  const epoch = sessionEpoch.value
  const key = keyOf(groupId, nodeId, epoch)
  const generation = next(key)
  const started = ++stamp
  const current = () => epoch === sessionEpoch.value && generations.get(key) === generation
  // A list that was read stays shown, untouched, while it is read again.
  const known = answers.value.get(key)
  if (!known || known.state === 'failed') answers.value = new Map([...answers.value].filter(fresh(epoch))).set(key, { state: 'loading' })
  const read = async (): Promise<Answer> => {
    try {
      const client = await nodeClientReady(nodeId, epoch)
      const names = new Set<string>()
      let cursor: string | null = null
      do {
        const page = await listTableBuckets(groupId, cursor, client)
        for (const bucket of page.buckets) names.add(bucket.name)
        const following = page.next_cursor ?? null
        if (following !== null && following === cursor) throw new Error('The node answered the same page of table buckets twice.')
        cursor = following
      } while (cursor && current())
      return { state: 'ready', names, at: now() }
    } catch (error) {
      // A 404 says nothing about why the list is missing, so the kinds stay unknown.
      return { state: 'failed', error: errorMessage(error), status: error instanceof ApiError ? error.status : null, at: now() }
    }
  }
  const run = read().then(async (answer): Promise<Answer | null> => {
    settle(key, generation)
    if (epoch !== sessionEpoch.value) return null
    if (!current()) return ((await latest.get(key)) as Answer | null) ?? null
    if (answer.state === 'ready') {
      const made = created.get(key)
      for (const [name, before] of made ?? []) if (before < started) made!.delete(name)
    }
    answers.value = new Map(answers.value).set(key, answer)
    return answer
  })
  latest.set(key, run)
  return run
}

/** Asks the node's catalog about one bucket; resolves as `load` does. */
function probe(bucket: string, groupId: string, nodeId: string | null | undefined, now: () => number): Promise<Probe | null> {
  const epoch = sessionEpoch.value
  const key = probeKey(bucket, nodeId, epoch)
  const generation = next(key)
  const started = ++stamp
  const known = probes.value.get(key)
  if (!known || known.state === 'failed') probes.value = new Map([...probes.value].filter(fresh(epoch))).set(key, { state: 'loading' })
  const read = async (): Promise<Probe> => {
    try {
      return { state: 'ready', kind: await probeBucketKind(bucket, await nodeClientReady(nodeId, epoch)), at: now() }
    } catch (error) {
      return { state: 'failed', error: errorMessage(error), at: now() }
    }
  }
  const run = read().then(async (answer): Promise<Probe | null> => {
    settle(key, generation)
    if (epoch !== sessionEpoch.value) return null
    if (generations.get(key) !== generation) return ((await latest.get(key)) as Probe | null) ?? null
    const made = created.get(keyOf(groupId, nodeId, epoch))
    if (answer.state === 'ready' && (made?.get(bucket) ?? Infinity) < started) made!.delete(bucket)
    probes.value = new Map(probes.value).set(key, answer)
    return answer
  })
  latest.set(key, run)
  return run
}

// A person with READ on single buckets only may not read the group's list.
const listRefused = (answer: Answer | undefined) => answer?.state === 'failed' && (answer.status === 403 || answer.status === 404)

export function useTableBuckets(now: () => number = Date.now) {
  const stale = (answer: { state: string; at?: number } | undefined) =>
    !answer || (answer.state !== 'loading' && now() - (answer as { at: number }).at >= KIND_FRESH_MS)

  /** Asks the node for the group's table buckets unless a fresh answer is known or on its way. */
  function ensure(groupId: string | null | undefined, nodeId: string | null | undefined) {
    if (!groupId) return
    const key = keyOf(groupId, nodeId)
    if (!inflight.has(key) && stale(answers.value.get(key))) void load(groupId, nodeId, now)
  }

  /**
   * As `ensure`, and when the node refuses the group's list, asks its catalog about this one
   * bucket, which needs READ on the bucket only.
   */
  function ensureBucket(bucket: string, groupId: string | null | undefined, nodeId: string | null | undefined) {
    if (!groupId || !bucket) return
    ensure(groupId, nodeId)
    const asked = probeKey(bucket, nodeId)
    if (listRefused(answers.value.get(keyOf(groupId, nodeId))) && !inflight.has(asked) && stale(probes.value.get(asked))) void probe(bucket, groupId, nodeId, now)
  }

  /**
   * Reads the bucket's kind again before a write or on a refresh: the group's list, and when
   * the node refuses it, the bucket's own question, both awaited. Resolves with the confirmed
   * kind, or null when none could be confirmed.
   */
  async function reloadBucket(bucket: string, groupId: string | null | undefined, nodeId: string | null | undefined): Promise<BucketKind | null> {
    if (!groupId || !bucket) return null
    const epoch = sessionEpoch.value
    const answer = await load(groupId, nodeId, now)
    // The kind comes from the answer that landed, never from a value another read left behind.
    const made = () => (epoch === sessionEpoch.value && created.get(keyOf(groupId, nodeId, epoch))?.has(bucket)) || false
    if (answer?.state === 'ready') return made() || answer.names.has(bucket) ? 'table' : 'ordinary'
    if (!listRefused(answer ?? undefined)) return null
    const probed = await probe(bucket, groupId, nodeId, now)
    if (made()) return 'table'
    return probed?.state === 'ready' ? probed.kind : null
  }

  /** Reads the node's table buckets again; an answer still on its way is dropped. */
  function reload(groupId: string | null | undefined, nodeId: string | null | undefined): Promise<void> {
    return groupId ? load(groupId, nodeId, now).then(() => undefined) : Promise.resolve()
  }

  /** Reads every node and group of this session again, as a refresh of the bucket list does. */
  function reloadAll(): Promise<void> {
    const prefix = `${sessionEpoch.value}|`
    const keys = [...answers.value.keys()].filter((key) => key.startsWith(prefix))
    // A bucket asked about alone is asked again once its group's list was refused again.
    const asked = [...probes.value.keys()].filter((key) => key.startsWith(prefix)).map((key) => key.split('|'))
    return Promise.all(keys.map(async (key) => {
      const [, groupId, node] = key.split('|')
      const nodeId = node === 'local' ? null : node
      await load(groupId, nodeId, now)
      if (!listRefused(answers.value.get(key))) return
      await Promise.all(asked.filter(([, probed]) => probed === node).map(([, , bucket]) => probe(bucket.slice('bucket:'.length), groupId, nodeId, now)))
    })).then(() => undefined)
  }

  /** The bucket's kind on its node, or null while that node has not answered. */
  function kindOf(bucket: string, groupId: string | null | undefined, nodeId: string | null | undefined): BucketKind | null {
    if (!groupId) return null
    // A create changes no answer, so the kind follows the count of creates too.
    void createdRevision.value
    const key = keyOf(groupId, nodeId)
    if (created.get(key)?.has(bucket)) return 'table'
    const answer = answers.value.get(key)
    if (answer?.state === 'ready') return answer.names.has(bucket) ? 'table' : 'ordinary'
    const probed = listRefused(answer) ? probes.value.get(probeKey(bucket, nodeId)) : undefined
    return probed?.state === 'ready' ? probed.kind : null
  }

  /** True once the node named the group's table buckets, so every bucket there has a kind. */
  function known(groupId: string | null | undefined, nodeId: string | null | undefined): boolean {
    return Boolean(groupId) && answers.value.get(keyOf(groupId!, nodeId))?.state === 'ready'
  }

  /**
   * Why the kind could not be read, or null. Named with a bucket, a refused group list counts
   * only once that bucket's own question failed too.
   */
  function failure(groupId: string | null | undefined, nodeId: string | null | undefined, bucket?: string): string | null {
    const answer = groupId ? answers.value.get(keyOf(groupId, nodeId)) : undefined
    if (answer?.state !== 'failed') return null
    if (!bucket || !listRefused(answer)) return answer.error
    const probed = probes.value.get(probeKey(bucket, nodeId))
    return probed?.state === 'failed' ? probed.error : null
  }

  /**
   * Creates a table bucket on the node; it counts as one at once in this session. `current` is
   * asked once the node's address is known, right before the create goes out.
   */
  async function create(groupId: string, nodeId: string | null | undefined, name: string, current: () => boolean = () => true): Promise<TableBucketView> {
    const epoch = sessionEpoch.value
    const client = await nodeClientReady(nodeId, epoch)
    if (!current() || epoch !== sessionEpoch.value) throw new StaleStep()
    const answer = await createTableBucket(groupId, name, client)
    if (epoch !== sessionEpoch.value) return answer
    const key = keyOf(groupId, nodeId, epoch)
    created.set(key, new Map(created.get(key)).set(answer.name, ++stamp))
    createdRevision.value += 1
    // A read that started before the create may not name it; a new read replaces that one.
    void load(groupId, nodeId, now)
    return answer
  }

  return { ensure, ensureBucket, reload, reloadBucket, reloadAll, kindOf, known, failure, create }
}
