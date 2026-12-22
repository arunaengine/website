<script setup lang="ts">
// One task of a workflow run in the centered detail dialog: why it ran or came from the cache,
// its logs and resource use, and where it ran with what it read and wrote. Every answer is bound
// to the task it was asked for; another task or a closed dialog drops it.
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import ListPager from '@/components/ui/ListPager.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { stateTone } from '@/lib/stateBadge'
import { CircleCheck, CircleHelp, ListTodo, ScrollText, Server } from '@lucide/vue'
import Switch from '@/components/ui/Switch.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import type { TaskSource } from '@/composables/useWorkflowRun'
import { apiErrorMessage } from '@/lib/api'
import type { WorkflowTask, WorkflowTaskFile, WorkflowWhyReport } from '@/lib/api/workflows'
import { bytesText, isActiveRun, modeLabel, runStateLabel } from '@/lib/workflows/runState'
import { formatDateTime, formatDuration, truncateMiddle } from '@/lib/utils'

const props = defineProps<{
  open: boolean
  taskId: string | null
  /** The newest state the run's events gave the task. */
  update?: WorkflowTask | null
  source: TaskSource
}>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'save', blob: Blob, filename: string): void }>()

const FOLLOW_MS = 3000
const tab = ref('why')
const task = shallowRef<WorkflowTask | null>(null)
const taskError = ref<string | null>(null)
const why = shallowRef<WorkflowWhyReport | null>(null)
const whyError = ref<string | null>(null)
const stream = ref<'stdout' | 'stderr'>('stdout')
const logText = ref('')
const logOffset = ref(0)
const logComplete = ref(false)
const logError = ref<string | null>(null)
const logBusy = ref(false)
const following = ref(false)
let generation = 0
let controller: AbortController | null = null
let timer: ReturnType<typeof setInterval> | undefined

const shown = computed(() => (task.value ? { ...task.value, ...(props.update ?? {}) } : props.update ?? null))

function reset() {
  generation++
  controller?.abort()
  controller = null
  clearInterval(timer)
  timer = undefined
  following.value = false
  task.value = null
  taskError.value = null
  why.value = null
  whyError.value = null
  logText.value = ''
  logOffset.value = 0
  logComplete.value = false
  logError.value = null
}

function guard() {
  const id = generation
  const taskId = props.taskId
  return { taskId, current: () => id === generation && taskId === props.taskId && props.open }
}

async function load() {
  reset()
  if (!props.open || !props.taskId) return
  controller = new AbortController()
  const signal = controller.signal
  const { taskId, current } = guard()
  if (!taskId) return
  void props.source.task(taskId, signal).then((answer) => {
    if (current()) task.value = answer
  }, (cause) => {
    if (current()) taskError.value = apiErrorMessage(cause)
  })
  void props.source.why(taskId, signal).then((answer) => {
    if (current()) why.value = answer
  }, (cause) => {
    if (current()) whyError.value = apiErrorMessage(cause)
  })
  void readLog()
}

/** Reads the log from where it ended; a new stream starts over. */
async function readLog(fresh = false) {
  const { taskId, current } = guard()
  if (!taskId) return
  const asked = stream.value
  if (fresh) {
    logText.value = ''
    logOffset.value = 0
    logComplete.value = false
  }
  logBusy.value = true
  logError.value = null
  try {
    const chunk = await props.source.logs(taskId, asked, logOffset.value, controller?.signal)
    if (!current() || asked !== stream.value) return
    logText.value += chunk.text
    logOffset.value = chunk.next_offset
    logComplete.value = chunk.complete
  } catch (cause) {
    if (current() && asked === stream.value) logError.value = apiErrorMessage(cause)
  } finally {
    if (current()) logBusy.value = false
  }
}

watch(() => [props.open, props.taskId], () => void load(), { immediate: true })
watch(stream, () => void readLog(true))
watch(following, (on) => {
  clearInterval(timer)
  timer = on ? setInterval(() => {
    if (!logBusy.value) void readLog()
  }, FOLLOW_MS) : undefined
})
// A task that ended has nothing more to follow.
watch(() => shown.value?.state, (state) => {
  if (following.value && state && !isActiveRun(state) && logComplete.value) following.value = false
})
onScopeDispose(reset)

/** The whole log of the shown stream, read to its end, as a file to save. */
async function downloadLog() {
  const { taskId, current } = guard()
  if (!taskId) return
  const asked = stream.value
  let text = ''
  let offset = 0
  try {
    for (;;) {
      const chunk = await props.source.logs(taskId, asked, offset)
      if (!current()) return
      text += chunk.text
      if (chunk.complete || chunk.next_offset <= offset) break
      offset = chunk.next_offset
    }
    emit('save', new Blob([text], { type: 'text/plain' }), `${taskId}-${asked}.log`)
  } catch (cause) {
    if (current()) logError.value = apiErrorMessage(cause)
  }
}

