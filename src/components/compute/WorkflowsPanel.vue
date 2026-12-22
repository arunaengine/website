<script setup lang="ts">
// The Workflows tab of Compute: the workflows of the active group, and with "With public" the
// public ones of other groups below them, filtered by language, text and the state chips, which
// follow `?state=`. Write actions show only where the caller may write. A workflow that starts by
// itself shows what starts it and its state.
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import FilterFold from '@/components/ui/FilterFold.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import ListShell from '@/components/ui/ListShell.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Select from '@/components/ui/Select.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import KindTile from '@/components/compute/KindTile.vue'
import WorkflowActions from '@/components/compute/starts/WorkflowActions.vue'
import { useStartAccess } from '@/components/compute/starts/access'
import { useGroupCatalog } from '@/components/compute/starts/catalog'
import { useHostedWorkflows, type HostedChange } from '@/components/compute/starts/hosted'
import { useStartNames } from '@/components/compute/starts/names'
import { useHostNodes } from '@/components/compute/starts/nodes'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { isDesktop } from '@/lib/desktop'
import { useAruna } from '@/composables/useAruna'
import { useWorkflowDeleteCheck } from '@/composables/useWorkflowDeleteCheck'
import { featureAnswer, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { activeGroupId } from '@/composables/useGroupSelection'
import { onPortalEvent, PORTAL_EVENT_DELAY_MS } from '@/composables/usePortalEvents'
import { useWorkflowGroups, type WorkflowScope } from '@/composables/useWorkflowCatalog'
import type { Automation } from '@/lib/api/automations'
import { languageLabel, WORKFLOW_LANGUAGES, type WorkflowSummary } from '@/lib/api/workflows'
import { LIST_STATES, listRows, listState, publicRows, waitingLine, type ListRow, type ListState } from '@/lib/automations/listing'
import { featureText } from '@/lib/automations/refusals'
import { pauseText, workflowState } from '@/lib/automations/states'
import { triggerSummary } from '@/lib/automations/words'
import { formatCount } from '@/lib/formatCount'
import { STATE_WORDS } from '@/lib/terms'
import { formatDateTime } from '@/lib/utils'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import { CircleCheck, Ellipsis, Eye, GitBranch, List, Pencil, Plus, Trash2, Upload } from '@lucide/vue'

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
const grouped = computed(() => scope.value === 'group')
const whole = useGroupCatalog(groupId, () => true)
const readable = useGroupCatalog(groupId, () => !grouped.value, true)
const hosted = useHostedWorkflows(groupId)
const { access, features } = useStartAccess()
const { names } = useStartNames()
function reloadLists() {
  void whole.reload()
  void readable.reload()
  void hosted.reload()
}
watch(() => props.refreshRevision, reloadLists)
// A workflow or automation changed elsewhere, by the assistant or in another tab, shows at once.
onPortalEvent(['workflows', 'automations', 'workbench'], reloadLists, { delay: PORTAL_EVENT_DELAY_MS })

const canCreate = computed(() => groups.canWrite(groupId.value))
// A run starts in the group of the top bar; a person who may only read there gets no Run.
const mayRun = computed(() => access(groupId.value).write !== false)
const canWrite = (workflow: WorkflowSummary) => workflow.can_write ?? groups.canWrite(workflow.group_id)
// The name of a group the caller belongs to; another group's name is not known here.
const groupName = (id: string) => groups.groups.value.find((group) => group.group_id === id)?.display_name || 'Another group'

const SCOPES = [
  { value: 'group', label: 'This group' },
  { value: 'readable', label: 'With public' },
]
const LANGUAGES = [{ value: '', label: 'All languages' }, ...WORKFLOW_LANGUAGES.map((entry) => ({ value: entry.value, label: entry.label }))]

// Both lists hold every workflow at once, so the chips count and filter without asking again.
const complete = computed(() => hosted.loaded.value && !hosted.failed.value.length)
const groupRows = computed(() => listRows(whole.items.value, hosted.loaded.value ? hosted.items.value : [], complete.value))
const allRows = computed(() => (grouped.value ? groupRows.value : [...groupRows.value, ...publicRows(readable.items.value, groupId.value)]))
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
  { value: '', label: 'All', count: complete.value ? matching.value.length : undefined },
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
watch([chip, text, language, groupId, scope], () => (page.value = 1))
const shownRows = computed<ListRow[]>(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const groupState = computed<'loading' | 'error' | 'empty' | 'ready'>(() => {
  if (!groupId.value) return 'empty'
  if (whole.error.value) return 'error'
  if (!whole.loaded.value || !hosted.loaded.value) return 'loading'
  return groupRows.value.length ? 'ready' : 'empty'
})
const shellState = computed<'loading' | 'error' | 'empty' | 'ready'>(() => {
  if (grouped.value || groupState.value === 'error' || groupState.value === 'loading') return groupState.value
  if (readable.error.value) return 'error'
  if (!readable.loaded.value) return 'loading'
  return allRows.value.length ? 'ready' : 'empty'
})
watch(() => (groupState.value === 'loading' || groupState.value === 'error' ? null : { rows: groupRows.value, missing: hosted.failed.value.map((node) => node.name) }), (value) => emit('listed', value), { immediate: true })

const now = new Date()
function searchText(row: ListRow): string {
  return [row.name, row.workflow?.description ?? '', row.automation?.description ?? '', ...startsWhen(row), rowNote(row) ?? ''].join(' ').toLowerCase()
}
// A workflow with triggers opens in the Studio on the node that hosts it, for reading or changing.
const studioOf = (automation: Automation) => ({ name: 'automation-edit', params: { automationId: automation.automation_id }, query: { node: automation.host_node } })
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
const { sessionEpoch } = useAruna()
const hostNodes = useHostNodes()
const { targets } = useRealmNodes()
const dependents = useWorkflowDeleteCheck({
  target: computed(() => (deleting.value ? { workflowId: deleting.value.workflow_id, groupId: deleting.value.group_id } : null)),
  epoch: sessionEpoch,
  hostNodes,
  groupIds: computed(() => groups.groups.value.map((group) => group.group_id)),
  leftOut: computed(() => isDesktop() || targets.value.filter((node) => node.kind !== 'user').length > hostNodes.value.length),
})
async function confirmDelete() {
  const target = deleting.value
  if (!target || dependents.checking.value) return
  await whole.remove(target)
  if (!whole.removeError.value) deleting.value = null
  if (!whole.removeError.value && !grouped.value) void readable.reload()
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
      <Input v-model="text" type="search" placeholder="Search workflows" aria-label="Search workflows" class="h-8 min-w-0 flex-1 text-xs sm:order-last sm:max-w-xs" />
      <FilterFold :active="Number(scope !== 'group') + Number(Boolean(language))">
        <FilterChips v-model="scope" :options="SCOPES" aria-label="Which workflows" />
        <Select v-model="language" :options="LANGUAGES" aria-label="Language" class="h-8 w-44 text-xs" />
      </FilterFold>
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
      :state="shellState"
      :error="whole.error.value || readable.error.value || 'The workflows could not be listed.'"
      :empty-title="text || language ? 'No workflows match' : 'No workflows yet'"
      :empty-description="canCreate ? 'Build one visually, or import one from Git or files.' : undefined"
      @retry="whole.error.value ? whole.reload() : readable.reload()"
    >
      <template #filters>
        <FilterChips :model-value="chip" :options="chipOptions" aria-label="Filter workflows by state" data-state-chips @update:model-value="setChip" />
      </template>
      <template v-if="canCreate && !text && !language" #empty-actions>
        <Button variant="outline" size="sm" @click="router.push({ name: 'workflow-new' })"><Plus class="h-3.5 w-3.5" /> New workflow</Button>
      </template>
      <EmptyState v-if="!filtered.length" compact class="rounded-none border-0 shadow-none" title="No workflow matches these filters.">
        <Button variant="outline" size="sm" @click="clearFilters">Clear filters</Button>
      </EmptyState>
      <div v-else class="overflow-x-auto">
        <table class="data-table data-table-tall">
          <thead>
            <tr>
              <th class="hidden w-12 pl-5 pr-0 sm:table-cell">Kind</th>
              <th class="pl-5">Workflow</th>
              <th class="hidden md:table-cell">Starts when</th>
              <th class="hidden sm:table-cell">State</th>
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
                <RouterLink v-if="row.automation" :to="studioOf(row.automation)" class="line-clamp-2 break-words font-medium text-foreground hover:underline" :title="row.name">{{ row.name }}</RouterLink>
                <RouterLink v-else-if="row.workflow" :to="{ name: 'workflow-detail', params: { workflowId: row.workflow.workflow_id } }" class="line-clamp-2 break-words font-medium text-foreground hover:underline" :title="row.name">{{ row.name }}</RouterLink>
                <span v-else class="line-clamp-2 break-words font-medium text-foreground" :title="row.name">{{ row.name }}</span>
                <p v-if="rowNote(row)" class="mt-1 truncate text-xs text-muted-foreground" :title="rowNote(row) ?? undefined">{{ rowNote(row) }}</p>
                <!-- On a phone the state goes under the name, so the actions keep their room. -->
                <p class="mt-1 sm:hidden">
                  <StatusPill v-if="statePill(row).tone === 'done'" :state="statePill(row).label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
                  <StatusPill v-else :state="statePill(row).label" :tone="statePill(row).tone" />
                </p>
              </td>
              <td class="hidden min-w-48 text-[13px] md:table-cell">
                <p v-for="(line, index) in startsWhen(row)" :key="index">{{ line }}</p>
                <span v-if="!startsWhen(row).length" class="text-muted-foreground">Not known</span>
              </td>
              <td class="hidden whitespace-nowrap sm:table-cell">
                <StatusPill v-if="statePill(row).tone === 'done'" :state="statePill(row).label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
                <StatusPill v-else :state="statePill(row).label" :tone="statePill(row).tone" />
              </td>
              <td class="hidden whitespace-nowrap text-[13px] xl:table-cell">
                <span v-if="row.workflow" class="text-xs font-normal text-muted-foreground">{{ languageLabel(row.workflow.language) }}</span>
                <span v-else class="text-muted-foreground">-</span>
              </td>
              <td v-if="!grouped" class="hidden whitespace-nowrap text-[13px] md:table-cell">
                {{ groupName(row.workflow?.group_id ?? row.automation?.group_id ?? '') }}
                <span v-if="row.workflow?.visibility === 'public'" class="ml-1 text-xs font-normal text-muted-foreground">Public</span>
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
                  <Button v-if="row.state && mayRun" variant="outline" size="sm" as-child>
                    <RouterLink :to="{ name: 'workflow-launch', params: { workflowId: row.workflow.workflow_id } }">Run</RouterLink>
                  </Button>
                  <Button v-if="canWrite(row.workflow) && row.workflow.language === 'uwe'" variant="outline" size="sm" class="hidden sm:inline-flex" as-child>
                    <RouterLink :to="{ name: 'workflow-edit', params: { workflowId: row.workflow.workflow_id } }">Edit</RouterLink>
                  </Button>
                  <Button v-else variant="outline" size="sm" class="hidden sm:inline-flex" as-child>
                    <RouterLink :to="{ name: 'workflow-detail', params: { workflowId: row.workflow.workflow_id } }">View</RouterLink>
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger as-child>
                      <Button variant="outline" size="icon" class="h-8 w-8" :title="`Actions for ${row.name}`" :aria-label="`Actions for ${row.name}`">
                        <Ellipsis class="size-3.5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem class="sm:hidden" as-child>
                        <RouterLink v-if="canWrite(row.workflow) && row.workflow.language === 'uwe'" :to="{ name: 'workflow-edit', params: { workflowId: row.workflow.workflow_id } }"><Pencil class="h-3.5 w-3.5" /> Edit</RouterLink>
                        <RouterLink v-else :to="{ name: 'workflow-detail', params: { workflowId: row.workflow.workflow_id } }"><Eye class="h-3.5 w-3.5" /> View</RouterLink>
                      </DropdownMenuItem>
                      <DropdownMenuItem as-child>
                        <RouterLink :to="{ name: 'compute', query: { tab: 'monitor', workflow: row.workflow.workflow_id }, hash: '#monitor-runs' }"><List class="h-3.5 w-3.5" /> Runs</RouterLink>
                      </DropdownMenuItem>
                      <DropdownMenuItem v-if="canWrite(row.workflow) && row.state" class="text-destructive focus:text-destructive" @click="deleting = row.workflow">
                        <Trash2 class="h-3.5 w-3.5" /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <template #footer>
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-muted-foreground">
          <ListPager v-if="filtered.length > 10" class="w-full px-0 py-0" :page="page" :page-size="pageSize" :total="filtered.length" :partial="!complete" @update:page="(next: number) => (page = next)" @update:page-size="(size: number) => (pageSize = size)" />
          <span v-else-if="!complete" data-workflows-count>{{ formatCount(filtered.length) }} of an unknown number of workflows</span>
          <span v-else>{{ formatCount(filtered.length) }} of {{ formatCount(allRows.length) }} {{ allRows.length === 1 ? 'workflow' : 'workflows' }}</span>
        </div>
      </template>
    </ListShell>

    <ConfirmDialog
      :open="Boolean(deleting)"
      :title="`Delete ${deleting?.name ?? 'workflow'}?`"
      :description="['This deletes the workflow and its versions. It cannot be undone.', dependents.note.value].filter(Boolean).join(' ')"
      confirm-label="Delete"
      :busy="Boolean(whole.removing.value) || dependents.checking.value"
      :error="whole.removeError.value"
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
