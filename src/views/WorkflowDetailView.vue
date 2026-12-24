<script setup lang="ts">
// One workflow: what it is, its versions, whether the chosen version checks, its graph and its code.
// Run starts it; Edit opens the studio for a composed workflow the caller may write.
import { computed, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ListPager from '@/components/ui/ListPager.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import FactTile from '@/components/ui/FactTile.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import InputSummary from '@/components/compute/workflows/InputSummary.vue'
import WorkflowCode from '@/components/compute/workflows/WorkflowCode.vue'
import WorkflowDagCanvas from '@/components/compute/workflows/WorkflowDagCanvas.vue'
import GraphNodeDialog from '@/components/compute/workflows/GraphNodeDialog.vue'
import { graphPlacer, previewGraph } from '@/components/compute/workflows/nodeData'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { usePagedList } from '@/composables/usePagedList'
import { useHostNodes } from '@/components/compute/starts/nodes'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useStartAccess } from '@/components/compute/starts/access'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { useWorkflowDeleteCheck } from '@/composables/useWorkflowDeleteCheck'
import { ApiError, failureText } from '@/lib/api'
import {
  checkWorkflowVersion,
  deleteWorkflow,
  getWorkflow,
  getVersionFiles,
  getWorkflowGraph,
  getWorkflowSchema,
  languageLabel,
  everyPage,
  listWorkflowVersions,
  type WorkflowCheck,
  type WorkflowGraph,
  type WorkflowSummary,
  type VersionFiles,
  type WorkflowVersion,
} from '@/lib/api/workflows'
import { isDesktop } from '@/lib/desktop'
import { formatCount } from '@/lib/formatCount'
import { formatBytes, formatDateTime } from '@/lib/utils'
import { ChevronDown, Code, Ellipsis, FileCode, FileInput, GitBranch, History, Pencil, Play, Trash2, Users, Waypoints, CalendarDays, ClipboardCheck } from '@lucide/vue'

const route = useRoute()
const router = useRouter()
const { sessionEpoch } = useAruna()
const groups = useWorkflowGroups()

const workflowId = computed(() => String(route.params.workflowId ?? ''))
const asked = computed(() => (typeof route.query.version === 'string' ? route.query.version : ''))

const workflow = shallowRef<WorkflowSummary | null>(null)
const versions = shallowRef<WorkflowVersion[]>([])
const check = shallowRef<WorkflowCheck | null>(null)
// Why the check request failed; a failed request is not the same as no check.
const checkError = ref<string | null>(null)
const graph = shallowRef<WorkflowGraph | null>(null)
const state = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref<string | null>(null)
// The node answered that it knows no such workflow for this person.
const missing = ref(false)
const graphError = ref<string | null>(null)
// The stored files of the chosen version, read from the node; null while unknown.
const files = shallowRef<VersionFiles | null>(null)
const filesError = ref<string | null>(null)
const shownPath = ref('')
// The input schema of the chosen version; null while unknown.
const schema = shallowRef<Record<string, unknown> | null>(null)
const schemaError = ref<string | null>(null)
let generation = 0
let controller: AbortController | null = null

const version = computed(() => asked.value || workflow.value?.latest_version || versions.value[0]?.version || '')

async function load() {
  controller?.abort()
  const active = new AbortController()
  controller = active
  const id = ++generation
  const epoch = sessionEpoch.value
  const target = workflowId.value
  const current = () => id === generation && epoch === sessionEpoch.value && target === workflowId.value
  state.value = 'loading'
  error.value = null
  missing.value = false
  graphError.value = null
  check.value = null
  checkError.value = null
  graph.value = null
  files.value = null
  shownPath.value = ''
  filesError.value = null
  schema.value = null
  schemaError.value = null
  try {
    const api = await nodeClientReady(null, epoch, active.signal)
    const [summary, page] = await Promise.all([getWorkflow(target, api, active.signal), everyPage((cursor) => listWorkflowVersions(target, { limit: 100, cursor }, api, active.signal))])
    if (!current()) return
    workflow.value = summary
    versions.value = page.items
    state.value = 'ready'
    const chosen = version.value
    if (!chosen) return
    const [checked, stored, shape, inputs] = await Promise.all([
      checkWorkflowVersion(target, chosen, api, active.signal).catch((cause) => {
        if (current()) checkError.value = failureText(cause)
        return null
      }),
      getVersionFiles(target, chosen, api, undefined, active.signal).catch((cause) => {
        if (current()) filesError.value = failureText(cause)
        return null
      }),
      getWorkflowGraph(target, chosen, api, active.signal).catch((cause) => {
        if (current()) graphError.value = failureText(cause)
        return null
      }),
      getWorkflowSchema(target, chosen, api, active.signal).catch((cause) => {
        if (current()) schemaError.value = failureText(cause)
        return null
      }),
    ])
    if (!current() || chosen !== version.value) return
    check.value = checked
    graph.value = shape
    files.value = stored
    schema.value = inputs
  } catch (cause) {
    if (!current() || active.signal.aborted) return
    state.value = 'error'
    error.value = failureText(cause)
    // 400: the address holds no workflow ID at all.
    missing.value = cause instanceof ApiError && (cause.status === 404 || cause.status === 400)
  }
}
watch([workflowId, asked, sessionEpoch], () => void load(), { immediate: true })
onScopeDispose(() => {
  generation++
  controller?.abort()
})

