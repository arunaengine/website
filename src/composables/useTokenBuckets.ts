// Buckets of one group on the connected node that a new S3 key may get a session
// token for: every encrypted one, one page of the group's buckets at a time by its
// cursor, so only the buckets on screen are checked. An answer for another group,
// session or later request is dropped.
import { computed, ref, watch, type Ref } from 'vue'
import { ApiError, getBucketEncryption, listGroupDataPaths } from '@/lib/api'
import { tokenEligible } from '@/lib/bucketEncryption'
import { errorMessage } from '@/lib/utils'
import { apiBaseUrl, refreshContext, sessionEpoch } from './aruna/state'

export type TokenBucketsState = 'idle' | 'loading' | 'ready' | 'refused' | 'failed'

const PAGE_SIZE = 25
const BATCH_SIZE = 6

function bucketName(permissionPath: string): string {
  return permissionPath.replace(/\/+$/, '').split('/').pop() ?? ''
}

export function useTokenBuckets(groupId: Ref<string>, active: Ref<boolean>) {
  const buckets = ref<string[]>([])
  const state = ref<TokenBucketsState>('idle')
  const error = ref<string | null>(null)
  /** Buckets whose encryption state was not reported; they are not offered. */
  const unchecked = ref(0)
  // cursors[i] opened page i; the first page has none.
  const cursors = ref<(string | undefined)[]>([undefined])
  const index = ref(0)
  const next = ref<string | null>(null)
  let run = 0

  async function load(group: string, at = 0) {
    const current = run
    const { client, epoch } = refreshContext()
    const live = () => current === run && epoch === sessionEpoch.value
    try {
      const cursor = cursors.value[at]
      const page = await listGroupDataPaths(group, { delimiter: '/', limit: PAGE_SIZE, ...(cursor ? { continuationToken: cursor } : {}) }, client)
      if (!live()) return
      const names = page.entries
        .filter((entry) => entry.kind === 'folder')
        .map((entry) => bucketName(entry.permission_path))
      const offered: string[] = []
      let failed = 0
      for (let start = 0; start < names.length; start += BATCH_SIZE) {
        const batch = names.slice(start, start + BATCH_SIZE)
        const answers = await Promise.allSettled(batch.map((name) => getBucketEncryption(name, client)))
        if (!live()) return
        answers.forEach((answer, index) => {
          if (answer.status === 'rejected') failed += 1
          else if (tokenEligible(answer.value)) offered.push(batch[index])
        })
      }
      buckets.value = offered
      unchecked.value = failed
      index.value = at
      next.value = page.continuation_token && page.continuation_token !== cursor ? page.continuation_token : null
      state.value = 'ready'
    } catch (cause) {
      if (!live()) return
      const refused = cause instanceof ApiError && (cause.status === 401 || cause.status === 403)
      state.value = refused ? 'refused' : 'failed'
      error.value = errorMessage(cause)
    }
  }

  watch(
    [groupId, active, sessionEpoch, apiBaseUrl],
    ([group, on, epoch, base], previous) => {
      run += 1
      const sameContext = group === previous[0] && epoch === previous[2] && base === previous[3]
      if (sameContext && (!on || state.value === 'ready')) return
      buckets.value = []
      unchecked.value = 0
      cursors.value = [undefined]
      index.value = 0
      next.value = null
      error.value = null
      state.value = on && group ? 'loading' : 'idle'
      if (on && group) void load(group)
    },
    { immediate: true },
  )

  function turn(at: number) {
    const group = groupId.value
    if (!group || state.value === 'loading') return Promise.resolve()
    run += 1
    state.value = 'loading'
    return load(group, at)
  }
  function nextPage() {
    if (!next.value || state.value === 'loading') return Promise.resolve()
    cursors.value = [...cursors.value.slice(0, index.value + 1), next.value]
    return turn(index.value + 1)
  }
  const previousPage = () => (index.value > 0 ? turn(index.value - 1) : Promise.resolve())

  /**
   * The chosen buckets asked again now: `gone` are no longer encrypted for this person, of `unread`
   * nobody knows because the check itself failed.
   */
  async function recheck(names: readonly string[]): Promise<{ gone: string[]; unread: string[] }> {
    const { client } = refreshContext()
    const answers = await Promise.allSettled(names.map((name) => getBucketEncryption(name, client)))
    const gone: string[] = []
    const unread: string[] = []
    answers.forEach((answer, at) => {
      if (answer.status === 'fulfilled') {
        if (!tokenEligible(answer.value)) gone.push(names[at]!)
      } else if (answer.reason instanceof ApiError && [403, 404].includes(answer.reason.status)) gone.push(names[at]!)
      else unread.push(names[at]!)
    })
    return { gone, unread }
  }

  return {
    buckets, state, error, unchecked, recheck, nextPage, previousPage,
    page: computed(() => index.value + 1),
    hasNext: computed(() => Boolean(next.value)),
    hasPrevious: computed(() => index.value > 0),
  }
}
