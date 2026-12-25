<script setup lang="ts">
import { computed, onMounted, ref, watch, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import Badge from '@/components/ui/Badge.vue'
import IconTile from '@/components/ui/IconTile.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import ListShell from '@/components/ui/ListShell.vue'
import ListSkeleton from '@/components/ui/ListSkeleton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Progress from '@/components/ui/Progress.vue'
import JobStateBadge from '@/components/jobs/JobStateBadge.vue'
import JobDetailPanel from '@/components/jobs/JobDetailPanel.vue'
import { useJobsList } from '@/composables/useJobs'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useRefresh } from '@/composables/useRefresh'
import { useFirstPaint } from '@/composables/useFirstPaint'
import {
  formatJobProgress,
  jobLabel,
  jobProgressPercent,
  type JobState,
  type JobStatusResponse,
} from '@/lib/jobs'
import { BUILD_KIND } from '@/lib/applets/builds'
import { formatCount } from '@/lib/formatCount'
import { STATE_WORDS } from '@/lib/terms'
import { relativeTime } from '@/lib/utils'
import { BookMarked, ChevronRight, Files, FileJson2, HardDrive, ListTodo, NotebookPen, Plug, Trash2, Wrench } from '@lucide/vue'

// System-jobs section of the unified Compute view. ComputeView gates the
// feature flag and sign-in, but useJobsList tracks the session itself so a late
// or lost login never strands the list in its pre-fetch state.
// `runs` false leaves out tool runs and notebook sessions, for a page that lists them apart.
const props = withDefaults(defineProps<{ refreshRevision?: number; inPlace?: boolean; runs?: boolean }>(), { refreshRevision: undefined, runs: true })
/** The jobs that were read, for a card above the list; `missing` names nodes that did not answer. */
const emit = defineEmits<{ (e: 'tally', value: { total: number; active: number; more: boolean; missing: string[] }): void }>()
const router = useRouter()
const route = useRoute()

