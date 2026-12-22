<script setup lang="ts">
// Choosing the run to compare a run with: the other runs of the same workflow, newest first, as
// the node that holds the run lists them. The older run of the two becomes the first.
import { GitCompare } from '@lucide/vue'
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Pagination from '@/components/ui/Pagination.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { apiErrorMessage } from '@/lib/api'
import { listWorkflowRuns, type WorkflowRun } from '@/lib/api/workflows'
import { runStateLabel } from '@/lib/workflows/runState'
import { formatDateTime, relativeTime, truncateMiddle } from '@/lib/utils'

const props = defineProps<{ open: boolean; run: WorkflowRun; node: string | null }>()
const emit = defineEmits<{ (e: 'update:open', open: boolean): void }>()

const router = useRouter()
const { sessionEpoch } = useAruna()
const PAGE = 10

const runs = ref<WorkflowRun[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const cursors = ref<Array<string | undefined>>([undefined])
const nextCursor = ref<string | null>(null)
let generation = 0
let controller: AbortController | null = null

async function load() {
  controller?.abort()
  const active = new AbortController()
  controller = active
  const id = ++generation
  const epoch = sessionEpoch.value
  const asked = `${props.run.run_id}|${props.node ?? ''}`
  const current = () => id === generation && epoch === sessionEpoch.value && asked === `${props.run.run_id}|${props.node ?? ''}` && props.open
  loading.value = true
  error.value = null
  try {
    const client = await nodeClientReady(props.node, epoch, active.signal)
    const page = await listWorkflowRuns({ workflow_id: props.run.workflow_id, cursor: cursors.value[cursors.value.length - 1], limit: PAGE }, client, active.signal)
    if (!current()) return
    runs.value = page.items.filter((entry) => entry.run_id !== props.run.run_id)
    nextCursor.value = page.next_cursor ?? null
  } catch (cause) {
    if (current() && !active.signal.aborted) error.value = apiErrorMessage(cause)
  } finally {
    if (id === generation) loading.value = false
  }
}

watch(() => [props.open, props.run.run_id, props.node, sessionEpoch.value], () => {
  runs.value = []
  cursors.value = [undefined]
  nextCursor.value = null
  if (props.open) void load()
  else {
    generation++
    controller?.abort()
  }
}, { immediate: true })

function turn(page: number) {
  if (page > cursors.value.length && nextCursor.value) cursors.value = [...cursors.value, nextCursor.value]
  else if (page < cursors.value.length) cursors.value = cursors.value.slice(0, -1)
  else return
  void load()
}

const startOf = (run: WorkflowRun) => (run.created_at ? Date.parse(run.created_at) : NaN)

function choose(other: WorkflowRun) {
  const otherFirst = startOf(other) <= startOf(props.run)
  const [first, second] = otherFirst ? [other, props.run] : [props.run, other]
  const firstNode = otherFirst ? other.node_id ?? props.node : props.node
  const secondNode = otherFirst ? props.node : other.node_id ?? props.node
  emit('update:open', false)
  void router.push({
    name: 'workflow-compare',
    params: { firstId: first.run_id, secondId: second.run_id },
    query: { ...(firstNode ? { firstNode } : {}), ...(secondNode ? { secondNode } : {}) },
  })
}
</script>

<template>
  <DetailDialog :open="open" fit @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <DialogTitle :icon="GitCompare" class="font-sans tracking-normal text-base font-semibold text-foreground">Compare with another run</DialogTitle>
      <DialogDescription class="mt-0.5 text-xs text-muted-foreground">Other runs of <span class="font-mono">{{ run.workflow_name || run.workflow_id }}</span>.</DialogDescription>
    </template>
    <div class="space-y-3">
      <div v-if="loading && !runs.length" class="flex justify-center py-8"><Spinner label="Loading runs" /></div>
      <ErrorPanel v-else-if="error && !runs.length" :message="error" @retry="load" />
      <EmptyState v-else-if="!runs.length && cursors.length === 1" title="No other run of this workflow" />
      <ul v-else class="divide-y divide-border-subtle rounded-md border border-border" aria-label="Runs">
        <li v-for="entry in runs" :key="entry.run_id">
          <button type="button" class="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left hover:bg-foreground/[0.04]" :data-run="entry.run_id" @click="choose(entry)">
            <span class="flex min-w-0 flex-1 gap-1 text-xs"><span class="shrink-0 text-muted-foreground">Run ID</span><span class="font-mono text-foreground" :title="entry.run_id">{{ truncateMiddle(entry.run_id) }}</span></span>
            <span class="shrink-0 text-xs text-muted-foreground">Version {{ entry.version }}</span>
            <span v-if="entry.created_at" class="shrink-0 text-xs text-muted-foreground" :title="formatDateTime(entry.created_at)">{{ relativeTime(entry.created_at) }}</span>
            <NodeLabel v-if="entry.node_id" :node-id="entry.node_id" size="sm" />
            <StatusPill :state="runStateLabel(entry.state)" />
          </button>
        </li>
      </ul>
      <div v-if="cursors.length > 1 || nextCursor" class="flex justify-end">
        <Pagination :page="cursors.length" :has-next="Boolean(nextCursor)" :disabled="loading" @update:page="turn" />
      </div>
    </div>
  </DetailDialog>
</template>