const canWrite = computed(() => Boolean(workflow.value && (workflow.value.can_write ?? groups.canWrite(workflow.value.group_id))))
const editable = computed(() => canWrite.value && workflow.value?.language === 'uwe')
// A run starts in the group of the top bar; a person who may only read there gets no Run.
const { access } = useStartAccess()
const mayRun = computed(() => access(activeGroupId.value ?? '').write !== false)
const groupName = (id: string) => groups.groups.value.find((group) => group.group_id === id)?.display_name || 'Another group'
// The open version shows its number alone, as what changed in it stands below; the others name both.
const versionOptions = computed(() => versions.value.map((entry) => ({ value: entry.version, label: entry.message && entry.version !== version.value ? `${entry.version}, ${entry.message}` : entry.version })))
const changeNote = computed(() => versions.value.find((entry) => entry.version === version.value)?.message ?? '')
function chooseVersion(next: string) {
  void router.replace({ query: { ...route.query, version: next === workflow.value?.latest_version ? undefined : next } })
}

const room = ref(0)
const place = graphPlacer()
const canvas = computed(() => place(graph.value ? previewGraph(graph.value) : { nodes: [], edges: [] }, room.value))
// The card a person opened; it stays while the dialog closes.
const openedCard = ref<string | null>(null)
const cardOpen = ref(false)
const card = computed(() => canvas.value.nodes.find((node) => node.id === openedCard.value)?.data ?? null)
function openCard(id: string) {
  openedCard.value = id
  cardOpen.value = true
}
const errors = computed(() => check.value?.diagnostics.filter((entry) => entry.severity === 'error') ?? [])
const warnings = computed(() => check.value?.diagnostics.filter((entry) => entry.severity !== 'error') ?? [])
const fileList = computed(() => files.value?.files ?? [])
const filePager = usePagedList(fileList)
// Where the node says the opened step stands, when that file is among those shown below.
const codePlace = computed(() => {
  const step = graph.value?.nodes.find((node) => node.id === openedCard.value)
  const index = fileList.value.findIndex((file) => file.path === step?.file)
  return index < 0 ? null : { index, path: fileList.value[index]!.path, line: step?.line ?? null }
})
const jump = ref<{ line: number | null; at: number } | null>(null)
async function openCode() {
  const place = codePlace.value
  if (!place) return
  filePager.page.value = Math.floor(place.index / filePager.pageSize.value) + 1
  shownPath.value = place.path
  jump.value = { line: place.line, at: Date.now() }
  await nextTick()
  document.getElementById('code-target')?.scrollIntoView({ block: 'center' })
}
function linesOf(content: string): string {
  const lines = content.replace(/\n$/, '').split('\n').length
  return `${formatCount(lines)}\u00a0${lines === 1 ? 'line' : 'lines'}`
}
const runRoute = computed(() => ({ name: 'workflow-launch', params: { workflowId: workflowId.value }, query: asked.value ? { version: asked.value } : {} }))

