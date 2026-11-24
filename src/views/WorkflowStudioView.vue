<script setup lang="ts">
// The workflow studio: a composed workflow as a graph and as its `.uwe.yaml` text side by side,
// or the code of an imported language with the node's graph preview. Tools come from the
// group's catalog; every check, setting and wire opens in the shared centered modal.
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import DiscardDraftConfirm from '@/components/ui/DiscardDraftConfirm.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import Select from '@/components/ui/Select.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import DiagnosticsStrip from '@/components/compute/workflows/DiagnosticsStrip.vue'
import EdgeInspectorDialog from '@/components/compute/workflows/EdgeInspectorDialog.vue'
import StepConfigDialog from '@/components/compute/workflows/StepConfigDialog.vue'
import ToolExtractDialog from '@/components/compute/workflows/ToolExtractDialog.vue'
import ToolPalette from '@/components/compute/workflows/ToolPalette.vue'
import ToolPaletteDialog from '@/components/compute/workflows/ToolPaletteDialog.vue'
import WorkflowDagCanvas from '@/components/compute/workflows/WorkflowDagCanvas.vue'
import { previewGraph, studioGraph, type CanvasEdge } from '@/components/compute/workflows/nodeData'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { autoLayout, ENTRYPOINTS, useWorkflowStudio, type StudioDiagnostic } from '@/composables/useWorkflowStudio'
import { WORKFLOW_LANGUAGES, type ToolSummary, type WorkflowLanguage } from '@/lib/api/workflows'
import { isOutputNode, type End } from '@/lib/workflows/composedModel'
import { checkConnection, inputSupply, outputSupply, type InputPortDef } from '@/lib/workflows/portCompat'
import { asyncChunkError } from '@/lib/chunk-recovery'
import { Redo2, Undo2, Wrench } from '@lucide/vue'

// CodeMirror loads on its own chunk, only when the code is shown.
const WorkflowCodeEditor = defineAsyncComponent({
  loader: () => import('@/components/compute/workflows/WorkflowCodeEditor.vue'),
  onError: asyncChunkError,
})

const route = useRoute()
const router = useRouter()
const groups = useWorkflowGroups()
const workflowId = () => (typeof route.params.workflowId === 'string' ? route.params.workflowId : null)
const groupId = ref('')
const studio = useWorkflowStudio({ workflowId, groupId })

// A new workflow starts in the active group when the caller may write there.
watch([() => activeGroupId.value, () => groups.writable.value.length], () => {
  if (workflowId() || groupId.value) return
  groupId.value = groups.canWrite(activeGroupId.value) ? activeGroupId.value : groups.writable.value[0]?.group_id ?? ''
}, { immediate: true })

const canWrite = computed(() => {
  const summary = studio.workflow.value
  if (summary) return summary.can_write ?? groups.canWrite(summary.group_id)
  return !workflowId() && groups.writable.value.length > 0
})
const canEdit = computed(() => canWrite.value && studio.editable.value)
const isNew = computed(() => !workflowId())

// ── View mode in the URL ─────────────────────────────────────────────────────

type ViewMode = 'visual' | 'split' | 'code'
const MODES = [
  { value: 'visual', label: 'Visual' },
  { value: 'split', label: 'Split' },
  { value: 'code', label: 'Code' },
]
const mode = computed<ViewMode>(() => (['visual', 'split', 'code'].includes(String(route.query.view)) ? (route.query.view as ViewMode) : 'visual'))
function setMode(next: string) {
  void router.replace({ query: { ...route.query, view: next === 'visual' ? undefined : next } })
}
const showCanvas = computed(() => mode.value !== 'code')
const showCode = computed(() => mode.value !== 'visual')

const LANGUAGES = WORKFLOW_LANGUAGES.filter((entry) => entry.value !== 'wir').map((entry) => ({ value: entry.value, label: entry.label }))
// Code of another language is edited as text, with the node's graph beside it.
function chooseLanguage(value: string) {
  studio.setLanguage(value as WorkflowLanguage)
  if (value !== 'uwe' && mode.value === 'visual') setMode('split')
}
const groupOptions = computed(() => groups.writable.value.map((group) => ({ value: group.group_id, label: group.display_name || group.group_id })))

// ── The graph ────────────────────────────────────────────────────────────────

