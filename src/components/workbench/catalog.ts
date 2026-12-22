// The Catalog: everything a person can start in the group of the top bar, in one item shape. It joins
// what the Compute page lists in separate tabs: workflows, tools, notebooks, applets and run templates.
// Each part keeps its own state, so a node that does not answer leaves its part not known, never empty.
import { computed, getCurrentScope, onScopeDispose, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { useAppletAccess } from '@/components/applets/access'
import { useHostedApplets } from '@/components/applets/hosted'
import { useStartAccess } from '@/components/compute/starts/access'
import { useGroupCatalog, type GroupWorkflow } from '@/components/compute/starts/catalog'
import { useHostedWorkflows } from '@/components/compute/starts/hosted'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { useNotebookFinder } from '@/composables/useNotebookFinder'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { onPortalEvent, PORTAL_EVENT_DELAY_MS } from '@/composables/usePortalEvents'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useSavedRuns } from '@/composables/useSavedRuns'
import { useTes } from '@/composables/useTes'
import { apiErrorMessage } from '@/lib/api'
import type { Applet } from '@/lib/api/applets'
import type { Automation } from '@/lib/api/automations'
import { listTools, type ToolCuration, type ToolSummary } from '@/lib/api/workflows'
import { addressOf, servedAt } from '@/lib/applets/access'
import { appletNote, LIFECYCLE_WORDS } from '@/lib/applets/states'
import { LIST_STATES, listRows } from '@/lib/automations/listing'
import { runLead } from '@/lib/automations/starting'
import { featureEnabled } from '@/lib/config'
import { onWake } from '@/lib/poll'
import { folderOf, type FoundNotebook } from '@/lib/notebook/finder'
import { RUN_TEMPLATES, type RunTemplate } from '@/lib/runTemplates'
import type { SavedRun } from '@/lib/savedRuns'
import type { Access, Features } from '@/lib/automations/rights'

export type CatalogKind = 'workflow' | 'tool' | 'notebook' | 'applet' | 'template'

/** The kinds in the order the list shows them, with the words a person reads. */
export const CATALOG_KINDS: ReadonlyArray<{ kind: CatalogKind; one: string; many: string }> = [
  { kind: 'workflow', one: 'Workflow', many: 'Workflows' },
  { kind: 'tool', one: 'Tool', many: 'Tools' },
  { kind: 'notebook', one: 'Notebook', many: 'Notebooks' },
  { kind: 'applet', one: 'Applet', many: 'Applets' },
  { kind: 'template', one: 'Run template', many: 'Run templates' },
]

export const CURATION_WORDS: Record<ToolCuration, string> = { curated: 'Curated', imported: 'Imported', unchecked: 'Unchecked' }

/** Where a start leads: a page of the portal, or an applet's own address in a new tab. */
export type Launch = { to: RouteLocationRaw } | { href: string }

interface ItemBase {
  /** The item's pin key: `workflow:<id>`, `automation:<id>`, `tool:<id>@<version>`, `notebook:<node>/<bucket>/<key>`, `applet:<id>` or `template:<id>`. */
  key: string
  name: string
  /** One short line beside the name; empty where nobody wrote one. */
  about: string
  /** The state of a thing that is not on, such as "Waiting for approval". */
  state?: string
  /** Where it comes from, as a person reads it: the group, a bucket, "Saved on this computer". */
  from: string
  /** Tools only; every other kind has no curation level on the node. */
  curation: ToolCuration | null
  /** Where Run or Open leads for this person now; null where the node would refuse or it cannot start. */
  launch: Launch | null
}

export type CatalogItem = ItemBase &
  (
    | { kind: 'workflow'; workflow: GroupWorkflow | null; automation: Automation | null }
    | { kind: 'tool'; tool: ToolSummary }
    | { kind: 'notebook'; notebook: FoundNotebook; nodeId: string }
    | { kind: 'applet'; applet: Applet }
    | { kind: 'template'; saved: SavedRun | null; builtIn: RunTemplate | null }
  )

/** How far one kind is read: `partial` lists what answered while `missing` names what did not. */
export type PartState = 'loading' | 'ready' | 'partial' | 'failed'

