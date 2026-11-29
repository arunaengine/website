<script setup lang="ts">
// The Workflows tab of Compute: the workflows of the active group, or every workflow the
// caller can read with the public ones of other groups, filtered by language and text. Write
// actions show only where the caller may write. A workflow that starts by itself shows what
// starts it and its state; in the group's list the state chips filter and follow `?state=`.
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import ListShell from '@/components/ui/ListShell.vue'
import Notice from '@/components/ui/Notice.vue'
import Pagination from '@/components/ui/Pagination.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Select from '@/components/ui/Select.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import Badge from '@/components/ui/Badge.vue'
import KindTile from '@/components/compute/KindTile.vue'
import WorkflowActions from '@/components/compute/starts/WorkflowActions.vue'
import { useStartAccess } from '@/components/compute/starts/access'
import { useGroupCatalog } from '@/components/compute/starts/catalog'
import { useHostedWorkflows, type HostedChange } from '@/components/compute/starts/hosted'
import { useStartNames } from '@/components/compute/starts/names'
import { featureAnswer, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { activeGroupId } from '@/composables/useGroupSelection'
import { PAGE_SIZES } from '@/composables/useListPages'
import { useWorkflowCatalog, useWorkflowGroups, type WorkflowScope } from '@/composables/useWorkflowCatalog'
import type { Automation } from '@/lib/api/automations'
import { languageLabel, WORKFLOW_LANGUAGES, type WorkflowSummary } from '@/lib/api/workflows'
import { LIST_STATES, listRows, listState, waitingLine, type ListRow, type ListState } from '@/lib/automations/listing'
import { featureText } from '@/lib/automations/refusals'
import { pauseText, workflowState } from '@/lib/automations/states'
import { triggerSummary } from '@/lib/automations/words'
import { formatCount } from '@/lib/formatCount'
import { pageRange } from '@/lib/objectListing'
import { STATE_WORDS } from '@/lib/terms'
import { formatDateTime } from '@/lib/utils'
import { CircleCheck, GitBranch, Plus, Upload } from '@lucide/vue'

// `heading` false leaves the heading to a page that draws its own; `listed` hands the group's rows up
// to it, null until every host node answered or while the list cannot be read.
const props = withDefaults(defineProps<{ refreshRevision?: number; heading?: boolean }>(), { refreshRevision: undefined, heading: true })
const emit = defineEmits<{ (e: 'listed', value: { rows: ListRow[]; missing: string[] } | null): void }>()

const route = useRoute()
const router = useRouter()
const groups = useWorkflowGroups()
const groupId = computed(() => activeGroupId.value ?? '')
const scope = ref<WorkflowScope>('group')
const language = ref('')
const text = ref('')
const catalog = useWorkflowCatalog({ groupId, scope, language, text })
const grouped = computed(() => scope.value === 'group')
const whole = useGroupCatalog(groupId, () => grouped.value)
const hosted = useHostedWorkflows(groupId)
const { access, features } = useStartAccess()
const { names } = useStartNames()
watch(() => props.refreshRevision, () => {
  void catalog.reload()
  void whole.reload()
  void hosted.reload()
})

const canCreate = computed(() => groups.canWrite(groupId.value))
const canWrite = (workflow: WorkflowSummary) => workflow.can_write ?? groups.canWrite(workflow.group_id)
const groupName = (id: string) => groups.groups.value.find((group) => group.group_id === id)?.display_name ?? id

const SCOPES = [
  { value: 'group', label: 'This group' },
  { value: 'readable', label: 'With public' },
]
const LANGUAGES = [{ value: '', label: 'All languages' }, ...WORKFLOW_LANGUAGES.map((entry) => ({ value: entry.value, label: entry.label }))]
const SIZES = PAGE_SIZES.filter((size) => size <= 100).map((size) => ({ value: String(size), label: String(size) }))

const rangeText = computed(() => {
  const listed = catalog.items.value.length
  const first = (catalog.page.value - 1) * catalog.pageSize.value + 1
  const total = catalog.total.value
  if (total !== null && listed) return `${formatCount(first)}-${formatCount(first + listed - 1)} of ${formatCount(total)}`
  return pageRange(catalog.page.value, catalog.pageSize.value, listed, !catalog.hasNext.value)
})
const paged = computed(() => catalog.page.value > 1 || catalog.hasNext.value)

// The group's list holds every workflow at once, so its chips count and filter without asking again.
const complete = computed(() => hosted.loaded.value && !hosted.failed.value.length)
const allRows = computed(() => listRows(whole.items.value, hosted.loaded.value ? hosted.items.value : [], complete.value))
const chip = ref<ListState | ''>(listState(route.query.state))
watch(() => route.query.state, (value) => (chip.value = listState(value)))
function setChip(value: string) {
  chip.value = listState(value)
  const query = { ...route.query }
  if (chip.value) query.state = chip.value
  else delete query.state
  void router.replace({ query })
}
const matching = computed(() => {
  const words = text.value.trim().toLowerCase()
  return allRows.value.filter((row) => (!language.value || row.workflow?.language === language.value)
    && (!words || searchText(row).includes(words)))
})
const chipOptions = computed(() => [
  { value: '', label: 'All', count: matching.value.length },
  // While a host node does not answer, a count would be too low, so the state chips show none.
  ...LIST_STATES.map((entry) => ({ value: entry.value, label: entry.label, count: complete.value ? matching.value.filter((row) => row.state === entry.value).length : undefined })),
])
const filtered = computed(() => matching.value.filter((row) => !chip.value || row.state === chip.value))
function clearFilters() {
  text.value = ''
  language.value = ''
  setChip('')
}
const page = ref(1)
const pageSize = ref(10)
watch([chip, text, language, groupId], () => (page.value = 1))
const shownRows = computed<ListRow[]>(() => {
  if (!grouped.value) return catalog.items.value.map(rowOf)
  return filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value)
})
const groupState = computed<'loading' | 'error' | 'empty' | 'ready'>(() => {
  if (whole.error.value) return 'error'
  if (!whole.loaded.value || !hosted.loaded.value) return 'loading'
  return allRows.value.length ? 'ready' : 'empty'
})
watch(() => (groupState.value === 'loading' || groupState.value === 'error' ? null : { rows: allRows.value, missing: hosted.failed.value.map((node) => node.name) }), (value) => emit('listed', value), { immediate: true })