const deleting = ref(false)
const removing = ref(false)
const removeError = ref<string | null>(null)
const hostNodes = useHostNodes()
const { targets } = useRealmNodes()
watch([workflowId, sessionEpoch], () => { deleting.value = false })
const { note: dependencyNote, checking } = useWorkflowDeleteCheck({
  target: computed(() => (deleting.value && workflow.value ? { workflowId: workflowId.value, groupId: workflow.value.group_id } : null)),
  epoch: sessionEpoch,
  hostNodes,
  groupIds: computed(() => groups.groups.value.map((group) => group.group_id)),
  leftOut: computed(() => isDesktop() || targets.value.filter((node) => node.kind !== 'user').length > hostNodes.value.length),
})
function askDelete() {
  removeError.value = null
  deleting.value = true
}
async function confirmDelete() {
  if (!deleting.value || checking.value || removing.value) return
  const epoch = sessionEpoch.value
  const target = workflowId.value
  removing.value = true
  removeError.value = null
  try {
    await deleteWorkflow(target, await nodeClientReady(null, epoch))
    if (epoch !== sessionEpoch.value || target !== workflowId.value) return
    deleting.value = false
    void router.push({ name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-workflows' })
  } catch (cause) {
    if (epoch === sessionEpoch.value && target === workflowId.value) removeError.value = `The workflow could not be deleted: ${failureText(cause)}`
  } finally {
    removing.value = false
  }
}
</script>

<template>
  <div>
    <PageHeader :icon="GitBranch" :title="workflow?.name ?? 'Workflow'" :crumbs="[{ label: 'Workflows', to: { name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-workflows' } }, { label: workflow?.name ?? 'Workflow' }]" :docs="{ topic: 'compute-run', section: 'Follow the run' }">
      <template v-if="workflow" #actions>
        <SearchableSelect v-if="versionOptions.length > 1" :model-value="version" :options="versionOptions" label="Version" aria-label="Version" class="h-8 w-auto min-w-28 text-xs" @update:model-value="chooseVersion" />
        <Button v-if="editable" variant="outline" size="sm" class="max-sm:hidden" as-child>
          <RouterLink :to="{ name: 'workflow-edit', params: { workflowId } }"><Pencil class="size-3.5" /> Edit</RouterLink>
        </Button>
        <Button v-if="canWrite && workflow.language !== 'uwe'" variant="outline" size="sm" as-child>
          <RouterLink :to="{ name: 'workflow-import', query: { into: workflowId } }">Import a newer version</RouterLink>
        </Button>
        <Button v-if="version && mayRun" size="sm" as-child>
          <RouterLink :to="runRoute"><Play class="size-3.5" /> Run</RouterLink>
        </Button>
        <DropdownMenu v-if="canWrite">
          <DropdownMenuTrigger as-child>
            <Button variant="outline" size="icon-sm" aria-label="More workflow actions" title="More actions"><Ellipsis class="size-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-52">
            <!-- A phone keeps its actions on one row. -->
            <DropdownMenuItem v-if="editable" class="sm:hidden" as-child><RouterLink :to="{ name: 'workflow-edit', params: { workflowId } }"><Pencil class="size-3.5" /> Edit</RouterLink></DropdownMenuItem>
            <DropdownMenuItem class="text-destructive focus:text-destructive" @click="askDelete"><Trash2 class="size-3.5" /> Delete workflow</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>
    </PageHeader>

    <div class="w-full space-y-8 page-x py-6">
      <SectionSkeleton v-if="state === 'loading'" />
      <EmptyState v-else-if="state === 'error' && missing" title="Workflow unavailable" description="Possibly deleted or inaccessible">
        <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-workflows' }">All workflows</RouterLink></Button>
      </EmptyState>
      <ErrorPanel v-else-if="state === 'error'" :message="error || 'Workflow unavailable'" @retry="load" />
      <template v-else-if="workflow">
        <section class="surface space-y-5 p-5">
          <p v-if="workflow.description" class="max-w-[90ch] whitespace-pre-line text-[15px] leading-6">{{ workflow.description }}</p>
          <dl class="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
            <!-- The header chooses among several versions; here stands what the shown one changed. -->
            <FactTile v-if="versionOptions.length <= 1 || changeNote" :icon="History" :label="versionOptions.length > 1 ? 'Change' : 'Version'" :class="changeNote ? 'max-sm:col-span-2' : ''">
              <template v-if="versionOptions.length <= 1">{{ version || '-' }}</template>
              <span v-if="changeNote" class="block" :class="versionOptions.length > 1 ? '' : 'text-[13px] font-normal leading-[18px]'" data-change-note>{{ changeNote }}</span>
            </FactTile>
            <FactTile :icon="Code" label="Language">{{ languageLabel(workflow.language) }}</FactTile>
            <!-- The top bar names the active group, so only another group or a public workflow says whose it is. -->
            <FactTile v-if="workflow.group_id !== activeGroupId || workflow.visibility === 'public'" :icon="Users" label="Group">{{ groupName(workflow.group_id) }}<template v-if="workflow.visibility === 'public'">, public</template></FactTile>
            <FactTile :icon="ClipboardCheck" label="Check">
              <template v-if="!check && checkError">
                <span class="text-[13px] text-destructive" data-check-error>The check could not run: {{ checkError }}</span>
                <Button variant="outline" size="sm" class="ml-2" @click="load">Try again</Button>
              </template>
              <span v-else-if="!check" class="text-muted-foreground">Not checked</span>
              <span v-else-if="check.ok">No problems</span>
              <Badge v-else variant="destructive" size="sm">{{ errors.length }} {{ errors.length === 1 ? 'problem' : 'problems' }}</Badge>
            </FactTile>
            <FactTile :icon="CalendarDays" label="Updated" class="max-sm:col-span-2"><span class="tabular-nums">{{ workflow.updated_at ? formatDateTime(workflow.updated_at) : '-' }}</span></FactTile>
          </dl>
          <details v-if="check?.ok && (errors.length || warnings.length)" class="text-xs text-muted-foreground" data-check-notes>
            <summary class="cursor-pointer font-medium">Notes from the check ({{ errors.length + warnings.length }})</summary>
            <ul class="mt-2 space-y-1">
              <li v-for="(entry, index) in [...errors, ...warnings]" :key="index">{{ entry.node ? `${entry.node}: ${entry.message}` : entry.message }}</li>
            </ul>
          </details>
          <Notice v-else-if="errors.length || warnings.length" :tone="errors.length ? 'error' : 'warning'" :lines="[...errors, ...warnings].map((entry) => (entry.node ? `${entry.node}: ${entry.message}` : entry.message))" />
        </section>

        <section>
          <SectionHeading title="Graph" :icon="Waypoints" />
          <Notice v-if="graphError" tone="warning">The graph could not be read: {{ graphError }}</Notice>
          <p v-if="graph && !graph.complete" class="mb-2 text-xs text-muted-foreground">Some branches or scatters are known only at run time.</p>
          <WorkflowDagCanvas v-if="graph" mode="run" :nodes="canvas.nodes" :edges="canvas.edges" :direction="canvas.direction" :editable="false" @room="(width: number) => (room = width)" @configure="openCard" />
        </section>

        <section v-if="version" data-inputs>
          <SectionHeading title="Inputs" :icon="FileInput" />
          <Notice v-if="schemaError" tone="warning">The inputs could not be read: {{ schemaError }}</Notice>
          <SectionSkeleton v-else-if="!schema" />
          <div v-else class="surface px-5 py-3"><InputSummary :schema="schema" /></div>
        </section>

        <section v-if="version" data-version-files>
          <SectionHeading title="Code" :icon="FileCode" />
          <Notice v-if="filesError" tone="warning">The files could not be read: {{ filesError }}</Notice>
          <SectionSkeleton v-else-if="!files" />
          <div v-else class="surface overflow-hidden">
            <ul class="divide-y divide-border-subtle text-[13px]">
              <li v-for="file in filePager.shown.value" :key="file.path">
                <button v-if="file.encoding === 'utf8'" type="button" class="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted" :aria-expanded="file.path === shownPath" @click="shownPath = file.path === shownPath ? '' : file.path; jump = null">
                  <FileCode class="size-4 shrink-0 text-tone-neutral" aria-hidden="true" />
                  <span class="min-w-0 flex-1 truncate font-mono text-foreground">{{ file.path }}</span>
                  <span v-if="file.path === files.entrypoint && fileList.length > 1" class="shrink-0 text-muted-foreground max-sm:hidden">Entry file</span>
                  <span class="shrink-0 tabular-nums text-muted-foreground">{{ linesOf(file.content) }}</span>
                  <span class="shrink-0 tabular-nums text-muted-foreground max-sm:hidden">{{ formatBytes(file.size_bytes) }}</span>
                  <ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform" :class="file.path === shownPath ? 'rotate-180' : ''" aria-hidden="true" />
                </button>
                <div v-else class="flex items-center gap-3 px-4 py-3">
                  <FileCode class="size-4 shrink-0 text-tone-neutral" aria-hidden="true" />
                  <span class="min-w-0 flex-1 truncate font-mono text-foreground">{{ file.path }}</span>
                  <span class="shrink-0 text-muted-foreground">Not text, not shown</span>
                  <span class="shrink-0 tabular-nums text-muted-foreground max-sm:hidden">{{ formatBytes(file.size_bytes) }}</span>
                </div>
                <WorkflowCode v-if="file.path === shownPath && file.encoding === 'utf8'" :key="jump?.at" :line="jump?.line" :path="file.path" :content="file.content" class="border-t border-border-subtle" />
              </li>
            </ul>
            <ListPager v-if="filePager.paged.value" v-model:page="filePager.page.value" v-model:page-size="filePager.pageSize.value" :total="filePager.total.value" class="border-t border-border-subtle" />
          </div>
        </section>
      </template>
    </div>
    <GraphNodeDialog v-model:open="cardOpen" :card="card" :has-code="Boolean(codePlace)" @code="openCode" />
    <ConfirmDialog
      :open="deleting"
      title="Delete workflow"
      :description="['This deletes the workflow and all its versions.', dependencyNote].filter(Boolean).join(' ')"
      confirm-label="Delete"
      :busy="removing || checking"
      :error="removeError"
      @update:open="(open: boolean) => (deleting = open)"
      @confirm="confirmDelete"
    />
  </div>
</template>