export interface CatalogPart {
  kind: CatalogKind
  state: PartState
  /** The nodes (or, for notebooks, buckets) that did not answer. */
  missing: string[]
  error: string | null
}

/** The one place that says where Run or Open of an item leads; null where it offers none. */
export function launchRoute(item: CatalogItem): Launch | null {
  return item.launch
}

/** Run of a workflow: its launch page, or for one that starts by itself the page the start rules name. */
export function workflowLaunch(workflow: GroupWorkflow | null, automation: Automation | null, access: Access, features: Features, group: string): Launch | null {
  if (automation) {
    const lead = runLead(automation, access, features, group)
    return lead && lead.kind !== 'why' ? { to: lead.to } : null
  }
  if (!workflow || access.write !== true) return null
  return { to: { name: 'workflow-launch', params: { workflowId: workflow.workflow_id } } }
}

/** The group's workflows that start by hand: each saved workflow, and each that starts by itself with a Manual trigger. */
export function workflowItems(workflows: GroupWorkflow[], automations: Automation[], complete: boolean, group: string, start: (automation: Automation | null, workflow: GroupWorkflow | null) => Launch | null): CatalogItem[] {
  return listRows(workflows, automations, complete)
    .filter((row) => !row.automation || row.automation.spec.triggers.some((trigger) => trigger.kind === 'manual'))
    .map((row) => ({
      kind: 'workflow',
      key: row.automation ? `automation:${row.automation.automation_id}` : `workflow:${row.workflow!.workflow_id}`,
      name: row.name,
      about: (row.automation?.description || row.workflow?.description || '').trim(),
      // A workflow that is not on says so, so nobody wonders where its Run went.
      ...(row.state && row.state !== 'on' ? { state: LIST_STATES.find((entry) => entry.value === row.state)!.label } : {}),
      from: group,
      curation: null,
      // A workflow held by one whose host did not answer has no known state, so it offers no Run.
      launch: row.state === null ? null : start(row.automation, row.workflow),
      workflow: row.workflow,
      automation: row.automation,
    }))
}

export function toolItem(tool: ToolSummary, group: string): CatalogItem {
  return {
    kind: 'tool',
    key: `tool:${tool.tool_id}@${tool.version}`,
    name: tool.title,
    about: tool.description?.trim() || `Version ${tool.version}`,
    from: group,
    curation: tool.curation ?? 'unchecked',
    // The node has no launch page for one tool; a tool runs as a step of a workflow.
    launch: null,
    tool,
  }
}

export function notebookItem(notebook: FoundNotebook, nodeId: string, groupId: string): CatalogItem {
  const name = notebook.key.slice(folderOf(notebook.key).length)
  return {
    kind: 'notebook',
    key: `notebook:${nodeId}/${notebook.bucket}/${notebook.key}`,
    name,
    about: folderOf(notebook.key) ? `In ${folderOf(notebook.key)}` : 'In the top folder',
    from: notebook.bucket,
    curation: null,
    launch: { to: { name: 'notebook', params: { bucketId: notebook.bucket, key: notebook.key }, query: { group: groupId, ...(notebook.nodeId ? { node: notebook.nodeId } : {}) } } },
    notebook,
    nodeId,
  }
}

/** An applet opens itself, and only while it is live; its line says its state or where it is served. */
export function appletItem(applet: Applet, group: string): CatalogItem {
  const live = applet.lifecycle === 'live' && applet.serving === 'live'
  const state = live ? undefined : LIFECYCLE_WORDS[applet.lifecycle] ?? 'Not known'
  const note = appletNote(applet)
  return {
    kind: 'applet',
    key: `applet:${applet.applet_id}`,
    name: applet.name,
    about: `${note ? `${note}. ` : ''}${live ? `Served at ${servedAt(applet)[0] ?? applet.host}` : ''}`.trim(),
    from: group,
    curation: null,
    ...(state ? { state } : {}),
    launch: live ? { href: addressOf(applet.host) } : null,
    applet,
  }
}

