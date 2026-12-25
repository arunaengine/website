// What one bucket holds, asked of the node that serves it: its file count and size. An unread
// usage stays null, so the view shows nothing instead of a zero.
import { ref, watch, type Ref } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { lastUpload } from '@/composables/uploadQueueState'
import { onPortalEvent, PORTAL_EVENT_DELAY_MS, usePortalEvents } from '@/composables/usePortalEvents'
import type { BucketUsageResponse } from '@/lib/api'
import { formatCount } from '@/lib/formatCount'
import { formatBinary, spaced } from '@/lib/utils'

/** "16 files  50.2 MB stored" or "68,231 files  38.6 TB referenced"; both sizes when neither is 0. */
export function usageText(usage: BucketUsageResponse): string {
  const files = `${usage.complete ? '' : 'at least '}${formatCount(usage.objects)}\u00a0${usage.objects === 1 ? 'file' : 'files'}`
  // An older node names no referenced bytes, so none are shown rather than a zero.
  const referenced = usage.referenced_bytes ?? 0
  const sizes = [
    ...(usage.logical_bytes || !referenced ? [`${formatBinary(usage.logical_bytes)} stored`] : []),
    ...(referenced ? [`${formatBinary(referenced)} referenced`] : []),
  ]
  return spaced([files, ...sizes])
}

/** File count, stored and referenced size of one bucket; a size that is 0 is left out. */
export interface UsageParts {
  files: string
  stored: string | null
  referenced: string | null
}

export function usageParts(usage: BucketUsageResponse): UsageParts {
  const referenced = usage.referenced_bytes ?? 0
  return {
    files: `${usage.complete ? '' : '≥\u00a0'}${formatCount(usage.objects)}`,
    stored: usage.logical_bytes || !referenced ? formatBinary(usage.logical_bytes) : null,
    referenced: referenced ? formatBinary(referenced) : null,
  }
}

// Raised by the Data refresh, so every shown usage is read again.
const refreshRound = ref(0)
export const refreshUsage = () => void refreshRound.value++

export function useBucketUsage(bucket: Ref<string>, nodeId: Ref<string | null>) {
  const { getBucketUsage, sessionEpoch } = useAruna()
  const usage = ref<BucketUsageResponse | null>(null)
  let round = 0
  async function read() {
    const mine = ++round
    if (!bucket.value) return
    const answer = await getBucketUsage(bucket.value, nodeId.value).catch(() => null)
    if (mine === round) usage.value = answer ?? usage.value
  }
  watch(
    [bucket, nodeId, sessionEpoch],
    () => {
      usage.value = null
      void read()
    },
    { immediate: true },
  )
  // An upload into this bucket changes its count; the shown count stays until the new one arrives.
  watch(lastUpload, (done) => {
    if (done?.bucket === bucket.value && done.nodeId === nodeId.value) void read()
  })
  watch(refreshRound, () => void read())
  // So do a deletion, a restore, a move and a copy.
  onPortalEvent('usage', () => void read(), { delay: PORTAL_EVENT_DELAY_MS })
  return usage
}

// The usage of listed buckets, read four at a time and kept for the session, so paging back and
// forth asks each bucket once. A node is null for the connected node.
const listed = ref(new Map<string, BucketUsageResponse | null>())
const pending = new Set<string>()
const queue: { key: string; bucket: string; nodeId: string | null }[] = []
let running = 0
let listedEpoch: number | null = null
// The change of the counts that the listed ones took in last; a closed list hears of none.
let listedRevision = 0
const listedKey = (bucket: string, nodeId: string | null) => `${nodeId ?? ''}/${bucket}`

export function useListedUsage() {
  const { getBucketUsage, sessionEpoch } = useAruna()
  const { revisions } = usePortalEvents()

  function pump() {
    while (running < 4 && queue.length) {
      const next = queue.shift()!
      const epoch = listedEpoch
      running++
      void getBucketUsage(next.bucket, next.nodeId)
        .catch(() => null)
        .then((answer) => {
          running--
          pending.delete(next.key)
          if (epoch === listedEpoch) listed.value = new Map(listed.value).set(next.key, answer)
          pump()
        })
    }
  }

  // Reads a known count again; the old one stays shown until the new one arrives.
  function reread(bucket: string, nodeId: string | null) {
    const key = listedKey(bucket, nodeId)
    if (!listed.value.has(key) || pending.has(key)) return
    pending.add(key)
    queue.push({ key, bucket, nodeId })
  }

  watch(lastUpload, (done) => {
    if (!done) return
    reread(done.bucket, done.nodeId)
    pump()
  })
  // A bucket name holds no slash, so the last one ends the node part of the key.
  function rereadAll() {
    for (const key of listed.value.keys()) {
      const cut = key.lastIndexOf('/')
      reread(key.slice(cut + 1), key.slice(0, cut) || null)
    }
    pump()
  }
  watch(refreshRound, rereadAll)
  // A deletion or restore names its bucket; a move or copy names none.
  onPortalEvent('usage', (_topics, detail) => {
    listedRevision = revisions.usage
    if (typeof detail?.bucket !== 'string') return rereadAll()
    reread(detail.bucket, typeof detail.nodeId === 'string' ? detail.nodeId : null)
    pump()
  })

  function ensure(entries: { bucket: string; nodeId: string | null }[]) {
    if (listedEpoch !== sessionEpoch.value) {
      listedEpoch = sessionEpoch.value
      listed.value = new Map()
      pending.clear()
      queue.length = 0
    }
    if (listedRevision !== revisions.usage) {
      listedRevision = revisions.usage
      rereadAll()
    }
    for (const { bucket, nodeId } of entries) {
      const key = listedKey(bucket, nodeId)
      if (listed.value.has(key) || pending.has(key)) continue
      pending.add(key)
      queue.push({ key, bucket, nodeId })
    }
    pump()
  }

  function textOf(bucket: string, nodeId: string | null): string | null {
    const usage = listed.value.get(listedKey(bucket, nodeId))
    return usage ? usageText(usage) : null
  }

  function partsOf(bucket: string, nodeId: string | null): UsageParts | null {
    const usage = listed.value.get(listedKey(bucket, nodeId))
    return usage ? usageParts(usage) : null
  }

  /** The whole answer of the bucket's node; null while unknown. */
  const usageOf = (bucket: string, nodeId: string | null) => listed.value.get(listedKey(bucket, nodeId)) ?? null

  // Whether the bucket reads files in place at their source; null while unknown.
  function referencedOf(bucket: string, nodeId: string | null): boolean | null {
    const usage = listed.value.get(listedKey(bucket, nodeId))
    return usage ? (usage.referenced_bytes ?? 0) > 0 : null
  }

  /** The stored bytes and whether they are the whole number; null while unknown. */
  function storedOf(bucket: string, nodeId: string | null): { bytes: number; complete: boolean } | null {
    const usage = listed.value.get(listedKey(bucket, nodeId))
    return usage ? { bytes: usage.logical_bytes || (usage.referenced_bytes ?? 0), complete: usage.complete } : null
  }

  // The row's node answered, or failed to; false while its read is still waiting.
  const answered = (bucket: string, nodeId: string | null) => listed.value.has(listedKey(bucket, nodeId))

  return { ensure, textOf, partsOf, usageOf, referencedOf, storedOf, answered }
}
