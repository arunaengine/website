<script setup lang="ts">
// One workflow: what it is, its versions, whether the chosen version checks, and its graph.
// Run starts it; Edit opens the studio for a composed workflow the caller may write.
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Select from '@/components/ui/Select.vue'
import WorkflowDagCanvas from '@/components/compute/workflows/WorkflowDagCanvas.vue'
import { previewGraph } from '@/components/compute/workflows/nodeData'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { autoLayout } from '@/composables/useWorkflowStudio'
import { apiErrorMessage } from '@/lib/api'
import {
  checkWorkflowVersion,
  getWorkflow,
  getWorkflowGraph,
  languageLabel,
  listWorkflowVersions,
  type WorkflowCheck,
  type WorkflowGraph,
  type WorkflowSummary,
  type WorkflowVersion,
} from '@/lib/api/workflows'
import { formatDateTime } from '@/lib/utils'
import { GitBranch, Play } from '@lucide/vue'

const route = useRoute()
const router = useRouter()
const { sessionEpoch } = useAruna()
const groups = useWorkflowGroups()

const workflowId = computed(() => String(route.params.workflowId ?? ''))
const asked = computed(() => (typeof route.query.version === 'string' ? route.query.version : ''))

const workflow = shallowRef<WorkflowSummary | null>(null)
const versions = shallowRef<WorkflowVersion[]>([])
const check = shallowRef<WorkflowCheck | null>(null)
const graph = shallowRef<WorkflowGraph | null>(null)
const state = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref<string | null>(null)
const graphError = ref<string | null>(null)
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
  graphError.value = null
  check.value = null
  graph.value = null
  try {
    const api = await nodeClientReady(null, epoch, active.signal)
    const [summary, page] = await Promise.all([getWorkflow(target, api, active.signal), listWorkflowVersions(target, { limit: 100 }, api, active.signal)])
    if (!current()) return
    workflow.value = summary
    versions.value = page.items
    state.value = 'ready'
    const chosen = version.value
    if (!chosen) return
    const [checked, shape] = await Promise.all([
      checkWorkflowVersion(target, chosen, api, active.signal).catch(() => null),
      getWorkflowGraph(target, chosen, api, active.signal).catch((cause) => {
        if (current()) graphError.value = apiErrorMessage(cause)
        return null
      }),
    ])
    if (!current() || chosen !== version.value) return
    check.value = checked
    graph.value = shape
  } catch (cause) {
    if (!current() || active.signal.aborted) return
    state.value = 'error'
    error.value = apiErrorMessage(cause)
  }
}
watch([workflowId, asked, sessionEpoch], () => void load(), { immediate: true })
onScopeDispose(() => {
  generation++
  controller?.abort()
})

const canWrite = computed(() => Boolean(workflow.value && (workflow.value.can_write ?? groups.canWrite(workflow.value.group_id))))
const editable = computed(() => canWrite.value && workflow.value?.language === 'uwe')
const groupName = (id: string) => groups.groups.value.find((group) => group.group_id === id)?.display_name ?? id
const versionOptions = computed(() => versions.value.map((entry) => ({ value: entry.version, label: entry.message ? `${entry.version}, ${entry.message}` : entry.version })))
function chooseVersion(next: string) {
  void router.replace({ query: { ...route.query, version: next === workflow.value?.latest_version ? undefined : next } })
}

const canvas = computed(() => {
  const shape = graph.value
  if (!shape) return { nodes: [], edges: [] }
  return previewGraph(shape, autoLayout(shape.nodes.map((node) => node.id), shape.edges.map((edge) => ({ from: edge.from.node, to: edge.to.node }))))
})
const errors = computed(() => check.value?.diagnostics.filter((entry) => entry.severity === 'error') ?? [])
const warnings = computed(() => check.value?.diagnostics.filter((entry) => entry.severity !== 'error') ?? [])
const runRoute = computed(() => ({ name: 'workflow-launch', params: { workflowId: workflowId.value }, query: asked.value ? { version: asked.value } : {} }))
</script>