const STREAMS = [
  { value: 'stdout', label: 'stdout' },
  { value: 'stderr', label: 'stderr' },
]
const duration = computed(() => {
  const start = shown.value?.started_at ? Date.parse(shown.value.started_at) : NaN
  const end = shown.value?.finished_at ? Date.parse(shown.value.finished_at) : NaN
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? formatDuration(end - start) : ''
})
const cpu = computed(() => {
  const seconds = shown.value?.cpu_seconds
  return seconds === null || seconds === undefined ? 'Not measured' : formatDuration(seconds * 1000) || '0s'
})
const ram = computed(() => (shown.value?.max_rss_bytes === null || shown.value?.max_rss_bytes === undefined ? 'Not measured' : bytesText(shown.value.max_rss_bytes)))
const verdict = computed(() => {
  const mode = shown.value?.mode
  if (shown.value?.cached) return 'From the cache, nothing ran'
  return mode ? modeLabel(mode) : 'Not reported'
})
// A task may read thousands of files; each list pages like the Data view.
const filePages = ref({ inputs: { page: 1, size: 10 }, outputs: { page: 1, size: 10 } })
watch(() => props.taskId, () => (filePages.value = { inputs: { page: 1, size: 10 }, outputs: { page: 1, size: 10 } }))
function filesOf(side: 'inputs' | 'outputs'): WorkflowTaskFile[] {
  const all = shown.value?.[side] ?? []
  const { page, size } = filePages.value[side]
  return all.length > 10 ? all.slice((page - 1) * size, page * size) : all
}
const fileLabel = (file: WorkflowTaskFile) => (file.bucket && file.key ? `s3://${file.bucket}/${file.key}` : file.name)
const show = (value: unknown) => (value === undefined ? 'absent' : typeof value === 'string' ? value : JSON.stringify(value))
</script>