const now = new Date()
function searchText(row: ListRow): string {
  return [row.name, row.workflow?.description ?? '', row.automation?.description ?? '', ...startsWhen(row), rowNote(row) ?? ''].join(' ').toLowerCase()
}
// With public, a workflow of the group takes the state of the workflow that holds it.
function rowOf(workflow: WorkflowSummary & { automation_id?: string | null }): ListRow {
  const holder = hosted.items.value.find((automation) => automation.automation_id === workflow.automation_id || automation.workflow_id === workflow.workflow_id) ?? null
  const unknown = Boolean(workflow.automation_id) && !holder && !complete.value
  return { key: workflow.workflow_id, name: workflow.name, automation: holder, workflow, state: holder ? listRows([], [holder], true)[0]!.state : unknown ? null : 'on' }
}
function startsWhen(row: ListRow): string[] {
  const triggers = row.automation ? row.automation.spec.triggers : row.state ? [{ kind: 'manual' as const }] : []
  return triggers.map((trigger) => triggerSummary(trigger, now, { applet: names.applet }))
}
function rowNote(row: ListRow): string | null {
  if (!row.automation) return row.workflow?.description || null
  return waitingLine(row.automation) ?? pauseText(row.automation) ?? (row.automation.description || null)
}
function statePill(row: ListRow) {
  if (row.automation) return workflowState(row.automation)
  return row.state ? { label: 'On', tone: 'done' as const } : { label: STATE_WORDS.unknown, tone: 'count' as const }
}

