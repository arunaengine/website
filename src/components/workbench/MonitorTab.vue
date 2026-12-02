<script setup lang="ts">
// The Monitor of the group in the top bar: a cell per kind with the counts of its section, then the
// runs, notebooks, applets, workflows and system jobs. Each section is the Compute page's own panel;
// a feature that is off for the group leaves its cell and section out.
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
import {
  AppWindow,
  CircleCheck,
  CircleDashed,
  CirclePause,
  CircleSlash,
  CircleX,
  EyeOff,
  Gauge,
  GitBranch,
  Hourglass,
  LoaderCircle,
  Lock,
  NotebookPen,
  Settings,
  TriangleAlert,
  Workflow,
} from '@lucide/vue'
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
</script>

<template>
  <Notice v-if="!groupId" tone="info" title="No group chosen">Choose a group in the top bar to see what runs in it.</Notice>
  <!-- A scroll area holds its own hidden labels, which would otherwise widen the page. -->
  <div v-else class="space-y-10 [&_.overflow-x-auto]:relative" data-monitor>
    <Notice v-if="offWords" tone="info" data-feature-off>{{ offWords }}</Notice>
    <section aria-labelledby="monitor-overview">
      <SectionHeading id="monitor-overview" title="Overview" :icon="Gauge" class="!mb-2" />
      <p v-if="shown.tes.value" class="mb-4 text-[13px] text-muted-foreground"><template v-if="shown.workflows.value">Workflow runs are those of {{ groupName || 'the group' }}. </template>Tool runs and notebook sessions are only your own.</p>
      <div class="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <OverviewCell
          v-if="shown.runs.value"
          label="Runs"
          :icon="Workflow"
          tone="ok"
          :to="toSection('monitor-runs')"
          :info="runs?.partial ? 'Counts the loaded runs only.' : undefined"
          data-monitor-cell="runs"
        >
          <template #value>{{ figure(runs, runs?.total ?? 0) }}</template>
          <template v-if="known(runs)">
            <span><LoaderCircle /><b>{{ formatCount(runs!.active) }}</b> in progress</span>
            <span><CircleX /><b>{{ formatCount(runs!.failed) }}</b> failed</span>
            <span><CircleCheck /><b>{{ formatCount(runs!.completed) }}</b> completed</span>
            <span v-if="runs!.canceled"><CircleSlash /><b>{{ formatCount(runs!.canceled) }}</b> canceled</span>
            <span v-for="part in runs!.other" :key="part.label"><CircleDashed /><b>{{ formatCount(part.count) }}</b> {{ part.label.toLowerCase() }}</span>
          </template>
        </OverviewCell>
        <OverviewCell v-if="shown.notebooks.value" label="Notebooks" :icon="NotebookPen" tone="sky" :to="toSection('monitor-notebooks')" data-monitor-cell="notebooks">
          <template #value>{{ figure(sessions, sessions?.total ?? 0) }}</template>
          <template v-if="known(sessions)">
            <span><LoaderCircle /><b>{{ formatCount(sessions!.running) }}</b> running</span>
            <span v-if="sessions!.starting"><Hourglass /><b>{{ formatCount(sessions!.starting) }}</b> starting</span>
            <span><CircleSlash /><b>{{ formatCount(sessions!.stopped) }}</b> stopped</span>
          </template>
        </OverviewCell>
        <OverviewCell v-if="shown.applets.value" label="Applets" :icon="AppWindow" tone="royal" :to="toSection('monitor-applets')" data-monitor-cell="applets">
          <template #value>{{ figure(applets, inUse.length) }}</template>
          <template v-if="known(applets)">
            <span><CircleCheck /><b>{{ formatCount(appletCount('Live')) }}</b> live</span>
            <span><CirclePause /><b>{{ formatCount(appletCount('Paused')) }}</b> paused</span>
            <span v-if="appletCount('Waiting for approval')"><TriangleAlert /><b>{{ formatCount(appletCount('Waiting for approval')) }}</b> waiting for approval</span>
            <span v-if="appletCount('Not served')"><EyeOff /><b>{{ formatCount(appletCount('Not served')) }}</b> not served</span>
            <span v-if="appletCount('Private')"><Lock /><b>{{ formatCount(appletCount('Private')) }}</b> private</span>
          </template>
        </OverviewCell>
        <!-- Its facts lead to different places, so the cell itself is no link (as OverviewCell without `to`). -->
        <OverviewCell v-if="shown.workflows.value" label="Workflows" :icon="GitBranch" tone="aqua" data-monitor-cell="workflows">
          <template #value>
            <RouterLink :to="toSection('monitor-workflows')" class="hover:underline">{{ figure(flows, flows?.rows.length ?? 0) }}</RouterLink>
          </template>
          <template v-if="known(flows)">
            <span><CircleCheck /><RouterLink :to="toSection('monitor-workflows', { state: 'on' })" class="hover:text-foreground hover:underline"><b>{{ formatCount(flowCount('on')) }}</b> on</RouterLink></span>
            <span><CirclePause /><RouterLink :to="toSection('monitor-workflows', { state: 'paused' })" class="hover:text-foreground hover:underline"><b>{{ formatCount(flowCount('paused')) }}</b> paused</RouterLink></span>
            <span v-if="flowCount('draft')"><CircleDashed /><RouterLink :to="toSection('monitor-workflows', { state: 'draft' })" class="hover:text-foreground hover:underline"><b>{{ formatCount(flowCount('draft')) }}</b> draft</RouterLink></span>
            <span v-if="flowCount('waiting_for_approval')"><TriangleAlert /><RouterLink :to="firstWaiting" class="hover:text-foreground hover:underline"><b>{{ formatCount(flowCount('waiting_for_approval')) }}</b> waiting for approval</RouterLink></span>
            <span v-if="changesWaiting"><TriangleAlert /><RouterLink :to="approvals" class="hover:text-foreground hover:underline"><b>{{ formatCount(changesWaiting) }}</b> {{ changesWaiting === 1 ? 'change waits' : 'changes wait' }} for approval</RouterLink></span>
          </template>
        </OverviewCell>
      </div>
    </section>

    <section v-if="shown.runs.value" id="monitor-runs" class="scroll-mt-20" aria-labelledby="monitor-runs-heading">
      <SectionHeading id="monitor-runs-heading" title="Runs" :icon="Workflow" :count="known(runs) ? formatCount(runs!.total) : undefined" class="!mb-3" />
      <TasksPanel in-place :refresh-revision="runsRevision" :group-id="groupId" :sessions="false" :overview="false" :tes="shown.tes.value" :workflows="shown.workflows.value" @tally="(value) => (runs = value)" />
    </section>

    <section v-if="shown.notebooks.value" id="monitor-notebooks" class="scroll-mt-20" aria-labelledby="monitor-notebooks-heading">
      <SectionHeading id="monitor-notebooks-heading" title="Notebooks" :icon="NotebookPen" :count="known(sessions) ? formatCount(sessions!.total) : undefined" class="!mb-3" />
      <SessionsCard :group-id="groupId" :refresh-revision="runsRevision" @tally="(value) => (sessions = value)" />
    </section>

    <section v-if="shown.applets.value" id="monitor-applets" class="scroll-mt-20" aria-labelledby="monitor-applets-heading">
      <SectionHeading id="monitor-applets-heading" title="Applets" :icon="AppWindow" :count="known(applets) ? formatCount(inUse.length) : undefined" class="!mb-3" />
      <AppletsPanel :refresh-revision="props.refreshRevision" :heading="false" reviews :group-name="groupName" @listed="(value) => (applets = value)" />
    </section>

    <section v-if="shown.workflows.value" id="monitor-workflows" class="scroll-mt-20" aria-labelledby="monitor-workflows-heading">
      <SectionHeading id="monitor-workflows-heading" title="Workflows" :icon="GitBranch" :count="known(flows) ? formatCount(flows!.rows.length) : undefined" class="!mb-3" />
      <WorkflowsPanel :refresh-revision="props.refreshRevision" :heading="false" @listed="(value) => (flows = value)" />
    </section>

    <section v-if="shown.jobs.value" id="monitor-jobs" class="scroll-mt-20" aria-labelledby="monitor-jobs-heading">
      <SectionHeading id="monitor-jobs-heading" title="System jobs" :icon="Settings" class="!mb-3" />
      <JobsPanel in-place :refresh-revision="runsRevision" :runs="false" />
    </section>
  </div>
</template>
