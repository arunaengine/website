<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import ComputeGates from '@/components/compute/ComputeGates.vue'
import ComputeNewMenu from '@/components/compute/ComputeNewMenu.vue'
import RunTemplatesPanel from '@/components/compute/RunTemplatesPanel.vue'
import NotebooksPanel from '@/components/notebook/NotebooksPanel.vue'
import WorkflowsPanel from '@/components/compute/WorkflowsPanel.vue'
import AppletsPanel from '@/components/applets/AppletsPanel.vue'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import TasksPanel from '@/components/compute/TasksPanel.vue'
import JobsPanel from '@/components/jobs/JobsPanel.vue'
import { useTes } from '@/composables/useTes'
import { useJobs } from '@/composables/useJobs'
import { useAruna } from '@/composables/useAruna'
import { useRefresh } from '@/composables/useRefresh'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { providePageContext } from '@/composables/usePageContext'
import type { PageContext } from '@/lib/assistant/prompt'
import { asyncChunkError } from '@/lib/chunk-recovery'
import { featureEnabled } from '@/lib/config'
import { isDesktop } from '@/lib/desktop'
import { AppWindow, GitBranch, NotebookPen, Settings, Star, Workflow } from '@lucide/vue'

// The desktop shows whether this computer runs jobs; the web never loads it.
const LocalCompute = defineAsyncComponent({
  loader: () => import('@/components/desktop/LocalCompute.vue'),
  onError: asyncChunkError,
})
const desktop = isDesktop()

// One surface for both compute planes: the runs people start and the system
// jobs the node produces. Each half degrades on its own feature flag.
const router = useRouter()
const route = useRoute()
const { tesEnabled } = useTes()
const { jobsEnabled } = useJobs()
const { currentUser } = useAruna()

// One refresh in the header reads the shown list again.
const revision = ref(0)
const { busy: refreshBusy, refresh: onRefresh } = useRefresh(async () => {
  revision.value++
})

const { shown } = usePortalFeatures()
const workflowsShown = computed(() => featureEnabled('workflows') && shown('workflows'))
const workflowGroups = useWorkflowGroups()
const workflowsWritable = computed(() => workflowsShown.value && workflowGroups.writable.value.length > 0)
// Runs, notebooks and workflows all need WRITE in a group; a person who only reads gets no New menu.
const writesSomewhere = computed(() => workflowGroups.writable.value.length > 0)
const appletsShown = computed(() => shown('applets'))
const anyEnabled = computed(() => tesEnabled.value || jobsEnabled.value || workflowsShown.value || appletsShown.value)

// Runs, Notebooks, Workflows, Applets, Run templates and System jobs are tabs in ?tab=; job routes select System jobs.
const TABS = ['runs', 'notebooks', 'workflows', 'applets', 'templates', 'jobs'] as const
const notebooksShown = computed(() => tesEnabled.value && shown('notebooks'))
const runsShown = computed(() => tesEnabled.value || workflowsShown.value)
const available = computed(() => TABS.filter((entry) => {
  if (entry === 'runs') return runsShown.value
  if (entry === 'templates') return tesEnabled.value
  if (entry === 'notebooks') return notebooksShown.value
  if (entry === 'workflows') return workflowsShown.value
  if (entry === 'applets') return appletsShown.value
  return jobsEnabled.value
}))
const tabbed = computed(() => tesEnabled.value || workflowsShown.value || appletsShown.value)
const tab = computed(() => {
  const first = available.value[0] ?? 'jobs'
  if (route.name === 'job') return jobsEnabled.value ? 'jobs' : first
  if (route.name === 'task') return tesEnabled.value ? 'runs' : first
  const asked = TABS.find((entry) => entry === route.query.tab)
  return asked && available.value.includes(asked) ? asked : first
})
const pageTitle = computed(() => {
  if (route.name === 'job') return `System job ${String(route.params.jobId ?? '')}`
  return 'Compute'
})
// The open run or system job, so "this run" needs no lookup.
providePageContext((): PageContext => {
  if (route.name === 'task') return { kind: 'run', title: '', details: { 'job id': String(route.params.taskId ?? '') } }
  if (route.name === 'job') return { kind: 'system job', title: '', details: { 'job id': String(route.params.jobId ?? '') } }
  return { kind: 'compute page', title: '', details: { tab: tab.value } }
})
// ?new=1 on the Notebooks tab starts a new notebook once.
const startNew = computed(() => tab.value === 'notebooks' && route.query.new === '1')
function newStarted() {
  void router.replace({ name: 'compute', query: { tab: 'notebooks' } })
}
function setTab(next: string) {
  void router.replace({ name: 'compute', query: next === available.value[0] ? {} : { tab: next } })
}
</script>

