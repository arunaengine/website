<script setup lang="ts">
// The Monitor of the group in the top bar: a cell per kind with the counts of its section, then the
// runs, notebooks, applets, workflows and system jobs. Each section is the Compute page's own panel;
// a feature that is off for the group leaves its cell and section out.
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import type { Share } from '@/components/ui/ShareBar.vue'
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRoute, type RouteLocationRaw } from 'vue-router'
import OverviewCell from '@/components/dashboard/OverviewCell.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import AppletsPanel from '@/components/applets/AppletsPanel.vue'
import TasksPanel from '@/components/compute/TasksPanel.vue'
import WorkflowsPanel from '@/components/compute/WorkflowsPanel.vue'
import JobsPanel from '@/components/jobs/JobsPanel.vue'
import { useAruna } from '@/composables/useAruna'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useNotifications } from '@/composables/useNotifications'
import { onPortalEvent, PORTAL_EVENT_DELAY_MS } from '@/composables/usePortalEvents'
import type { Applet } from '@/lib/api/applets'
import { appletState } from '@/lib/applets/states'
import type { ListRow } from '@/lib/automations/listing'
import type { PortalFeature } from '@/lib/features'
import { waitingFor } from '@/lib/automations/states'
import { formatCount } from '@/lib/formatCount'
import { AppWindow, CircleX, ClipboardCheck, GitBranch, ListTodo, NotebookPen, Settings, TriangleAlert, Workflow } from '@lucide/vue'
import SessionsCard from './SessionsCard.vue'
import { clearProgress, reportProgress, useMonitorShown, type RunTally, type SessionTally } from './monitor'
import { useOffWords } from './switched'

const props = defineProps<{ refreshRevision?: number }>()
// Runs, sessions and system jobs also follow changes made elsewhere and the node's notification
// stream; the applet and workflow lists follow their own signals.
const live = ref(0)
onPortalEvent(['runs', 'notebooks', 'workbench'], () => live.value++, { delay: PORTAL_EVENT_DELAY_MS })
watch(useNotifications().dashboardRevision, () => live.value++)
const runsRevision = computed(() => (props.refreshRevision ?? 0) + live.value)
const route = useRoute()
const shown = useMonitorShown()
const { myGroups } = useAruna()
const groupId = computed(() => activeGroupId.value ?? '')
const groupName = computed(() => myGroups.value.find((group) => group.id === groupId.value)?.name ?? '')
// An address of a section whose feature is off for the group says so, instead of showing nothing.
const SECTION_FEATURES: Record<string, PortalFeature> = { '#monitor-notebooks': 'notebooks', '#monitor-applets': 'applets', '#monitor-workflows': 'workflows' }
const offWords = useOffWords(() => SECTION_FEATURES[route.hash] ?? null)

// What each section hands up; null while it loads or after the group changed.
const runs = ref<RunTally | null>(null)
const sessions = ref<SessionTally | null>(null)
const applets = ref<{ applets: Applet[]; missing: string[] } | null>(null)
const jobs = ref<{ total: number; active: number; more: boolean; missing: string[] } | null>(null)
const flows = ref<{ rows: ListRow[]; missing: string[] } | null>(null)
watch(groupId, () => {
  runs.value = null
  sessions.value = null
  applets.value = null
  flows.value = null
})

const known = (part: { missing: string[] } | null) => Boolean(part && !part.missing.length)
// A count is a number only when every node answered: "Loading" first, "Not known" after a node failed.
const figure = (part: { missing: string[] } | null, count: number) => (known(part) ? formatCount(count) : part ? 'Not known' : 'Loading')

const toSection = (id: string, query: Record<string, string> = {}): RouteLocationRaw => ({ query: { ...route.query, ...query }, hash: `#${id}` })
const approvals = computed<RouteLocationRaw>(() => ({ name: 'group', params: { id: groupId.value }, query: { tab: 'approvals' } }))
// One waiting workflow opens its review on the Approvals page at once; several leave the list to choose from.
const firstWaiting = computed<RouteLocationRaw>(() => {
  const waiting = (flows.value?.rows ?? []).filter((row) => row.state === 'waiting_for_approval' && row.automation)
  return waiting.length === 1 ? { name: 'group', params: { id: groupId.value }, query: { tab: 'approvals', open: `workflow:${waiting[0]!.automation!.automation_id}` } } : approvals.value
})

// One list stands open, the one the address names or else the first; the cards above switch it.
const sections = computed(() => (['runs', 'notebooks', 'applets', 'workflows', 'jobs'] as const).filter((key) => shown[key].value).map((key) => `monitor-${key}`))
const open = computed(() => (sections.value.includes(route.hash.slice(1)) ? route.hash.slice(1) : sections.value[0]))

