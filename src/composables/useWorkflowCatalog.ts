// The workflow catalog and the tool catalog of the workflow studio: cursor pages from the node,
// filtered by group, language and text. Every answer is bound to the session, the node, the
// filters and the page it was asked for; a newer question drops an older answer.
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { useListPages } from '@/composables/useListPages'
import { apiErrorMessage, type ApiClientOptions, type ApiRole } from '@/lib/api'
import {
  deleteWorkflow,
  listTools,
  listWorkflows,
  type CursorPage,
  type ToolCuration,
  type ToolSummary,
  type WorkflowSummary,
} from '@/lib/api/workflows'

const SEARCH_DELAY_MS = 300

/** Whether the caller's roles in a group grant any WRITE; READ-only members get no write actions. */
export function writesInGroup(roles: readonly ApiRole[]): boolean {
  return roles.some((role) => Object.values(role.permissions).some((value) => value.toLowerCase() === 'write'))
}

/** The caller's groups, and the ones where workflows may be created and saved. The node still decides. */
export function useWorkflowGroups() {
  const { userInfo } = useAruna()
  const groups = computed(() => userInfo.value?.groups ?? [])
  const writable = computed(() => groups.value.filter((group) => writesInGroup(group.roles)))
  return {
    groups,
    writable,
    canWrite: (groupId: string | null | undefined) => Boolean(groupId) && writable.value.some((group) => group.group_id === groupId),
  }
}

export type ListState = 'loading' | 'error' | 'empty' | 'ready'

interface CursorListOptions<T> {
  /** The question as text; a change starts over at the first page. */
  key: () => string
  /** False while the question cannot be asked yet, like without a group. */
  ready?: () => boolean
  /** The node to ask; null asks the connected node. */
  node?: () => string | null
  fetchPage: (cursor: string | undefined, limit: number, client: ApiClientOptions, signal: AbortSignal) => Promise<CursorPage<T>>
  /** Waits for a pause in typing before the first page of a new question. */
  debounce?: () => boolean
}

// One cursor listing with Previous and Next. A failure keeps the shown page and says why.
function useCursorList<T>(options: CursorListOptions<T>) {
  const { sessionEpoch, authToken, apiBaseUrl } = useAruna()
  const pages = useListPages()
  const items = shallowRef<T[]>([])
  const total = ref<number | null>(null)
  const loaded = ref(false)
  const loading = ref(false)
  const error = ref<string | null>(null)
  let generation = 0
  let controller: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  async function load() {
    clearTimeout(timer)
    controller?.abort()
    const id = ++generation
    const epoch = sessionEpoch.value
    const asked = options.key()
    if (!authToken.value || (options.ready && !options.ready())) {
      items.value = []
      loaded.value = false
      loading.value = false
      return
    }
    const active = new AbortController()
    controller = active
    loading.value = true
    error.value = null
    try {
      const client = await nodeClientReady(options.node?.() ?? null, epoch, active.signal)
      const page = await options.fetchPage(pages.token.value, pages.pageSize.value, client, active.signal)
      if (id !== generation || epoch !== sessionEpoch.value || asked !== options.key()) return
      items.value = page.items
      total.value = page.total ?? null
      pages.nextToken.value = page.next_cursor ?? undefined
      loaded.value = true
    } catch (cause) {
      if (id !== generation || active.signal.aborted) return
      error.value = apiErrorMessage(cause)
    } finally {
      if (id === generation) loading.value = false
    }
  }

  function startOver() {
    pages.reset()
    clearTimeout(timer)
    if (options.debounce?.()) {
      generation++
      controller?.abort()
      loading.value = true
      timer = setTimeout(() => void load(), SEARCH_DELAY_MS)
    } else void load()
  }

  // A new question, session or node never shows the rows of the old one as its own.
  watch([options.key, sessionEpoch, apiBaseUrl, authToken], () => {
    items.value = []
    total.value = null
    loaded.value = false
    startOver()
  }, { immediate: true })

  onScopeDispose(() => {
    generation++
    controller?.abort()
    clearTimeout(timer)
  })

  const state = computed<ListState>(() => {
    if (!loaded.value) return error.value ? 'error' : 'loading'
    if (!items.value.length && pages.page.value === 1 && !error.value) return 'empty'
    return 'ready'
  })

  return {
    items,
    total,
    state,
    loading,
    error,
    page: pages.page,
    pageSize: pages.pageSize,
    hasNext: computed(() => Boolean(pages.nextToken.value)),
    reload: load,
    next() {
      if (pages.next()) void load()
    },
    previous() {
      if (pages.previous()) void load()
    },
    setPageSize(size: number) {
      pages.setPageSize(size)
      void load()
    },
  }
}

export type WorkflowScope = 'group' | 'readable'

export interface WorkflowFilters {
  groupId: Ref<string>
  /** `group` lists one group, `readable` adds public workflows of other groups. */
  scope: Ref<WorkflowScope>
  language: Ref<string>
  text: Ref<string>
  format?: Ref<string>
}

export function useWorkflowCatalog(filters: WorkflowFilters) {
  const query = () => ({
    group_id: filters.scope.value === 'group' ? filters.groupId.value || undefined : undefined,
    language: filters.language.value || undefined,
    edam_format: filters.format?.value || undefined,
    q: filters.text.value.trim() || undefined,
  })
  let lastText = filters.text.value
  const list = useCursorList<WorkflowSummary>({
    key: () => JSON.stringify(query()),
    ready: () => filters.scope.value !== 'group' || Boolean(filters.groupId.value),
    debounce: () => {
      const typed = filters.text.value !== lastText
      lastText = filters.text.value
      return typed
    },
    fetchPage: (cursor, limit, client, signal) => listWorkflows({ ...query(), cursor, limit }, client, signal),
  })
  const removing = ref('')
  const removeError = ref<string | null>(null)

  async function remove(workflow: WorkflowSummary) {
    removing.value = workflow.workflow_id
    removeError.value = null
    try {
      await deleteWorkflow(workflow.workflow_id, await nodeClientReady(null))
      await list.reload()
    } catch (cause) {
      removeError.value = apiErrorMessage(cause)
    } finally {
      removing.value = ''
    }
  }

  return { ...list, remove, removing, removeError }
}

export interface ToolFilters {
  groupId: Ref<string>
  language: Ref<string>
  curation: Ref<'' | ToolCuration>
  text: Ref<string>
  format?: Ref<string>
}

export function useToolCatalog(filters: ToolFilters) {
  const query = () => ({
    group_id: filters.groupId.value || undefined,
    language: filters.language.value || undefined,
    format: filters.format?.value || undefined,
    q: filters.text.value.trim() || undefined,
  })
  let lastText = filters.text.value
  const list = useCursorList<ToolSummary>({
    key: () => JSON.stringify({ ...query(), curation: filters.curation.value }),
    debounce: () => {
      const typed = filters.text.value !== lastText
      lastText = filters.text.value
      return typed
    },
    fetchPage: async (cursor, limit, client, signal) => {
      // The curation filter travels along; a node that does not know it is filtered here too.
      const curation = filters.curation.value
      const page = await listTools({ ...query(), cursor, limit, curation: curation || undefined }, client, signal)
      return curation ? { ...page, items: page.items.filter((tool) => (tool.curation ?? 'unchecked') === curation), total: null } : page
    },
  })
  return list
}