<template>
  <div>
    <PageHeader :title="pageTitle" :docs="{ topic: 'compute-run', section: 'Follow the run' }">
      <!-- One New menu: a run, a run template or a notebook. -->
      <template v-if="currentUser && anyEnabled" #actions>
        <RefreshButton :busy="refreshBusy" @click="onRefresh" />
        <ComputeNewMenu
          v-if="writesSomewhere && (tesEnabled || workflowsWritable)"
          :runs="tesEnabled"
          :notebooks="notebooksShown"
          :workflows="workflowsWritable"
        />
      </template>
    </PageHeader>

    <ComputeGates
      :enabled="anyEnabled"
      disabled-description="Enable features.tes, features.jobs or features.workflows in portal-config.json to activate this surface."
      sign-in-title="Sign in to use compute"
      sign-in-description="Runs and system jobs are scoped to your account."
      :redirect-to="route.fullPath"
    >
      <div class="w-full px-4 py-6 sm:px-6">
        <LocalCompute v-if="desktop" class="mb-5" />
        <Tabs v-if="tabbed" :model-value="tab" @update:model-value="setTab">
          <TabsList>
            <TabsTrigger v-if="runsShown" value="runs"><Workflow class="size-4" aria-hidden="true" />Runs</TabsTrigger>
            <TabsTrigger v-if="notebooksShown" value="notebooks"><NotebookPen class="size-4" aria-hidden="true" />Notebooks</TabsTrigger>
            <TabsTrigger v-if="workflowsShown" value="workflows"><GitBranch class="size-4" aria-hidden="true" />Workflows</TabsTrigger>
            <TabsTrigger v-if="appletsShown" value="applets"><AppWindow class="size-4" aria-hidden="true" />Applets</TabsTrigger>
            <TabsTrigger v-if="tesEnabled" value="templates"><Star class="size-4" aria-hidden="true" />Run templates</TabsTrigger>
            <TabsTrigger v-if="jobsEnabled" value="jobs"><Settings class="size-4" aria-hidden="true" />System jobs</TabsTrigger>
          </TabsList>
          <TabsContent v-if="runsShown" value="runs" class="mt-6"><TasksPanel :refresh-revision="revision" :tes="tesEnabled" :workflows="workflowsShown" /></TabsContent>
          <TabsContent v-if="notebooksShown" value="notebooks" class="mt-6">
            <NotebooksPanel :refresh-revision="revision" :start-new="startNew" @started="newStarted" />
          </TabsContent>
          <TabsContent v-if="workflowsShown" value="workflows" class="mt-6"><WorkflowsPanel :refresh-revision="revision" /></TabsContent>
          <TabsContent v-if="appletsShown" value="applets" class="mt-6"><AppletsPanel :refresh-revision="revision" /></TabsContent>
          <TabsContent v-if="tesEnabled" value="templates" class="mt-6"><RunTemplatesPanel /></TabsContent>
          <TabsContent v-if="jobsEnabled" value="jobs" class="mt-6"><JobsPanel :refresh-revision="revision" /></TabsContent>
        </Tabs>
        <JobsPanel v-else :refresh-revision="revision" />
      </div>
    </ComputeGates>
  </div>
</template>
