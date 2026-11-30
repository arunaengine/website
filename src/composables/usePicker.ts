// The choices of a searchable picker, one page at a time. A remote source pages a server answer
// by query and opaque cursor and cancels a read a newer one replaces; a local source pages a list
// already loaded. Both keep the chosen item by its identity, also when its page is not shown.
import { computed, ref, shallowRef, watch, type Ref } from 'vue'

export interface PickerPage<T> {
  items: T[]
  /** The cursor of the next page; null once the source has no more. */
  next: string | null
  /** Nodes that did not answer this page; their items may be missing. */
  failed?: number
}

export interface RemotePickerOptions<T> {
  /** Reads one page for the query from `cursor` (null for the first page). */
  fetchPage: (query: string, cursor: string | null, signal: AbortSignal) => Promise<PickerPage<T>>
  key: (item: T) => string
  /** Items a picker cannot offer, such as people who are members already. */
  exclude?: (item: T) => boolean
  /** The shortest query that is sent; shorter ones show nothing. */
  minLength?: number
  /** Anything else that a page belongs to, such as the account or the group. */
  scope?: () => unknown
}

export function useRemotePicker<T>(options: RemotePickerOptions<T>) {
  const query = ref('')
  const raw = shallowRef<T[]>([])
  const state = ref<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  const error = ref<string | null>(null)
  const failed = ref(0)
  const selected = shallowRef<T | null>(null)
  // cursors[i] opened page i; the first page has none.
  const cursors = ref<(string | null)[]>([null])
  const index = ref(0)
  const next = ref<string | null>(null)
  let controller: AbortController | null = null
  let generation = 0

  // A page without items that names another page is skipped; a cursor named twice ends the walk.
  async function open(at: number, chain: (string | null)[]) {
    controller?.abort()
    const active = new AbortController()
    controller = active
    const mine = ++generation
    const text = query.value.trim()
    state.value = 'loading'
    error.value = null
    try {
      let cursor = chain[at] ?? null
      const seen = new Set<string>()
      let page!: PickerPage<T>
      let missing = 0
      for (;;) {
        page = await options.fetchPage(text, cursor, active.signal)
        if (mine !== generation) return
        missing += page.failed ?? 0
        if (page.items.length || !page.next || seen.has(page.next)) break
        seen.add(page.next)
        cursor = page.next
      }
      raw.value = page.items
      next.value = page.next && !seen.has(page.next) ? page.next : null
      failed.value = missing
      cursors.value = [...chain.slice(0, at), chain[at] ?? null]
      index.value = at
      state.value = 'ready'
    } catch (cause) {
      if (mine !== generation || active.signal.aborted) return
      error.value = cause instanceof Error ? cause.message : String(cause)
      state.value = 'failed'
    }
  }

  function reset() {
    controller?.abort()
    generation++
    raw.value = []
    next.value = null
    failed.value = 0
    cursors.value = [null]
    index.value = 0
    error.value = null
    state.value = 'idle'
  }

  /** Searches from the first page; a query shorter than `minLength` shows nothing. */
  function search(text: string) {
    query.value = text
    reset()
    if (text.trim().length < (options.minLength ?? 0)) return Promise.resolve()
    return open(0, [null])
  }

  function nextPage() {
    if (!next.value || state.value === 'loading') return Promise.resolve()
    return open(index.value + 1, [...cursors.value.slice(0, index.value + 1), next.value])
  }

  function previousPage() {
    if (index.value === 0 || state.value === 'loading') return Promise.resolve()
    return open(index.value - 1, cursors.value)
  }

  if (options.scope) watch(options.scope, () => {
    reset()
    selected.value = null
    query.value = ''
  })

  const items = computed(() => raw.value.filter((item) => !options.exclude?.(item)))
  return {
    query,
    items,
    /** How many items of this page the picker leaves out. */
    excluded: computed(() => raw.value.length - items.value.length),
    state,
    error,
    /** Nodes that did not answer; the page may lack their items, which is no node failure of the picker. */
    failed,
    selected,
    page: computed(() => index.value + 1),
    hasNext: computed(() => Boolean(next.value)),
    hasPrevious: computed(() => index.value > 0),
    search,
    nextPage,
    previousPage,
    reset,
    choose: (item: T | null) => (selected.value = item),
    isSelected: (item: T) => Boolean(selected.value && options.key(selected.value) === options.key(item)),
  }
}

/** A loaded list searched and paged in memory, so a long list never renders every item. */
export function useLocalPicker<T>(source: Ref<readonly T[]>, text: (item: T) => string, size = 10) {
  const query = ref('')
  const page = ref(1)
  const pageSize = ref(size)
  watch([query, () => source.value.length, pageSize], () => (page.value = 1))
  const matches = computed(() => {
    const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return words.length ? source.value.filter((item) => words.every((word) => text(item).toLowerCase().includes(word))) : source.value
  })
  const pages = computed(() => Math.max(1, Math.ceil(matches.value.length / pageSize.value)))
  const items = computed(() => matches.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
  return {
    query,
    page,
    pageSize,
    pages,
    total: computed(() => matches.value.length),
    items,
    hasNext: computed(() => page.value < pages.value),
    hasPrevious: computed(() => page.value > 1),
    nextPage: () => (page.value = Math.min(pages.value, page.value + 1)),
    previousPage: () => (page.value = Math.max(1, page.value - 1)),
  }
}