const inUse = computed(() => (applets.value?.applets ?? []).filter((applet) => applet.lifecycle !== 'taken_down'))
const appletCount = (label: string) => inUse.value.filter((applet) => appletState(applet).label === label).length
const flowCount = (state: string) => (flows.value?.rows ?? []).filter((row) => row.state === state).length
const changesWaiting = computed(() => (flows.value?.rows ?? []).filter((row) => row.automation && waitingFor(row.automation) === 'change').length)

// The tab's count is the overview's runs in progress, given only when known. Notebook sessions count
// under Notebooks only.
const inProgress = computed<number | null | undefined>(() => {
  if (!groupId.value || !shown.runs.value) return null
  if (!runs.value) return undefined
  return runs.value.missing.length ? null : runs.value.active
})
watch([inProgress, groupId], ([value, group]) => (value === undefined ? clearProgress() : reportProgress(group, value)), { immediate: true })
onUnmounted(clearProgress)

// An address that names a section scrolls there once the lists above it have their rows.
const settled = computed(() => [[shown.runs.value, runs.value], [shown.notebooks.value, sessions.value], [shown.applets.value, applets.value], [shown.workflows.value, flows.value]].every(([on, part]) => !on || part))
watch(settled, async (ready) => {
  if (!ready || !route.hash.startsWith('#monitor-')) return
  await nextTick()
  document.getElementById(route.hash.slice(1))?.scrollIntoView()
}, { immediate: true })

// Every row of the overview is full, however many sections the group and the place have.
const cells = computed(() => {
  const count = sections.value.length
  return count === 5 ? 'grid-cols-2 max-xl:[&>:last-child]:col-span-2 xl:grid-cols-5' : count === 4 ? 'grid-cols-2 xl:grid-cols-4' : count === 3 ? 'sm:grid-cols-3' : count === 2 ? 'grid-cols-2' : ''
})

// Whose runs the numbers hold, in the info of the Runs card.
const runsNote = computed(() => [
  shown.workflows.value ? `Workflow runs of ${groupName.value || 'the group'}.` : '',
  shown.tes.value ? 'Tool runs and notebook sessions are only your own.' : '',
  runs.value?.partial ? 'Counts the loaded runs only.' : '',
].filter(Boolean).join(' ') || undefined)
// What a person has to decide or look at, one row each.
const waiting = computed(() => {
  if (!known(flows.value) && !known(runs.value)) return []
  const review = (row: ListRow): RouteLocationRaw => ({ name: 'group', params: { id: groupId.value }, query: { tab: 'approvals', open: `workflow:${row.automation!.automation_id}` } })
  const rows = (flows.value?.rows ?? []).filter((row) => row.automation && waitingFor(row.automation)).map((row) => {
    const change = waitingFor(row.automation!) === 'change'
    return {
      key: row.key,
      title: change ? `A change to ${row.name} waits for approval` : `${row.name} waits for approval`,
      text: change ? 'The approved version keeps working until then.' : 'It starts nothing before a group admin approves it.',
      act: 'Review',
      to: review(row),
    }
  })
  const failed = runs.value?.failed ?? 0
  return failed
    ? [...rows, { key: 'failed-runs', title: `${formatCount(failed)} ${failed === 1 ? 'run' : 'runs'} failed`, text: 'Open a run to see which step failed and to resume it.', act: 'Show the runs', to: toSection('monitor-runs', { 'run-state': 'failed' }) }]
    : rows
})
// The runs by what asks for attention, and the workflows by state, as the bars of their cells.
const runShares = computed<Share[]>(() => [
  { label: 'In progress', value: runs.value?.active ?? 0, tone: 'running' },
  { label: 'Failed', value: runs.value?.failed ?? 0, tone: 'failed' },
  { label: 'Ended', value: Math.max(0, (runs.value?.total ?? 0) - (runs.value?.active ?? 0) - (runs.value?.failed ?? 0)), tone: 'muted' },
])
const flowShares = computed<Share[]>(() => [
  { label: 'On', value: flowCount('on'), tone: 'ok' },
  { label: 'Paused', value: flowCount('paused'), tone: 'muted' },
  { label: 'Draft', value: flowCount('draft'), tone: 'aqua' },
  { label: 'Waiting for approval', value: flowCount('waiting_for_approval'), tone: 'warn' },
])
</script>