export function templateItems(saved: SavedRun[], mayRun: boolean): CatalogItem[] {
  const own = saved.map((run): CatalogItem => ({
    kind: 'template',
    key: `template:${run.id}`,
    name: run.name,
    about: `Runs ${run.task.executors?.[0]?.image?.split('/').pop() || 'a container'}`,
    from: 'Saved on this computer',
    curation: null,
    launch: mayRun ? { to: { name: 'compute-new', query: { saved: run.id } } } : null,
    saved: run,
    builtIn: null,
  }))
  const built = RUN_TEMPLATES.map((entry): CatalogItem => ({
    kind: 'template',
    key: `template:builtin:${entry.template || 'blank'}`,
    name: entry.label,
    about: entry.hint,
    from: 'Built into the portal',
    curation: null,
    launch: mayRun ? { to: { name: 'compute-new', ...(entry.template ? { query: { template: entry.template } } : {}) } } : null,
    saved: null,
    builtIn: entry,
  }))
  return [...own, ...built]
}

const ORDER = new Map(CATALOG_KINDS.map((entry, index) => [entry.kind, index]))

/** Pinned items first in the order pinned, then by kind and name. */
export function orderItems(items: CatalogItem[], pins: readonly string[]): CatalogItem[] {
  const pinned = new Map(pins.map((key, index) => [key, index]))
  return [...items].sort((left, right) => {
    const a = pinned.get(left.key) ?? Infinity
    const b = pinned.get(right.key) ?? Infinity
    if (a !== b) return a - b
    return (ORDER.get(left.kind)! - ORDER.get(right.kind)!) || left.name.localeCompare(right.name, 'en', { sensitivity: 'base' })
  })
}

// The tools of the group from the connected node, page by page; a newer read drops an older answer.
function useGroupTools(groupId: Ref<string>) {
  const items = shallowRef<ToolSummary[]>([])
  const loaded = ref(false)
  const error = ref<string | null>(null)
  let generation = 0
  let controller: AbortController | null = null

  async function reload() {
    controller?.abort()
    const id = ++generation
    const group = groupId.value
    const epoch = sessionEpoch.value
    error.value = null
    if (!group) return
    const active = new AbortController()
    controller = active
    try {
      const client = await nodeClientReady(null, epoch, active.signal)
      const found: ToolSummary[] = []
      let cursor: string | undefined
      do {
        const page = await listTools({ group_id: group, cursor, limit: 200 }, client, active.signal)
        found.push(...page.items)
        cursor = page.next_cursor ?? undefined
      } while (cursor)
      if (id !== generation) return
      items.value = found
      loaded.value = true
    } catch (cause) {
      if (id !== generation || active.signal.aborted) return
      error.value = apiErrorMessage(cause)
    }
  }

  watch([groupId, sessionEpoch], () => {
    items.value = []
    loaded.value = false
    void reload()
  }, { immediate: true })

  return { items, loaded, error, reload }
}

/** Which kinds the group may use now: the same switches the Compute page reads. */
export function useCatalogKinds() {
  const { shown, optedIn } = usePortalFeatures()
  const { tesEnabled } = useTes()
  // A group that opted in sees workflows, also where the portal switch leaves them off.
  const workflows = computed(() => (featureEnabled('workflows') && shown('workflows')) || optedIn('workflows'))
  return computed<Record<CatalogKind, boolean>>(() => ({
    workflow: workflows.value,
    tool: workflows.value,
    notebook: tesEnabled.value && shown('notebooks'),
    applet: shown('applets'),
    template: tesEnabled.value,
  }))
}