const previewPositions = computed(() => {
  const graph = studio.serverGraph.value
  return graph ? autoLayout(graph.nodes.map((node) => node.id), graph.edges.map((edge) => ({ from: edge.from.node, to: edge.to.node }))) : {}
})
const graph = computed(() => {
  if (studio.editable.value) return studioGraph(studio.model.value, studio.check.value, studio.positions.value, canEdit.value)
  return studio.serverGraph.value ? previewGraph(studio.serverGraph.value, previewPositions.value) : { nodes: [], edges: [] }
})
const focus = ref<string | null>(null)

function inputPort(to: End): InputPortDef | null {
  return studio.model.value.steps.find((step) => step.id === to.node)?.card?.inputs.find((port) => port.name === to.port) ?? null
}

// While dragging: a wire whose kinds differ is refused before it is drawn.
function accepts(from: End, to: End): boolean {
  if (isOutputNode(to.node)) return !studio.isInputNode(from.node)
  const port = inputPort(to)
  if (!port) return true
  const input = studio.model.value.inputs.find((entry) => entry.id === from.node)
  const card = studio.model.value.steps.find((step) => step.id === from.node)?.card
  const supply = input ? inputSupply(input) : card ? outputSupply(card.outputs, card.inputs, from.port) : null
  return !supply || !checkConnection(supply, port).findings.some((finding) => finding.aspect === 'kind')
}

const wireNotice = ref<{ tone: 'warning' | 'error'; text: string } | null>(null)
const REFUSALS = {
  cycle: 'This wire would make a cycle.',
  'same node': 'A step cannot feed itself.',
  'unknown node': 'That node is gone.',
  'from an output': 'A workflow output has no ports to wire from.',
  'into an input': 'A workflow input takes no wires.',
  'input to output': 'A workflow output publishes a step output, not a workflow input.',
} as const

function connectPorts(from: End, to: End) {
  const refused = studio.connectPorts(from, to)
  if (refused) {
    wireNotice.value = { tone: 'error', text: REFUSALS[refused] }
    return
  }
  const result = studio.check.value.edges.get(`${from.node}/${from.port}->${to.node}/${to.port}`)
  const finding = result?.findings.find((entry) => entry.fit === result.fit)
  if (result?.fit === 'does_not_fit') wireNotice.value = { tone: 'error', text: `This wire does not fit: ${finding?.reason ?? 'the check refuses it'}.` }
  else if (result?.fit === 'unknown') wireNotice.value = { tone: 'warning', text: `This wire is not checked: ${finding?.reason ?? 'the check cannot tell'}.` }
  else wireNotice.value = null
}

// ── Dialogs ──────────────────────────────────────────────────────────────────

const configuring = ref<string | null>(null)
const inspecting = ref<CanvasEdge | null>(null)
const paletteOpen = ref(false)
const extractOpen = ref(false)

function addTool(tool: ToolSummary) {
  const id = studio.addTool(tool)
  focus.value = id
}

function newPortName(base: string, taken: string[]): string {
  let count = 1
  while (taken.includes(count === 1 ? base : `${base}_${count}`)) count++
  return count === 1 ? base : `${base}_${count}`
}

function addInput() {
  studio.addInput(newPortName('input', studio.model.value.inputs.map((input) => input.name)))
}

function addOutput() {
  studio.addOutput(newPortName('output', studio.model.value.outputs.map((output) => output.name)))
}

// ── Code ─────────────────────────────────────────────────────────────────────

const codeFiles = computed(() => (studio.editable.value ? [{ path: ENTRYPOINTS.uwe, content: studio.text.value }] : studio.files.value))
const codeActive = computed(() => (studio.editable.value ? ENTRYPOINTS.uwe : studio.activeFile.value || studio.files.value[0]?.path || ''))
const marks = computed(() => studio.diagnostics.value.filter((entry) => entry.line).map((entry) => ({ file: entry.file, line: entry.line!, severity: entry.severity, message: entry.message })))
const jump = ref<{ file?: string; line: number; at: number } | null>(null)

function codeChanged(path: string, content: string) {
  if (studio.editable.value) studio.setText(content)
  else studio.setFile(path, content)
}

function jumpTo(entry: StudioDiagnostic) {
  if (entry.edge) {
    const edge = graph.value.edges.find((candidate) => candidate.id === entry.edge)
    if (edge) inspecting.value = edge
    return
  }
  if (entry.node) {
    if (!showCanvas.value) setMode('split')
    focus.value = null
    queueMicrotask(() => (focus.value = entry.node!))
    return
  }
  if (entry.line) {
    if (!showCode.value) setMode('split')
    jump.value = { file: entry.file, line: entry.line, at: Date.now() }
  }
}