<template>
  <DetailDialog fit :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <div class="flex flex-wrap items-center gap-2">
        <DialogTitle :icon="ListTodo" class="font-sans tracking-normal min-w-0 break-words text-base font-semibold text-foreground">Task {{ shown?.step ?? '' }}<template v-if="shown?.index !== null && shown?.index !== undefined"> #{{ shown.index + 1 }}</template></DialogTitle>
        <StatusPill v-if="shown && !shown.cached && stateTone(shown.state ?? '') === 'done'" :state="runStateLabel(shown.state)" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
        <StatusPill v-else-if="shown" :state="shown.cached && shown.state === 'succeeded' ? 'From cache' : runStateLabel(shown.state)" :tone="shown.cached ? 'info' : undefined" />
      </div>
      <DialogDescription class="mt-0.5 truncate font-mono text-xs text-muted-foreground" :title="taskId ?? ''">Task ID {{ taskId ? truncateMiddle(taskId, 10, 6) : '' }}</DialogDescription>
    </template>

    <Notice v-if="taskError" tone="error" class="mb-3">{{ taskError }}</Notice>
    <Tabs v-model="tab">
      <TabsList>
        <TabsTrigger value="why" :icon="CircleHelp">Why &amp; Cache</TabsTrigger>
        <TabsTrigger value="logs" :icon="ScrollText">Logs &amp; Telemetry</TabsTrigger>
        <TabsTrigger value="placement" :icon="Server">Placement &amp; I/O</TabsTrigger>
      </TabsList>

      <TabsContent value="why" class="space-y-3">
        <p v-if="!why && !whyError" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner label="Reading why" /> Reading why…</p>
        <Notice v-else-if="whyError" tone="error">{{ whyError }}</Notice>
        <template v-else-if="why">
          <p class="text-sm text-foreground">{{ why.summary || 'The node gave no summary.' }}</p>
          <dl class="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
            <dt class="text-muted-foreground">Verdict</dt>
            <dd><Badge :variant="why.verdict === 'cached' ? 'accent' : 'outline'" size="sm">{{ why.verdict === 'cached' ? 'From cache' : why.verdict === 'reran' ? 'Ran again' : 'Ran' }}</Badge></dd>
            <dt class="text-muted-foreground">Deterministic</dt>
            <dd>{{ why.deterministic === null || why.deterministic === undefined ? 'Unknown' : why.deterministic ? 'Yes' : 'No' }}</dd>
            <dt class="text-muted-foreground">Cache key</dt>
            <dd class="hash min-w-0 truncate text-xs" :title="why.cache_key ?? ''">{{ why.cache_key ? truncateMiddle(why.cache_key, 12, 8) : 'None' }}</dd>
          </dl>
          <div v-if="why.changes.length" class="surface overflow-x-auto">
            <table class="data-table">
              <thead><tr><th class="pl-4">Changed</th><th>Before</th><th class="pr-4">Now</th></tr></thead>
              <tbody>
                <tr v-for="change in why.changes" :key="change.field">
                  <td class="pl-4 font-mono text-xs">{{ change.field }}</td>
                  <td class="max-w-0 truncate font-mono text-xs" :title="show(change.before)">{{ show(change.before) }}</td>
                  <td class="max-w-0 truncate pr-4 font-mono text-xs" :title="show(change.after)">{{ show(change.after) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </TabsContent>

      <TabsContent value="logs" class="space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          <OptionToggle v-model="stream" :options="STREAMS" aria-label="Log stream" />
          <Button variant="outline" size="sm" :disabled="logBusy" @click="readLog()">Refresh</Button>
          <label class="flex items-center gap-2 text-xs text-muted-foreground">
            <Switch v-model:checked="following" aria-label="Follow the log" /> Follow
          </label>
          <Button variant="outline" size="sm" class="ml-auto" @click="downloadLog">Download log</Button>
        </div>
        <Notice v-if="logError" tone="error">{{ logError }}</Notice>
        <pre class="scrollbar-thin max-h-[45dvh] overflow-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-xs leading-relaxed" data-log>{{ logText || (logBusy ? 'Reading…' : 'No output yet.') }}</pre>
        <p v-if="logText && !logComplete" class="text-xs text-muted-foreground">More output may follow.</p>
        <dl class="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
          <dt class="text-muted-foreground">CPU time</dt>
          <dd class="tabular-nums">{{ cpu }}</dd>
          <dt class="text-muted-foreground">Peak memory</dt>
          <dd class="tabular-nums">{{ ram }}</dd>
          <dt class="text-muted-foreground">Duration</dt>
          <dd class="tabular-nums">{{ duration || (shown?.started_at ? 'Still running' : 'Not started') }}</dd>
          <dt class="text-muted-foreground">Exit code</dt>
          <dd class="tabular-nums">{{ shown?.exit_code ?? '-' }}</dd>
        </dl>
      </TabsContent>

      <TabsContent value="placement" class="space-y-3">
        <dl class="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
          <dt class="text-muted-foreground">Node</dt>
          <dd><NodeLabel v-if="shown?.node_id" :node-id="shown.node_id" copy /><span v-else class="text-muted-foreground">Not placed yet</span></dd>
          <dt class="text-muted-foreground">Placement</dt>
          <dd>{{ verdict }}</dd>
          <dt class="text-muted-foreground">Moved to the node</dt>
          <dd class="tabular-nums">{{ shown?.cached ? '-' : bytesText(shown?.staged_bytes) }}</dd>
          <dt class="text-muted-foreground">Started</dt>
          <dd class="text-xs tabular-nums">{{ shown?.started_at ? formatDateTime(shown.started_at) : '-' }}</dd>
          <dt class="text-muted-foreground">Attempt</dt>
          <dd class="tabular-nums">{{ shown?.attempt ?? 1 }}</dd>
        </dl>
        <div v-for="side in (['inputs', 'outputs'] as const)" :key="side">
          <h3 class="mb-1 text-sm font-semibold text-foreground">{{ side === 'inputs' ? 'Inputs' : 'Outputs' }}</h3>
          <ul v-if="shown?.[side]?.length" class="divide-y divide-border-subtle rounded-md border border-border text-xs">
            <li v-for="file in filesOf(side)" :key="`${file.name}:${file.key ?? ''}`" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
              <span class="min-w-0 flex-1 truncate font-mono" :title="fileLabel(file)">{{ fileLabel(file) }}</span>
              <span class="shrink-0 tabular-nums text-muted-foreground">{{ bytesText(file.size) }}</span>
              <NodeLabel v-if="file.node_id" :node-id="file.node_id" size="sm" />
            </li>
          </ul>
          <ListPager
            v-if="(shown?.[side]?.length ?? 0) > 10"
            :page="filePages[side].page"
            :page-size="filePages[side].size"
            :total="shown?.[side]?.length ?? 0"
            @update:page="(next: number) => (filePages[side].page = next)"
            @update:page-size="(size: number) => (filePages[side].size = size)"
          />
          <p v-if="!shown?.[side]?.length" class="text-xs text-muted-foreground">{{ side === 'inputs' ? 'No inputs reported.' : 'No outputs reported yet.' }}</p>
        </div>
      </TabsContent>
    </Tabs>
  </DetailDialog>
</template>