/** Everything the person can start in the group, bound to the session, the group and each read. */
export function useCatalog(groupId: Ref<string | null>) {
  const { myGroups } = useAruna()
  const { access, features } = useStartAccess()
  const applets = useAppletAccess()
  const { displayName, localNodeId } = useRealmNodes()
  const kinds = useCatalogKinds()
  const group = computed(() => groupId.value ?? '')
  const groupName = computed(() => myGroups.value.find((entry) => entry.id === group.value)?.name ?? 'This group')
  // A kind that is off reads nothing: its readers get no group.
  const groupOf = (kind: CatalogKind) => computed(() => (kinds.value[kind] ? group.value : ''))

  const workflowGroup = groupOf('workflow')
  const whole = useGroupCatalog(workflowGroup, () => Boolean(workflowGroup.value))
  const hosted = useHostedWorkflows(workflowGroup)
  const tools = useGroupTools(groupOf('tool'))
  const hostedApplets = useHostedApplets(groupOf('applet'))
  const finder = useNotebookFinder()
  const saved = useSavedRuns()
  watch([() => kinds.value.notebook, group], ([on, id]) => {
    if (on && id && finder.state.value === 'idle') void finder.load()
  }, { immediate: true })

  const items: ComputedRef<CatalogItem[]> = computed(() => {
    const id = group.value
    if (!id) return []
    const name = groupName.value
    const write = access(id).write === true
    const all: CatalogItem[] = []
    if (kinds.value.workflow) {
      const complete = hosted.loaded.value && !hosted.failed.value.length
      all.push(...workflowItems(whole.items.value, hosted.loaded.value ? hosted.items.value : [], complete, name, (automation, workflow) =>
        workflowLaunch(workflow, automation, access(id), features(id, automation?.host_node ?? null), name)))
    }
    if (kinds.value.tool) all.push(...tools.items.value.map((tool) => toolItem(tool, name)))
    if (kinds.value.notebook && finder.state.value === 'ready') {
      all.push(...finder.notebooks.value.map((notebook) => notebookItem(notebook, notebook.nodeId ?? localNodeId.value ?? 'local', id)))
    }
    if (kinds.value.applet && applets.access(id).read) {
      all.push(...hostedApplets.items.value.filter((applet) => applet.lifecycle !== 'taken_down' && applet.group_id === id).map((applet) => appletItem(applet, name)))
    }
    if (kinds.value.template) all.push(...templateItems(saved.runs.value, write))
    return all
  })

  const names = (list: Array<{ name: string }>) => [...new Set(list.map((node) => node.name))]
  const parts: ComputedRef<CatalogPart[]> = computed(() => {
    const out: CatalogPart[] = []
    const part = (kind: CatalogKind, state: PartState, missing: string[] = [], error: string | null = null) => out.push({ kind, state, missing, error })
    if (kinds.value.workflow) {
      if (whole.error.value) part('workflow', 'failed', [displayName(null)], whole.error.value)
      else if (!whole.loaded.value || !hosted.loaded.value) part('workflow', 'loading')
      else part('workflow', hosted.failed.value.length ? 'partial' : 'ready', names(hosted.failed.value))
    }
    if (kinds.value.tool) {
      if (tools.error.value) part('tool', 'failed', [displayName(null)], tools.error.value)
      else part('tool', tools.loaded.value ? 'ready' : 'loading')
    }
    if (kinds.value.notebook) {
      const state = finder.state.value
      if (state === 'error') part('notebook', 'failed', [displayName(null)], finder.error.value)
      else if (state !== 'ready') part('notebook', 'loading')
      else {
        const missing = [...finder.failed.value, ...finder.partial.value].map((bucket) => displayName(finder.nodes.value.get(bucket) ?? null))
        missing.push(...finder.unlisted.value.map((node) => displayName(node)))
        part('notebook', missing.length ? 'partial' : 'ready', [...new Set(missing)])
      }
    }
    if (kinds.value.applet) {
      if (!hostedApplets.loaded.value) part('applet', 'loading')
      else part('applet', hostedApplets.failed.value.length ? 'partial' : 'ready', names(hostedApplets.failed.value))
    }
    if (kinds.value.template) part('template', 'ready')
    return out
  })

  function reload() {
    if (kinds.value.workflow) {
      void whole.reload()
      void hosted.reload()
    }
    if (kinds.value.tool) void tools.reload()
    if (kinds.value.notebook) void finder.load()
    if (kinds.value.applet) void hostedApplets.reload()
  }

  // A change made elsewhere, by the assistant or in another tab, shows without a manual refresh.
  onPortalEvent(['workflows', 'automations', 'applets', 'notebooks', 'workbench'], (topics) => {
    if (topics.includes('workbench')) return reload()
    if (kinds.value.workflow && (topics.includes('workflows') || topics.includes('automations'))) {
      void whole.reload()
      void hosted.reload()
    }
    if (kinds.value.applet && topics.includes('applets')) void hostedApplets.reload()
    if (kinds.value.notebook && topics.includes('notebooks')) void finder.load()
  }, { delay: PORTAL_EVENT_DELAY_MS })
  const unwake = onWake(reload)
  if (getCurrentScope()) onScopeDispose(unwake)

  return { items, parts, kinds, groupName, reload }
}