<template>
  <div>
    <PageHeader :title="workflow?.name ?? 'Workflow'" :crumbs="[{ label: 'Workflows', to: { name: 'compute', query: { tab: 'workflows' } } }, { label: workflow?.name ?? 'Workflow' }]" :docs="{ topic: 'compute-run', section: 'Follow the run' }">
      <template v-if="workflow" #actions>
        <Button v-if="editable" variant="outline" size="sm" as-child>
          <RouterLink :to="{ name: 'workflow-edit', params: { workflowId } }">Edit</RouterLink>
        </Button>
        <Button v-if="canWrite && workflow.language !== 'uwe'" variant="outline" size="sm" as-child>
          <RouterLink :to="{ name: 'workflow-import', query: { into: workflowId } }">Import a newer version</RouterLink>
        </Button>
        <Button v-if="version" size="sm" as-child>
          <RouterLink :to="runRoute"><Play class="size-3.5" /> Run</RouterLink>
        </Button>
      </template>
    </PageHeader>

    <div class="w-full space-y-6 px-4 py-6 sm:px-6">
      <SectionSkeleton v-if="state === 'loading'" />
      <ErrorPanel v-else-if="state === 'error'" :message="error || 'The workflow could not be read.'" @retry="load" />
      <template v-else-if="workflow">
        <section class="surface p-5">
          <dl class="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-center">
            <dt class="text-muted-foreground">Language</dt>
            <dd><Badge variant="outline" size="sm">{{ languageLabel(workflow.language) }}</Badge></dd>
            <dt class="text-muted-foreground">Group</dt>
            <dd>{{ groupName(workflow.group_id) }} <Badge v-if="workflow.visibility === 'public'" variant="sky" size="sm" class="ml-1">Public</Badge></dd>
            <dt class="text-muted-foreground">Version</dt>
            <dd>
              <Select v-if="versionOptions.length > 1" :model-value="version" :options="versionOptions" aria-label="Version" class="h-8 w-full max-w-sm font-mono text-xs" @update:model-value="chooseVersion" />
              <span v-else class="font-mono text-xs">{{ version || '-' }}</span>
            </dd>
            <dt class="text-muted-foreground">Check</dt>
            <dd>
              <span v-if="!check" class="text-xs text-muted-foreground">Not checked</span>
              <Badge v-else-if="check.ok" variant="success" size="sm">Checks</Badge>
              <Badge v-else variant="destructive" size="sm">{{ errors.length }} {{ errors.length === 1 ? 'problem' : 'problems' }}</Badge>
            </dd>
            <dt class="text-muted-foreground">Updated</dt>
            <dd class="text-xs tabular-nums">{{ workflow.updated_at ? formatDateTime(workflow.updated_at) : '-' }}</dd>
            <template v-if="workflow.description">
              <dt class="self-start text-muted-foreground">Description</dt>
              <dd class="whitespace-pre-line">{{ workflow.description }}</dd>
            </template>
          </dl>
          <Notice v-if="errors.length || warnings.length" :tone="errors.length ? 'error' : 'warning'" class="mt-4" :lines="[...errors, ...warnings].map((entry) => (entry.node ? `${entry.node}: ${entry.message}` : entry.message))" />
        </section>

        <section>
          <SectionHeading title="Graph" :icon="GitBranch" />
          <Notice v-if="graphError" tone="warning">The graph could not be read: {{ graphError }}</Notice>
          <p v-if="graph && !graph.complete" class="mb-2 text-xs text-muted-foreground">Some branches or scatters are known only at run time.</p>
          <WorkflowDagCanvas v-if="graph" :nodes="canvas.nodes" :edges="canvas.edges" :editable="false" height="480px" />
        </section>
      </template>
    </div>
  </div>
</template>