// Automatic starts off for the group: the list still shows every state and says so once.
watch(groupId, (id) => void (id && loadFeatures(id)), { immediate: true })
const startsOff = computed(() => {
  const found = featureAnswer(groupId.value, null)?.features?.automations
  return found?.state === 'off' ? featureText('automations', found.reason) : null
})

// ?import=1 opens the import page, as the New menu asks.
watch(() => route.query.import, (asked) => {
  if (asked !== '1') return
  const query = { ...route.query }
  delete query.import
  void router.replace(canCreate.value ? { name: 'workflow-import' } : { query })
}, { immediate: true })

const deleting = ref<WorkflowSummary | null>(null)
async function confirmDelete() {
  const target = deleting.value
  if (!target) return
  await (grouped.value ? whole.remove(target) : catalog.remove(target))
  const failed = grouped.value ? whole.removeError.value : catalog.removeError.value
  if (!failed) deleting.value = null
  if (!failed && !grouped.value) void whole.reload()
}

// Pause and resume act at once; Delete asks first. The answer stands above the list.
const said = ref<{ ok: boolean; text: string } | null>(null)
const removingFlow = ref<Automation | null>(null)
const removeFlowError = ref<string | null>(null)
async function changeFlow(target: Automation, what: HostedChange) {
  said.value = null
  const result = await hosted.change(target, what)
  if (what === 'delete' && !result.ok) {
    removeFlowError.value = result.text
    return
  }
  removingFlow.value = null
  said.value = result
  if (what === 'delete' && result.ok) void whole.reload()
}
</script>