// Deep-linkable detail drawer driven by the :jobId route param, so the back
// button closes it.
// With `inPlace` (the Admin Jobs tab) the open job is the ?job= query of the current page.
const openJobId = computed(() => {
  if (props.inPlace) return typeof route.query.job === 'string' ? route.query.job : ''
  return route.name === 'job' && route.params.jobId ? String(route.params.jobId) : ''
})
function openJob(job: JobStatusResponse) {
  if (props.inPlace) void router.push({ query: { ...route.query, job: job.job_id } })
  else void router.push({ name: 'job', params: { jobId: job.job_id } })
}
// The node that holds the open job, as the address names it; none is the connected node.
const openJobNode = computed(() => (props.inPlace && typeof route.query.node === 'string' && route.query.node ? route.query.node : null))
// A job record names no applet; the draft that opens its build says so in the address.
const openJobLabel = computed(() => (props.inPlace && route.query.build === '1' ? BUILD_KIND : null))
function closeJob() {
  if (props.inPlace) void router.push({ query: { ...route.query, job: undefined, node: undefined, build: undefined } })
  else void router.push({ name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-jobs' })
}

// Each node lists only the jobs it runs, such as the imports of the buckets it holds.
const { authToken } = useAruna()
const { targets: realmNodes } = useRealmNodes()
const list = useJobsList({
  others: () => realmNodes.value
    .filter((node) => !node.isLocal && node.apiBase)
    .map((node) => ({ baseUrl: node.apiBase!, token: authToken.value })),
})
const {
  jobs: listed,
  listState,
  listError,
  hasMore,
  remoteFailed,
  failedBases,
  loadingMore,
  moreError,
  lastPollError,
} = list

const jobs = computed(() => (props.runs ? listed.value : listed.value.filter((job) => job.kind !== 'execution')))
// The nodes that did not answer, by name; a count stays for those missed on a later page.
const unanswered = computed(() => failedBases.value.map((base) => realmNodes.value.find((node) => node.apiBase === base)?.name ?? realmNodes.value.find((node) => node.apiBase === base)?.label ?? 'A node'))

// Grouped state chips over the loaded list (the tasks-panel treatment).
type StateGroup = 'all' | 'active' | 'done' | 'failed' | 'cancelled' | 'unknown'
const GROUP_STATES: Record<Exclude<StateGroup, 'all'>, JobState[]> = {
  active: ['queued', 'awaiting_key', 'claimed', 'preparing', 'ready', 'running', 'cancelling'],
  done: ['succeeded'],
  failed: ['failed', 'not_run'],
  cancelled: ['cancelled'],
  unknown: ['indeterminate'],
}
const GROUP_LABELS: Record<Exclude<StateGroup, 'all'>, string> = {
  active: STATE_WORDS.active,
  done: STATE_WORDS.completed,
  failed: STATE_WORDS.failed,
  cancelled: STATE_WORDS.cancelled,
  unknown: STATE_WORDS.unknown,
}
const stateGroup = ref<StateGroup>('all')

function inGroup(job: JobStatusResponse, group: Exclude<StateGroup, 'all'>): boolean {
  return GROUP_STATES[group].includes(job.state)
}
const visibleJobs = computed(() => {
  const group = stateGroup.value
  return group === 'all' ? jobs.value : jobs.value.filter((job) => inGroup(job, group))
})
const emptyGroupLabel = computed(() => {
  const group = stateGroup.value
  return group === 'all' ? '' : `${GROUP_LABELS[group].toLowerCase()} `
})
const chipOptions = computed(() => [
  // While a node does not answer or more pages exist, a count would be too low, so the chips show none.
  { value: 'all', label: 'All', count: remoteFailed.value || hasMore.value ? undefined : jobs.value.length },
  ...(Object.keys(GROUP_LABELS) as Array<Exclude<StateGroup, 'all'>>).map((group) => ({
    value: group,
    label: GROUP_LABELS[group],
    count: remoteFailed.value || hasMore.value ? undefined : jobs.value.filter((job) => inGroup(job, group)).length,
  // A state without a job is no choice, except the chosen one.
  })).filter((chip) => chip.count !== 0 || chip.value === stateGroup.value),
])

watch([jobs, listState, hasMore, unanswered], () => {
  if (listState.value === 'ready') emit('tally', { total: jobs.value.length, active: jobs.value.filter((job) => inGroup(job, 'active')).length, more: hasMore.value, missing: remoteFailed.value ? unanswered.value.length ? unanswered.value : ['a node'] : [] })
}, { immediate: true })

function reload() {
  void list.load()
}

const { refresh: onReload } = useRefresh(reload)
// The page header's refresh reads the system jobs again.
watch(() => props.refreshRevision, () => void onReload())

// One placeholder until the first page has answered; later loads refresh in place.
const painted = useFirstPaint(() => listState.value !== 'idle' && listState.value !== 'loading')

// The states the shared list shell models; the rest are answered above it.
const shellState = computed<'loading' | 'error' | 'empty' | 'ready'>(() => {
  if (listState.value === 'error') return 'error'
  if (listState.value === 'idle' || listState.value === 'loading') return 'loading'
  return jobs.value.length ? 'ready' : 'empty'
})

onMounted(() => void list.load())

// What a job works on, by the icon that thing has everywhere; any other kind is a system job.
const KIND_ICONS: Record<string, Component> = {
  execution: Wrench,
  write_run_crate: FileJson2,
  import_rocrate: FileJson2,
  export_rocrate: FileJson2,
  harvest: BookMarked,
  staging: Files,
  copy_object: Files,
  backend_import: HardDrive,
  storage_purge: Trash2,
  plugin_work: Plug,
}
const ending = (id: string) => (id.length > 8 ? `…${id.slice(-6)}` : id)
const kindIcon = (job: JobStatusResponse) => (job.session_runtime !== undefined ? NotebookPen : (KIND_ICONS[job.kind] ?? ListTodo))
</script>

<template>
  <div class="space-y-4">
    <Notice v-if="painted && listState === 'ready' && remoteFailed" tone="warning">
      <template v-if="unanswered.length === remoteFailed">{{ unanswered.join(', ') }} did not answer, so {{ unanswered.length === 1 ? 'its' : 'their' }} system jobs are missing.</template>
      <template v-else>{{ remoteFailed }} {{ remoteFailed === 1 ? 'node' : 'nodes' }} did not answer, so their system jobs are missing.</template>
      <button type="button" class="text-primary hover:underline" @click="reload">Retry</button>
    </Notice>
    <ListSkeleton v-if="!painted" header :rows="5" label="Loading system jobs" />

    <Notice v-else-if="listState === 'unsupported'" tone="warning">
      This node does not serve system jobs yet, so none can be listed.
    </Notice>

    <EmptyState
      v-else-if="listState === 'forbidden'"
      compact
      title="This token cannot list system jobs, path-restricted tokens have no access to them."
    />

    <EmptyState
      v-else-if="listState === 'signed-out'"
      compact
      title="Sign in to see the system jobs a node runs for your account."
    />

    <!-- With no job read and a node that did not answer, the notice above says all that is known. -->
    <ListShell
      v-else-if="!(remoteFailed && shellState === 'empty')"
      :state="shellState"
      :error="listError || 'The system jobs could not be listed.'"
      :empty-title="remoteFailed ? 'No system jobs found' : 'No system jobs'"
      @retry="reload"
    >
      <template #icon><ListTodo class="h-7 w-7" /></template>
      <template #filters>
        <FilterChips v-model="stateGroup" :options="chipOptions" label="State" aria-label="Filter system jobs by state" />
      </template>
      <template #tools>
        <span v-if="lastPollError" class="text-xs text-muted-foreground">Auto-refresh failed: {{ lastPollError }}</span>
      </template>

      <EmptyState
        v-if="!visibleJobs.length"
        compact
        class="rounded-none border-0 shadow-none"
        :title="`No ${emptyGroupLabel}system jobs in the loaded list.`"
      />

      <table v-else class="data-table">
        <thead class="max-sm:hidden">
          <tr>
            <th class="px-5">Kind</th>
            <th class="px-3">State</th>
            <th class="hidden px-3 sm:table-cell">Progress</th>
            <th class="hidden px-3 sm:table-cell">Attempts</th>
            <th class="hidden px-3 sm:table-cell">Created</th>
            <th class="hidden px-3 md:table-cell">Updated</th>
            <th class="px-5"></th>
          </tr>
        </thead>
        <tbody>
          <!-- The whole row opens the details with the pointer; the button in the first cell is for the keyboard. -->
          <tr v-for="job in visibleJobs" :key="job.job_id" class="cursor-pointer" data-job-row @click="openJob(job)">
            <td class="px-5 py-2.5 max-sm:pr-2">
              <button
                type="button"
                class="flex w-full items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                :aria-label="`Open ${jobLabel(job)}, started ${relativeTime(job.created_at)}`"
                @click.stop="openJob(job)"
              >
                <IconTile :icon="kindIcon(job)" size="sm" />
                <span class="min-w-0 flex-1">
                  <span class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <!-- The end of the ID tells two jobs of one kind apart, as it does for tokens. -->
                    <span class="flex items-baseline gap-x-2 sm:whitespace-nowrap"><span class="font-medium text-foreground">{{ jobLabel(job) }}</span><span class="font-mono text-xs text-muted-foreground max-sm:hidden" :title="`ID ${job.job_id}`">{{ ending(job.job_id) }}</span></span>
                    <!-- A phone has no column for the state and the progress, so they stand in the row. -->
                    <span class="flex items-center gap-1.5 sm:hidden"><JobStateBadge :state="job.state" /><Badge v-if="job.cancel_requested && !job.finished_at" state variant="warn" size="sm">Canceling</Badge></span>
                  </span>
                  <!-- What it works on, where the record names it; the ID is in the details. -->
                  <span class="flex items-baseline gap-x-4 type-secondary sm:hidden"><span>Created {{ relativeTime(job.created_at) }}</span><span class="font-mono text-xs">{{ ending(job.job_id) }}</span></span>
                  <span v-if="jobProgressPercent(job.progress) !== null" class="mt-1.5 block space-y-1 sm:hidden">
                    <Progress :value="jobProgressPercent(job.progress)!" :label="`Progress: ${formatJobProgress(job.progress)}`" :bar-class="job.state === 'succeeded' ? 'bg-mark-ok' : undefined" class="h-1.5" />
                    <span class="block text-xs text-muted-foreground">{{ formatJobProgress(job.progress) }}</span>
                  </span>
                  <span v-if="job.workspace_bucket" class="block truncate text-xs text-muted-foreground" :title="job.workspace_bucket">In {{ job.workspace_bucket }}</span>
                </span>
              </button>
            </td>
            <td class="px-3 py-2.5 max-sm:hidden">
              <div class="flex items-center gap-1.5">
                <JobStateBadge :state="job.state" />
                <Badge state v-if="job.cancel_requested && !job.finished_at" variant="warn" size="sm">Canceling</Badge>
              </div>
            </td>
            <td class="hidden px-3 py-2.5 sm:table-cell">
              <div class="min-w-[8rem] max-w-[14rem] space-y-1">
                <Progress
                  v-if="jobProgressPercent(job.progress) !== null"
                  :value="jobProgressPercent(job.progress)!"
                  :label="`Progress: ${formatJobProgress(job.progress)}`"
                  :bar-class="job.state === 'succeeded' ? 'bg-mark-ok' : undefined"
                  class="h-1.5"
                />
                <span class="block text-xs text-muted-foreground">{{ formatJobProgress(job.progress) }}</span>
              </div>
            </td>
            <td class="hidden px-3 py-2.5 text-[13px] text-muted-foreground sm:table-cell">{{ job.attempts }}</td>
            <td class="hidden whitespace-nowrap px-3 py-2.5 text-[13px] text-muted-foreground sm:table-cell" :title="job.created_at">
              {{ relativeTime(job.created_at) }}
            </td>
            <td class="hidden whitespace-nowrap px-3 py-2.5 text-[13px] text-muted-foreground md:table-cell" :title="job.updated_at">
              {{ relativeTime(job.updated_at) }}
            </td>
            <td class="py-2.5 pl-0 pr-5 text-right">
              <ChevronRight class="ml-auto h-4 w-4 text-muted-foreground" aria-hidden="true" />
            </td>
          </tr>
        </tbody>
      </table>

      <template v-if="hasMore || moreError || remoteFailed" #footer>
        <div class="flex flex-wrap items-center gap-2">
          <span v-if="remoteFailed" class="text-xs tabular-nums text-muted-foreground" data-jobs-count>{{ formatCount(visibleJobs.length) }} of an unknown number of system jobs</span>
          <Button v-if="hasMore || moreError" variant="ghost" size="sm" :disabled="loadingMore" :aria-busy="loadingMore" @click="list.loadMore()">
            <Spinner v-if="loadingMore" label="Loading more system jobs" class="text-current" /> Load more
          </Button>
          <span v-if="moreError" class="text-xs text-destructive">{{ moreError }}</span>
        </div>
      </template>
    </ListShell>

    <JobDetailPanel
      v-if="openJobId"
      :key="`${openJobNode ?? ''}:${openJobId}`"
      :job-id="openJobId"
      :node-id="openJobNode"
      :label="openJobLabel"
      :open="!!openJobId"
      @update:open="(v) => !v && closeJob()"
      @changed="reload"
    />
  </div>
</template>
