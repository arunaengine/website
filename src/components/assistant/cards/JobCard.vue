<script setup lang="ts">
// A run or a system job the assistant asked to show: how far it came, when and where it ran, and the
// stored files it wrote. It follows a watched run on its own. Unknown facts are left out.
import { computed, onMounted, watch } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { apiBaseUrl, authToken } from '@/composables/aruna/state'
import CardFact from '@/components/assistant/cards/CardFact.vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import ObjectLink from '@/components/assistant/ObjectLink.vue'
import ThingLink from '@/components/assistant/ThingLink.vue'
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import type { ApiClientOptions } from '@/lib/api'
import type { JobView } from '@/lib/assistant/types'
import { jobFacts, jobSteps, jobTiming, jobWatched, liveJob, noteJob, outputSummary, type JobStep } from '@/lib/assistant/jobLive'
import { getJob } from '@/lib/jobs'
import { stateTone } from '@/lib/stateBadge'
import { stateWord } from '@/lib/terms'
import { formatBytes, formatClock, formatDate, formatDateTime, formatDuration, relativeTime } from '@/lib/utils'
import { useNow } from '@/composables/useNow'
import { ListTodo, Workflow } from '@lucide/vue'

/** `client` is the node that holds the job; the connected node without one. */
const props = defineProps<{ view: JobView; client?: ApiClientOptions }>()

const OUTPUT_CAP = 3
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled'])

// A watcher's last poll wins over the facts the card was drawn with, so the
// card follows the run without the model taking another turn.
const live = computed(() => liveJob(props.view.jobId))
const state = computed(() => live.value?.state || props.view.state)
const kind = computed(() => live.value?.kind || props.view.jobKind)
const attempts = computed(() => live.value?.attempts ?? props.view.attempts ?? 1)
const failure = computed(() => live.value?.error || props.view.error)
const following = computed(() => jobWatched(props.view.jobId) && !TERMINAL.has(state.value))
const times = computed(() => ({
  state: state.value,
  submittedAt: props.view.submittedAt,
  startedAt: live.value?.startedAt || props.view.startedAt,
  finishedAt: live.value?.finishedAt || props.view.finishedAt,
}))

// A run opens on the run page; every other job kind is a system job.
const isRun = computed(() => kind.value === 'execution')
const target = computed<RouteLocationRaw>(() => (isRun.value
  ? { name: 'task', params: { taskId: props.view.jobId } }
  : { name: 'job', params: { jobId: props.view.jobId } }))

// The clock is read so the labels move on while the card stays on screen.
const now = useNow()
const timing = computed(() => jobTiming(times.value))
const took = computed(() => {
  if (timing.value.took) return { label: 'Took', text: timing.value.took }
  const started = Date.parse(times.value.startedAt ?? '')
  return !timing.value.settled && Number.isFinite(started) ? { label: 'Running for', text: formatDuration(Math.max(0, now.value - started)) } : null
})
const steps = computed(() => {
  const today = formatDate(now.value)
  return jobSteps(times.value).map((step) => ({ ...step, time: !step.at ? '' : formatDate(step.at) === today ? formatClock(step.at) : `${formatDate(step.at).slice(0, -5)}, ${formatClock(step.at)}`, exact: step.at ? `${formatDateTime(step.at)}, ${relativeTime(step.at)}` : '' }))
})
// The same bars as the progress on the run page.
const LOOKS: Record<JobStep['state'], string> = { done: 'bg-mark-ok', active: 'border border-chosen-edge bg-chosen', failed: 'bg-mark-failed', pending: 'bg-mark-idle' }

const outputs = computed(() => props.view.outputs.slice(0, OUTPUT_CAP))
const fileName = (key: string) => key.split('/').pop() || key

// A card restored after a reload, or read back from the node, holds the facts
// from submission; one read brings it up to date. Polling is the watcher's job.
async function readJob() {
  const jobId = props.view.jobId
  if (!jobId || liveJob(jobId) || TERMINAL.has(props.view.state)) return
  try {
    noteJob(jobId, jobFacts(await getJob(jobId, props.client ?? { baseUrl: apiBaseUrl.value, token: authToken.value })))
  } catch {
    // The stored facts stay on the card; the watcher or the next reload tries again.
  }
}
onMounted(readJob)
watch(() => props.view.jobId, readJob)
</script>

<template>
  <CardFrame :icon="isRun ? Workflow : ListTodo" :title="view.title" :meta="following ? 'Live' : undefined">
    <template #title><ThingLink :to="target" class="hover:text-primary hover:underline" :title="`Open ${view.jobId}`">{{ view.title }}</ThingLink></template>
    <template #actions>
      <StatusPill :state="stateWord(state)" :tone="stateTone(state)" />
      <CopyButton :value="view.jobId" label="Copy the job id" class="size-7!" />
    </template>
    <ol class="grid grid-cols-3 gap-1 px-4 pb-3 pt-3.5" data-steps>
      <li v-for="step in steps" :key="step.key" class="flex min-w-0 flex-col" :data-step="step.state">
        <span class="bar-cut mb-2 h-1.5" :class="LOOKS[step.state]" aria-hidden="true" />
        <span class="font-medium" :class="step.state === 'pending' ? 'text-muted-foreground' : 'text-foreground'">{{ step.label }}</span>
        <span v-if="step.time" class="text-xs tabular-nums text-muted-foreground" :title="step.exact">{{ step.time }}</span>
      </li>
    </ol>
    <dl v-if="took || view.nodeId || attempts > 1" class="flex flex-wrap gap-x-7 gap-y-3 border-t border-border-subtle px-3 py-3">
      <CardFact v-if="took" :label="took.label"><span class="tabular-nums">{{ took.text }}</span></CardFact>
      <CardFact v-if="view.nodeId" :label="timing.settled ? 'Ran on' : 'Runs on'">
        <RouterLink :to="{ name: 'status', query: { node: view.nodeId } }" class="text-primary hover:underline"><NodeLabel :node-id="view.nodeId" /></RouterLink>
      </CardFact>
      <CardFact v-if="attempts > 1" label="Attempts">{{ attempts }}</CardFact>
    </dl>
    <div v-if="failure" class="px-3 pb-3" :class="took || view.nodeId || attempts > 1 ? '' : 'border-t border-border-subtle pt-3'"><Notice tone="error">{{ failure }}</Notice></div>
    <div v-if="view.outputs.length" class="border-t border-border-subtle px-3 py-2.5">
      <p class="type-label mb-1">Results<span class="ml-2 font-normal tabular-nums">{{ outputSummary(view.outputs) }}</span></p>
      <ul>
        <li v-for="output in outputs" :key="`${output.bucket}/${output.key}`" class="flex min-h-7 items-center gap-2">
          <ObjectIcon :name="output.key" class="size-4" />
          <ObjectLink :bucket="output.bucket" :object-key="output.key" :size="output.size" class="min-w-0 flex-1 truncate text-primary hover:underline" :title="`${output.bucket}/${output.key}`">{{ fileName(output.key) }}</ObjectLink>
          <span v-if="output.size !== undefined && view.outputs.length > 1" class="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">{{ formatBytes(output.size) }}</span>
        </li>
      </ul>
    </div>
    <template #footer>
      <Button variant="outline" size="sm" as-child><ThingLink :to="target">{{ isRun ? 'Open the run' : 'Open the job' }}</ThingLink></Button>
    </template>
  </CardFrame>
</template>