<template>
  <section>
    <SectionHeading v-if="heading" title="Workflows" :icon="GitBranch" info="Workflows run tools in order. Build one visually or import Nextflow, Snakemake, CWL, WDL, Galaxy or Argo.">
      <template v-if="canCreate" #actions>
        <Button variant="outline" size="sm" @click="router.push({ name: 'workflow-import' })"><Upload class="h-3.5 w-3.5" /> Import</Button>
        <Button variant="outline" size="sm" @click="router.push({ name: 'workflow-new' })"><Plus class="h-3.5 w-3.5" /> New workflow</Button>
      </template>
    </SectionHeading>

    <div class="mb-3 flex flex-wrap items-center gap-2">
      <FilterChips v-model="scope" :options="SCOPES" aria-label="Which workflows" />
      <Select v-model="language" :options="LANGUAGES" aria-label="Language" class="h-8 w-44 text-xs" />
      <Input v-model="text" type="search" placeholder="Search workflows" aria-label="Search workflows" class="h-8 w-full max-w-xs text-xs" />
    </div>

    <Notice v-if="startsOff" tone="info" class="mb-3">{{ startsOff }} Workflows keep their state, and nothing starts by itself.</Notice>
    <Notice v-if="hosted.failed.value.length" tone="error" class="mb-3 flex items-center gap-2">
      <span class="flex-1">Workflows on {{ hosted.failed.value.map((node) => node.name).join(', ') }} could not be read. Their states are not known.</span>
      <Button variant="outline" size="sm" :disabled="hosted.loading.value" @click="hosted.reload">Retry</Button>
    </Notice>
    <Notice v-if="said" :tone="said.ok ? 'success' : 'error'" class="mb-3" role="status" data-workflow-said>{{ said.text }}</Notice>

    <Notice v-if="scope === 'group' && !groupId" tone="info" title="No group chosen">Choose a group to see its workflows.</Notice>
    <ListShell
      v-else
      :state="grouped ? groupState : catalog.state.value"
      :error="(grouped ? whole.error.value : catalog.error.value) || 'The workflows could not be listed.'"
      :empty-title="text || language ? 'No workflows match' : 'No workflows yet'"
      :empty-description="canCreate ? 'Build one visually, or import one from Git or files.' : undefined"
      @retry="grouped ? whole.reload() : catalog.reload()"
    >
      <template v-if="grouped" #filters>
        <FilterChips :model-value="chip" :options="chipOptions" aria-label="Filter workflows by state" data-state-chips @update:model-value="setChip" />
      </template>
      <template v-if="canCreate && !text && !language" #empty-actions>
        <Button variant="outline" size="sm" @click="router.push({ name: 'workflow-new' })"><Plus class="h-3.5 w-3.5" /> New workflow</Button>
      </template>
      <Notice v-if="!grouped && catalog.error.value" tone="warning" class="m-3">{{ catalog.error.value }}</Notice>
      <EmptyState v-if="grouped && !filtered.length" compact class="rounded-none border-0 shadow-none" title="No workflow matches these filters.">
        <Button variant="outline" size="sm" @click="clearFilters">Clear filters</Button>
      </EmptyState>
      <div v-else class="overflow-x-auto">
        <table class="data-table data-table-tall">
          <thead>
            <tr>
              <th class="hidden w-12 pl-5 pr-0 sm:table-cell"><span class="sr-only">Type</span></th>
              <th class="pl-5">Workflow</th>
              <th class="hidden md:table-cell">Starts when</th>
              <th>State</th>
              <th class="hidden xl:table-cell">Language</th>
              <th v-if="!grouped" class="hidden md:table-cell">Group</th>
              <th class="hidden 2xl:table-cell">Version</th>
              <th class="hidden text-right 2xl:table-cell">Updated</th>
              <th class="text-right"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in shownRows" :key="row.key" :data-workflow-row="row.name">
              <td class="hidden w-12 pl-5 pr-0 sm:table-cell"><KindTile :icon="GitBranch" tone="aqua" label="Workflow" /></td>
              <td class="w-full max-w-0 pl-5">
                <RouterLink v-if="row.workflow" :to="{ name: 'workflow-detail', params: { workflowId: row.workflow.workflow_id } }" class="line-clamp-2 break-words font-medium text-foreground hover:underline" :title="row.name">{{ row.name }}</RouterLink>
                <span v-else class="line-clamp-2 break-words font-medium text-foreground" :title="row.name">{{ row.name }}</span>
                <p v-if="rowNote(row)" class="mt-1 truncate text-xs text-muted-foreground" :title="rowNote(row) ?? undefined">{{ rowNote(row) }}</p>
              </td>
              <td class="hidden min-w-48 text-[13px] md:table-cell">
                <p v-for="(line, index) in startsWhen(row)" :key="index">{{ line }}</p>
                <span v-if="!startsWhen(row).length" class="text-muted-foreground">Not known</span>
              </td>
              <td class="whitespace-nowrap">
                <StatusPill v-if="statePill(row).tone === 'done'" :state="statePill(row).label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
                <StatusPill v-else :state="statePill(row).label" :tone="statePill(row).tone" />
              </td>
              <td class="hidden whitespace-nowrap text-[13px] xl:table-cell">
                <Badge v-if="row.workflow" variant="outline" size="sm">{{ languageLabel(row.workflow.language) }}</Badge>
                <span v-else class="text-muted-foreground">-</span>
              </td>
              <td v-if="!grouped" class="hidden whitespace-nowrap text-[13px] md:table-cell">
                {{ groupName(row.workflow?.group_id ?? row.automation?.group_id ?? '') }}
                <Badge v-if="row.workflow?.visibility === 'public'" variant="sky" size="sm" class="ml-1">Public</Badge>
              </td>
              <td class="hidden whitespace-nowrap font-mono text-xs 2xl:table-cell">{{ row.workflow?.latest_version ?? '-' }}</td>
              <td class="hidden whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground 2xl:table-cell">
                {{ (row.automation?.updated_at ?? row.workflow?.updated_at) ? formatDateTime((row.automation?.updated_at ?? row.workflow?.updated_at)!) : '-' }}
              </td>
              <td class="whitespace-nowrap pr-4 text-right">
                <WorkflowActions
                  v-if="row.automation"
                  :automation="row.automation"
                  :workflow="row.workflow"
                  :access="access(row.automation.group_id)"
                  :features="features(row.automation.group_id, row.automation.host_node)"
                  :busy="hosted.acting.value === row.automation.automation_id"
                  @pause="changeFlow(row.automation, 'pause')"
                  @resume="changeFlow(row.automation, 'resume')"
                  @delete="removeFlowError = null; removingFlow = row.automation"
                  @reviewed="(line) => { said = line ?? said; void hosted.reload() }"
                />
                <div v-else-if="row.workflow" class="inline-flex items-center gap-1.5">
                  <Button v-if="row.state" variant="outline" size="sm" as-child>
                    <RouterLink :to="{ name: 'workflow-launch', params: { workflowId: row.workflow.workflow_id } }">Run</RouterLink>
                  </Button>
                  <Button v-if="canWrite(row.workflow) && row.workflow.language === 'uwe'" variant="outline" size="sm" as-child>
                    <RouterLink :to="{ name: 'workflow-edit', params: { workflowId: row.workflow.workflow_id } }">Edit</RouterLink>
                  </Button>
                  <Button v-else variant="outline" size="sm" as-child>
                    <RouterLink :to="{ name: 'workflow-detail', params: { workflowId: row.workflow.workflow_id } }">View</RouterLink>
                  </Button>
                  <Button v-if="canWrite(row.workflow) && row.state" variant="ghost" size="sm" @click="deleting = row.workflow">Delete</Button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <template #footer>
        <div v-if="grouped" class="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-muted-foreground">
          <ListPager v-if="filtered.length > 10" class="w-full px-0 py-0" :page="page" :page-size="pageSize" :total="filtered.length" @update:page="(next: number) => (page = next)" @update:page-size="(size: number) => (pageSize = size)" />
          <span v-else>{{ formatCount(filtered.length) }} of {{ formatCount(allRows.length) }} {{ allRows.length === 1 ? 'workflow' : 'workflows' }}</span>
        </div>
        <div v-else class="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
          <span class="tabular-nums">{{ rangeText }}</span>
          <div v-if="paged" class="flex flex-wrap items-center gap-3">
            <label class="flex items-center gap-2 max-sm:hidden">
              Rows per page
              <Select
                :model-value="String(catalog.pageSize.value)"
                :options="SIZES"
                aria-label="Rows per page"
                class="h-8 w-20 text-xs text-foreground"
                @update:model-value="(value: string) => catalog.setPageSize(Number(value))"
              />
            </label>
            <Pagination
              :page="catalog.page.value"
              :has-next="catalog.hasNext.value"
              :disabled="catalog.loading.value"
              @update:page="(next: number) => (next > catalog.page.value ? catalog.next() : catalog.previous())"
            />
          </div>
        </div>
      </template>
    </ListShell>

    <ConfirmDialog
      :open="Boolean(deleting)"
      :title="`Delete ${deleting?.name ?? 'workflow'}?`"
      description="This deletes the workflow and its versions. It cannot be undone."
      confirm-label="Delete"
      :busy="Boolean(grouped ? whole.removing.value : catalog.removing.value)"
      :error="grouped ? whole.removeError.value : catalog.removeError.value"
      @update:open="(open: boolean) => { if (!open) deleting = null }"
      @confirm="confirmDelete"
    />
    <ConfirmDialog
      :open="Boolean(removingFlow)"
      :title="`Delete ${removingFlow?.name ?? 'workflow'}?`"
      :description="removingFlow?.workflow_id ? 'Its triggers, conditions and steps are deleted, and it starts nothing more. The workflow of tools it holds stays. Ended runs stay listed. It cannot be undone.' : 'Its triggers, conditions and steps are deleted, and it starts nothing more. Ended runs stay listed. It cannot be undone.'"
      confirm-label="Delete"
      :busy="Boolean(hosted.acting.value)"
      :error="removeFlowError"
      @update:open="(open: boolean) => { if (!open) removingFlow = null }"
      @confirm="removingFlow && changeFlow(removingFlow, 'delete')"
    />
  </section>
</template>