// ── Saving and leaving ───────────────────────────────────────────────────────

const saveNote = ref<string | null>(null)
async function save() {
  saveNote.value = null
  const id = await studio.save()
  if (!id) return
  saveNote.value = 'Saved as a new version.'
  if (!workflowId()) void router.replace({ name: 'workflow-edit', params: { workflowId: id }, query: route.query })
}

function onKey(event: KeyboardEvent) {
  if (!canEdit.value || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
  const target = event.target as HTMLElement | null
  // The code editor has its own undo.
  if (target?.closest('.cm-editor, input, textarea')) return
  event.preventDefault()
  if (event.shiftKey) studio.redo()
  else studio.undo()
}

const confirmOpen = ref(false)
let pendingLeave: RouteLocationRaw | null = null
let leaving = false
onBeforeRouteLeave((to) => {
  if (leaving || !studio.dirty.value || !canWrite.value) return true
  pendingLeave = to.fullPath
  confirmOpen.value = true
  return false
})
function keepEditing() {
  confirmOpen.value = false
  pendingLeave = null
}
function discard() {
  confirmOpen.value = false
  studio.discardDraft()
  leaving = true
  if (pendingLeave) void router.push(pendingLeave)
}
function warnUnload(event: BeforeUnloadEvent) {
  if (!studio.dirty.value || !canWrite.value) return
  event.preventDefault()
  event.returnValue = ''
}
onMounted(() => {
  if (typeof window === 'undefined') return
  window.addEventListener('beforeunload', warnUnload)
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  if (typeof window === 'undefined') return
  window.removeEventListener('beforeunload', warnUnload)
  window.removeEventListener('keydown', onKey)
})

const title = computed(() => studio.name.value || (isNew.value ? 'New workflow' : 'Workflow'))
const crumbs = computed(() => [{ label: 'Workflows', to: { name: 'compute', query: { tab: 'workflows' } } }, { label: isNew.value ? 'New' : title.value }])
</script>

<template>
  <div class="flex min-h-full flex-col">
    <PageHeader :title="title" :crumbs="crumbs" :docs="{ topic: 'compute-run', section: 'One page, six sections' }">
      <template #actions>
        <div class="flex flex-nowrap items-center gap-2">
          <OptionToggle :model-value="mode" :options="MODES" aria-label="View" @update:model-value="setMode" />
          <template v-if="canEdit">
            <IconButton label="Undo" variant="outline" size="icon-sm" :disabled="!studio.canUndo.value" @click="studio.undo"><Undo2 class="size-4" /></IconButton>
            <IconButton label="Redo" variant="outline" size="icon-sm" :disabled="!studio.canRedo.value" @click="studio.redo"><Redo2 class="size-4" /></IconButton>
          </template>
          <Button variant="outline" size="sm" :disabled="studio.validating.value" @click="studio.validate">
            <Spinner v-if="studio.validating.value" class="size-3.5" /> Check
          </Button>
          <Button v-if="canWrite" size="sm" :disabled="studio.saving.value || !studio.dirty.value || (isNew && !groupId)" @click="save">
            <Spinner v-if="studio.saving.value" class="size-3.5" /> Save version
          </Button>
        </div>
      </template>
    </PageHeader>

    <div class="w-full flex-1 space-y-3 px-4 py-4 sm:px-6">
      <SectionSkeleton v-if="studio.loadState.value === 'loading'" />
      <ErrorPanel v-else-if="studio.loadState.value === 'error'" :message="studio.loadError.value || 'The workflow could not be loaded.'" @retry="studio.reload" />
      <template v-else>
        <Notice v-if="isNew && !canWrite" tone="info" title="Read only">You can read workflows, but no group lets you create one.</Notice>

        <div v-if="canWrite && isNew" class="flex flex-wrap items-end gap-3">
          <label class="space-y-1 text-xs font-medium text-foreground">Name<Input v-model="studio.name.value" class="h-8 w-56 text-xs" /></label>
          <label class="space-y-1 text-xs font-medium text-foreground">Group<Select v-model="groupId" :options="groupOptions" aria-label="Group" class="h-8 w-56 text-xs" /></label>
          <label class="space-y-1 text-xs font-medium text-foreground">
            Language
            <Select :model-value="studio.language.value" :options="LANGUAGES" aria-label="Language" class="h-8 w-48 text-xs" @update:model-value="chooseLanguage" />
          </label>
        </div>

        <Notice v-if="studio.restoredDraft.value" tone="info">Your unsaved changes from this session are back.</Notice>
        <Notice v-if="studio.saveError.value" tone="error" title="Not saved">{{ studio.saveError.value }}</Notice>
        <Notice v-else-if="saveNote && !studio.dirty.value" tone="success">{{ saveNote }}</Notice>
        <Notice v-if="wireNotice" :tone="wireNotice.tone" data-wire-notice>{{ wireNotice.text }}</Notice>
        <Notice v-if="!studio.editable.value && !isNew" tone="info">This code lives in its source. Import a new version to change it.</Notice>

        <div class="flex min-h-0 gap-3">
          <aside v-if="canEdit && showCanvas" class="hidden w-[260px] shrink-0 lg:block" aria-label="Tools">
            <div class="surface h-[62dvh] min-h-[420px] p-2">
              <ToolPalette :group-id="groupId" :editable="canEdit" @add="addTool" @extract="extractOpen = true" />
            </div>
          </aside>

          <div class="min-w-0 flex-1 space-y-2">
            <div v-if="canWrite && showCanvas" class="flex flex-wrap items-center gap-2">
              <Button v-if="canEdit" variant="outline" size="sm" class="lg:hidden" @click="paletteOpen = true"><Wrench class="size-3.5" /> Tools</Button>
              <template v-if="canEdit">
                <Button variant="outline" size="sm" @click="addInput">Add input</Button>
                <Button variant="outline" size="sm" @click="addOutput">Add output</Button>
              </template>
              <Button v-if="!studio.editable.value" variant="outline" size="sm" @click="extractOpen = true">Extract steps</Button>
            </div>
            <div class="grid gap-3" :class="mode === 'split' ? 'lg:grid-cols-2' : ''">
              <WorkflowDagCanvas
                v-if="showCanvas"
                :nodes="graph.nodes"
                :edges="graph.edges"
                :editable="canEdit"
                :accepts="accepts"
                :focus="focus"
                height="62dvh"
                class="min-h-[420px]"
                @connect="connectPorts"
                @configure="(id: string) => (configuring = id)"
                @inspect="(edge: CanvasEdge) => (inspecting = edge)"
                @move="studio.moveNode"
                @layout="studio.layout"
              />
              <div v-if="showCode" class="h-[62dvh] min-h-[420px]">
                <WorkflowCodeEditor
                  :files="codeFiles"
                  :active="codeActive"
                  :read-only="!canWrite || (!studio.editable.value && !isNew)"
                  :multi-file="!studio.editable.value"
                  :marks="marks"
                  :jump="jump"
                  @update:content="codeChanged"
                  @update:active="(path: string) => (studio.activeFile.value = path)"
                  @add-file="studio.addFile"
                />
              </div>
            </div>
            <DiagnosticsStrip
              :diagnostics="studio.diagnostics.value"
              :validating="studio.validating.value"
              :validate-error="studio.validateError.value"
              :checked="Boolean(studio.serverCheck.value)"
              @jump="jumpTo"
            />
          </div>
        </div>
      </template>
    </div>

    <StepConfigDialog
      :open="Boolean(configuring)"
      :model="studio.model.value"
      :node-id="configuring"
      @update:open="(open: boolean) => { if (!open) configuring = null }"
      @apply="studio.apply"
      @remove="studio.removeNode"
    />
    <EdgeInspectorDialog
      :open="Boolean(inspecting)"
      :model="studio.model.value"
      :check="studio.check.value"
      :edge="inspecting"
      :editable="canEdit"
      @update:open="(open: boolean) => { if (!open) inspecting = null }"
      @apply="studio.apply"
    />
    <ToolPaletteDialog v-if="canEdit" v-model:open="paletteOpen" :group-id="groupId" :editable="canEdit" @add="addTool" @extract="extractOpen = true" />
    <ToolExtractDialog
      v-model:open="extractOpen"
      :group-id="groupId || studio.workflow.value?.group_id || ''"
      :can-save="canWrite"
      :can-add="canEdit"
      :files="studio.editable.value ? undefined : studio.files.value"
      :language="studio.language.value"
      @add="addTool"
    />
    <DiscardDraftConfirm :open="confirmOpen" @keep="keepEditing" @discard="discard" />
  </div>
</template>