<template>
  <Notice v-if="!groupId" tone="info" title="No group chosen">Choose a group in the top bar to see what runs in it.</Notice>
  <!-- A scroll area holds its own hidden labels, which would otherwise widen the page. -->
  <div v-else class="space-y-8 [&_.overflow-x-auto]:relative" data-monitor>
    <Notice v-if="offWords" tone="info" data-feature-off>{{ offWords }}</Notice>
    <section v-if="waiting.length" class="surface overflow-hidden border-status-warn/40" aria-labelledby="monitor-waiting-heading" data-monitor-waiting>
      <h2 id="monitor-waiting-heading" class="flex items-center gap-2.5 border-b border-border-subtle px-5 py-3 type-card-title"><IconTile :icon="ClipboardCheck" tone="warn" size="xs" /> Waits for you</h2>
      <ul class="divide-y divide-border-subtle">
        <li v-for="item in waiting" :key="item.key" class="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
          <IconTile :icon="item.key === 'failed-runs' ? CircleX : GitBranch" :tone="item.key === 'failed-runs' ? 'failed' : 'warn'" size="sm" class="max-sm:hidden" />
          <span class="min-w-0 flex-1 basis-56">
            <span class="block text-sm font-medium text-foreground">{{ item.title }}</span>
            <span class="block text-xs text-muted-foreground">{{ item.text }}</span>
          </span>
          <Button :variant="item.act === 'Review' ? 'default' : 'outline'" size="sm" as-child><RouterLink :to="item.to">{{ item.act }}</RouterLink></Button>
        </li>
      </ul>
    </section>

    <section aria-labelledby="monitor-overview">
      <h2 id="monitor-overview" class="sr-only">Overview</h2>
      <div class="grid gap-3 sm:gap-4" :class="cells">
        <OverviewCell
          v-if="shown.runs.value"
          label="Runs"
          :icon="Workflow"
          tone="indigo"
          :parts="known(runs) ? runShares : undefined"
          :to="toSection('monitor-runs')"
          :chosen="open === 'monitor-runs'"
          data-monitor-cell="runs"
        >
          <template #value>{{ figure(runs, runs?.total ?? 0) }}</template>
          <template v-if="known(runs)">
            <!-- What asks for attention; the state filter below holds every other count. -->
            <span v-if="runs!.active"><b>{{ formatCount(runs!.active) }}</b> in progress</span>
            <span v-if="runs!.failed"><b>{{ formatCount(runs!.failed) }}</b> failed</span>
            <span v-if="runs!.total - runs!.active - runs!.failed > 0"><b>{{ formatCount(runs!.total - runs!.active - runs!.failed) }}</b> ended</span>
          </template>
        </OverviewCell>
        <OverviewCell v-if="shown.notebooks.value" label="Notebooks" :icon="NotebookPen" tone="sky" :to="toSection('monitor-notebooks')" :chosen="open === 'monitor-notebooks'" data-monitor-cell="notebooks">
          <template #value>{{ figure(sessions, sessions?.total ?? 0) }}</template>
          <template v-if="known(sessions)">
            <span v-if="!sessions!.total">No session open</span>
            <span v-if="sessions!.running"><b>{{ formatCount(sessions!.running) }}</b> running</span>
            <span v-if="sessions!.starting"><b>{{ formatCount(sessions!.starting) }}</b> starting</span>
            <span v-if="sessions!.stopped"><b>{{ formatCount(sessions!.stopped) }}</b> stopped</span>
          </template>
        </OverviewCell>
        <OverviewCell v-if="shown.applets.value" label="Applets" :icon="AppWindow" tone="royal" :to="toSection('monitor-applets')" :chosen="open === 'monitor-applets'" data-monitor-cell="applets">
          <template #value>{{ figure(applets, inUse.length) }}</template>
          <template v-if="known(applets)">
            <span v-if="appletCount('Live')"><b>{{ formatCount(appletCount('Live')) }}</b> live</span>
            <span v-if="appletCount('Paused')"><b>{{ formatCount(appletCount('Paused')) }}</b> paused</span>
            <span v-if="appletCount('Waiting for approval')"><TriangleAlert /><b>{{ formatCount(appletCount('Waiting for approval')) }}</b> waiting for approval</span>
            <span v-if="appletCount('Not served')"><b>{{ formatCount(appletCount('Not served')) }}</b> not served</span>
            <span v-if="appletCount('Private')"><b>{{ formatCount(appletCount('Private')) }}</b> private</span>
          </template>
        </OverviewCell>
        <!-- Its facts lead to different places, so the cell itself is no link (as OverviewCell without `to`). -->
        <OverviewCell v-if="shown.workflows.value" label="Workflows" :icon="GitBranch" tone="aqua" :parts="known(flows) ? flowShares : undefined" :chosen="open === 'monitor-workflows'" data-monitor-cell="workflows">
          <template #value>
            <RouterLink :to="toSection('monitor-workflows')" class="hover:underline">{{ figure(flows, flows?.rows.length ?? 0) }}</RouterLink>
          </template>
          <template v-if="known(flows)">
            <span v-if="flowCount('on')"><RouterLink :to="toSection('monitor-workflows', { state: 'on' })" class="hover:text-foreground hover:underline"><b>{{ formatCount(flowCount('on')) }}</b> on</RouterLink></span>
            <span v-if="flowCount('paused')"><RouterLink :to="toSection('monitor-workflows', { state: 'paused' })" class="hover:text-foreground hover:underline"><b>{{ formatCount(flowCount('paused')) }}</b> paused</RouterLink></span>
            <span v-if="flowCount('draft')"><RouterLink :to="toSection('monitor-workflows', { state: 'draft' })" class="hover:text-foreground hover:underline"><b>{{ formatCount(flowCount('draft')) }}</b> draft</RouterLink></span>
            <span v-if="flowCount('waiting_for_approval')" class="text-status-warn"><RouterLink :to="firstWaiting" class="hover:text-foreground hover:underline"><b>{{ formatCount(flowCount('waiting_for_approval')) }}</b> waiting for approval</RouterLink></span>
            <span v-if="changesWaiting" class="text-status-warn"><RouterLink :to="approvals" class="hover:text-foreground hover:underline"><b>{{ formatCount(changesWaiting) }}</b> {{ changesWaiting === 1 ? 'change waits' : 'changes wait' }} for approval</RouterLink></span>
          </template>
        </OverviewCell>
        <OverviewCell v-if="shown.jobs.value" label="System jobs" :icon="ListTodo" tone="indigo" :to="toSection('monitor-jobs')" :chosen="open === 'monitor-jobs'" data-monitor-cell="jobs">
          <template #value>{{ jobs?.more && known(jobs) ? 'at least ' : '' }}{{ figure(jobs, jobs?.total ?? 0) }}</template>
          <span v-if="known(jobs) && jobs!.active"><b>{{ formatCount(jobs!.active) }}</b> in progress</span>
          <span v-else-if="known(jobs)">None in progress</span>
        </OverviewCell>
      </div>
    </section>

    <section v-if="shown.runs.value" v-show="open === 'monitor-runs'" id="monitor-runs" class="scroll-mt-20" aria-labelledby="monitor-runs-heading">
      <SectionHeading id="monitor-runs-heading" title="Runs" :icon="Workflow" class="!mb-3" />
      <p v-if="runsNote" class="-mt-1 mb-3 type-secondary">{{ runsNote }}</p>
      <TasksPanel in-place :refresh-revision="runsRevision" :group-id="groupId" :sessions="false" :overview="false" :tes="shown.tes.value" :workflows="shown.workflows.value" @tally="(value) => (runs = value)" />
    </section>

    <section v-if="shown.notebooks.value" v-show="open === 'monitor-notebooks'" id="monitor-notebooks" class="scroll-mt-20" aria-labelledby="monitor-notebooks-heading">
      <SectionHeading id="monitor-notebooks-heading" title="Notebooks" :icon="NotebookPen" class="!mb-3" />
      <SessionsCard :group-id="groupId" :refresh-revision="runsRevision" @tally="(value) => (sessions = value)" />
    </section>

    <section v-if="shown.applets.value" v-show="open === 'monitor-applets'" id="monitor-applets" class="scroll-mt-20" aria-labelledby="monitor-applets-heading">
      <SectionHeading id="monitor-applets-heading" title="Applets" :icon="AppWindow" class="!mb-3" />
      <AppletsPanel :refresh-revision="props.refreshRevision" :heading="false" reviews :group-name="groupName" @listed="(value) => (applets = value)" />
    </section>

    <section v-if="shown.workflows.value" v-show="open === 'monitor-workflows'" id="monitor-workflows" class="scroll-mt-20" aria-labelledby="monitor-workflows-heading">
      <SectionHeading id="monitor-workflows-heading" title="Workflows" :icon="GitBranch" class="!mb-3" />
      <WorkflowsPanel :refresh-revision="props.refreshRevision" :heading="false" @listed="(value) => (flows = value)" />
    </section>

    <section v-if="shown.jobs.value" v-show="open === 'monitor-jobs'" id="monitor-jobs" class="scroll-mt-20" aria-labelledby="monitor-jobs-heading">
      <SectionHeading id="monitor-jobs-heading" title="System jobs" :icon="ListTodo" info="Background work a node runs for your account: staging, provenance and maintenance. Follow or cancel it here." />
      <JobsPanel in-place :refresh-revision="runsRevision" :runs="false" @tally="(value) => (jobs = value)" />
    </section>
  </div>
</template>
