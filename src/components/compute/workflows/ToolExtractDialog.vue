<script setup lang="ts">
// Extracts the steps of a Nextflow, Snakemake, CWL, WDL, Galaxy or Argo workflow as tools: from a
// saved workflow version, from files, or from a Git repository. Each tool can go onto the
// canvas, and all of them into the group's tool catalog.
import { Wrench } from '@lucide/vue'
import { computed, ref, shallowRef, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { usePagedList } from '@/composables/usePagedList'
import { ENTRYPOINTS } from '@/composables/useWorkflowStudio'
import { apiErrorMessage } from '@/lib/api'
import {
  extractTools,
  languageLabel,
  listWorkflows,
  everyPage,
  listWorkflowVersions,
  WORKFLOW_LANGUAGES,
  type ExtractSource,
  type SourceFile,
  type ToolSummary,
  type WorkflowDiagnostic,
  type WorkflowSummary,
  type WorkflowVersion,
  type WorkflowLanguage,
} from '@/lib/api/workflows'

// `files` starts the dialog on the code open in the studio.
// `canAdd` offers each tool for the canvas, which only an editable composed workflow takes.
const props = defineProps<{ open: boolean; groupId: string; canSave: boolean; canAdd: boolean; files?: SourceFile[]; language?: WorkflowLanguage }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'add', tool: ToolSummary): void; (e: 'saved'): void }>()

const SOURCES = [
  { value: 'workflow', label: 'Saved workflow' },
  { value: 'files', label: 'Files' },
  { value: 'git', label: 'Git URL' },
]
const LANGUAGES = WORKFLOW_LANGUAGES.filter((entry) => entry.value !== 'uwe' && entry.value !== 'wir').map((entry) => ({ value: entry.value, label: entry.label }))

const { sessionEpoch } = useAruna()
const kind = ref<'workflow' | 'files' | 'git'>('workflow')
const language = ref<WorkflowLanguage>('nextflow')
const workflowId = ref('')
const version = ref('')
const gitUrl = ref('')
const gitRevision = ref('')
const files = ref<SourceFile[]>([])
const entrypoint = ref('')
const busy = ref(false)
const error = ref<string | null>(null)
const tools = ref<ToolSummary[]>([])
const diagnostics = ref<WorkflowDiagnostic[]>([])
const extracted = ref(false)
const saving = ref(false)
const saved = ref(false)
const saveError = ref<string | null>(null)
let generation = 0

// The group's saved workflows and the versions of the chosen one, newest first by default.
const choices = shallowRef<WorkflowSummary[] | null>(null)
const versions = shallowRef<WorkflowVersion[]>([])
const listError = ref<string | null>(null)
let listGeneration = 0
async function loadSaved() {
  const id = ++listGeneration
  const epoch = sessionEpoch.value
  choices.value = null
  listError.value = null
  if (!props.groupId) return
  try {
    const client = await nodeClientReady(null, epoch)
    const page = await everyPage((cursor) => listWorkflows({ group_id: props.groupId, limit: 100, cursor }, client))
    if (id !== listGeneration || epoch !== sessionEpoch.value) return
    choices.value = page.items.filter((entry) => entry.group_id === props.groupId)
    if (!choices.value.some((entry) => entry.workflow_id === workflowId.value)) workflowId.value = choices.value[0]?.workflow_id ?? ''
  } catch (cause) {
    if (id === listGeneration) listError.value = apiErrorMessage(cause)
  }
}
watch(workflowId, async (chosen) => {
  const id = ++listGeneration
  versions.value = []
  if (!chosen) return
  const epoch = sessionEpoch.value
  try {
    const client = await nodeClientReady(null, epoch)
    const page = await everyPage((cursor) => listWorkflowVersions(chosen, { limit: 100, cursor }, client))
    if (id !== listGeneration || epoch !== sessionEpoch.value) return
    versions.value = page.items
    const newest = choices.value?.find((entry) => entry.workflow_id === chosen)?.latest_version ?? page.items[0]?.version ?? ''
    if (!page.items.some((entry) => entry.version === version.value)) version.value = newest
  } catch (cause) {
    if (id === listGeneration) listError.value = apiErrorMessage(cause)
  }
})
const workflowOptions = computed(() => (choices.value ?? []).map((entry) => ({ value: entry.workflow_id, label: entry.name })))
const versionOptions = computed(() => {
  const newest = choices.value?.find((entry) => entry.workflow_id === workflowId.value)?.latest_version
  return versions.value.map((entry) => ({ value: entry.version, label: `Version ${entry.version}${entry.version === newest ? ', newest' : ''}` }))
})

watch(() => props.open, (open) => {
  if (!open) return
  if (props.files?.length && props.language && props.language !== 'uwe') {
    kind.value = 'files'
    language.value = props.language
    files.value = props.files
    entrypoint.value = props.files[0].path
  }
  generation++
  tools.value = []
  diagnostics.value = []
  extracted.value = false
  saved.value = false
  error.value = null
  saveError.value = null
  void loadSaved()
})
watch([kind, language, workflowId, version, gitUrl, gitRevision, files, entrypoint], () => {
  generation++
  extracted.value = false
  saved.value = false
})

async function pickFiles(event: Event) {
  const input = event.target as HTMLInputElement
  files.value = await Promise.all([...(input.files ?? [])].map(async (file) => ({ path: file.webkitRelativePath || file.name, content: await file.text() })))
  entrypoint.value = files.value.find((file) => file.path.endsWith(ENTRYPOINTS[language.value]))?.path ?? files.value[0]?.path ?? ''
}

const source = computed<ExtractSource | null>(() => {
  if (kind.value === 'workflow') return workflowId.value.trim() && version.value.trim() ? { workflow: { workflow_id: workflowId.value.trim(), version: version.value.trim() } } : null
  if (kind.value === 'files') return files.value.length && entrypoint.value ? { files: files.value, entrypoint: entrypoint.value, language: language.value } : null
  return gitUrl.value.trim() ? { git: { url: gitUrl.value.trim(), revision: gitRevision.value.trim() || undefined }, language: language.value } : null
})

async function extract() {
  if (!source.value || !props.groupId) return
  const id = ++generation
  const epoch = sessionEpoch.value
  busy.value = true
  error.value = null
  try {
    const answer = await extractTools({ group_id: props.groupId, source: source.value }, await nodeClientReady(null, epoch))
    if (id !== generation || epoch !== sessionEpoch.value) return
    tools.value = answer.tools
    diagnostics.value = answer.diagnostics
    extracted.value = true
  } catch (cause) {
    if (id === generation) error.value = apiErrorMessage(cause)
  } finally {
    if (id === generation) busy.value = false
  }
}

// Sent once; a failure is shown and never sent again by itself.
async function saveAll() {
  if (!source.value || saving.value || saved.value) return
  const epoch = sessionEpoch.value
  saving.value = true
  saveError.value = null
  try {
    await extractTools({ group_id: props.groupId, source: source.value, save: true }, await nodeClientReady(null, epoch))
    if (epoch !== sessionEpoch.value) return
    saved.value = true
    emit('saved')
  } catch (cause) {
    saveError.value = apiErrorMessage(cause)
  } finally {
    saving.value = false
  }
}

const pager = usePagedList(tools)
</script>

<template>
  <DetailDialog :open="open" fit @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <DialogTitle :icon="Wrench" class="font-sans tracking-normal text-base font-semibold text-foreground">Extract steps as tools</DialogTitle>
      <DialogDescription class="mt-1 text-xs text-muted-foreground">Each step of the workflow becomes a tool with typed ports.</DialogDescription>
    </template>

    <div class="space-y-4">
      <OptionToggle v-model="kind" :options="SOURCES" aria-label="Source" />
      <template v-if="kind === 'workflow'">
        <Notice v-if="listError" tone="error">{{ listError }}</Notice>
        <p v-else-if="choices === null" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner class="size-3.5" /> Reading the saved workflows</p>
        <p v-else-if="!choices.length" class="text-xs text-muted-foreground">This group has no saved workflows yet.</p>
        <div v-else class="grid gap-3 sm:grid-cols-2">
          <label class="space-y-1 text-xs font-medium text-foreground">Workflow<SearchableSelect v-model="workflowId" :options="workflowOptions" aria-label="Workflow" /></label>
          <label class="space-y-1 text-xs font-medium text-foreground">Version<SearchableSelect v-model="version" :options="versionOptions" aria-label="Version" /></label>
        </div>
      </template>
      <div v-else class="grid gap-3 sm:grid-cols-2">
        <label class="space-y-1 text-xs font-medium text-foreground">Language<Select v-model="language" :options="LANGUAGES" aria-label="Language" /></label>
        <template v-if="kind === 'git'">
          <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">Repository URL<Input v-model="gitUrl" placeholder="https://github.com/nf-core/modules" /></label>
          <label class="space-y-1 text-xs font-medium text-foreground">Branch, tag or commit<Input v-model="gitRevision" placeholder="Default branch" /></label>
        </template>
        <template v-else>
          <label class="space-y-1 text-xs font-medium text-foreground">
            Files
            <input type="file" multiple class="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-1.5 file:text-xs" @change="pickFiles" />
          </label>
          <label v-if="files.length" class="space-y-1 text-xs font-medium text-foreground">
            Entry file
            <SearchableSelect v-model="entrypoint" :options="files.map((file) => ({ value: file.path, label: file.path }))" aria-label="Entry file" />
          </label>
        </template>
      </div>
      <Button v-if="kind !== 'workflow' || choices?.length" variant="outline" size="sm" :disabled="!source || busy" @click="extract"><Spinner v-if="busy" class="size-3.5" /> Extract</Button>
      <Notice v-if="error" tone="error">{{ error }}</Notice>

      <template v-if="extracted">
        <ul v-if="diagnostics.length" class="space-y-1 text-xs">
          <li v-for="(entry, index) in diagnostics" :key="index" :class="entry.severity === 'error' ? 'text-destructive' : 'text-muted-foreground'">{{ entry.message }}</li>
        </ul>
        <p v-if="!tools.length" class="text-xs text-muted-foreground">No steps were found.</p>
        <div v-else class="surface overflow-hidden">
          <ul class="divide-y divide-border-subtle" aria-label="Extracted tools">
            <li v-for="tool in pager.shown.value" :key="`${tool.tool_id}@${tool.version}`" class="flex items-center gap-2 px-3 py-2">
              <div class="min-w-0 flex-1">
                <p class="truncate text-xs font-medium text-foreground">{{ tool.title }}</p>
                <p class="truncate font-mono text-[11px] text-muted-foreground">{{ tool.tool_id }}@{{ tool.version }}</p>
              </div>
              <span v-if="tool.language" class="text-xs font-normal text-muted-foreground">{{ languageLabel(tool.language) }}</span>
              <Button v-if="canAdd" variant="outline" size="sm" class="h-7 px-2 text-xs" @click="emit('add', tool)">Add to canvas</Button>
            </li>
          </ul>
          <ListPager v-if="pager.paged.value" v-model:page="pager.page.value" v-model:page-size="pager.pageSize.value" :total="pager.total.value" class="border-t border-border-subtle" />
        </div>
        <Notice v-if="saveError" tone="error">{{ saveError }}</Notice>
        <Notice v-if="saved" tone="success">The tools are in the group's catalog.</Notice>
      </template>
    </div>

    <template #footer>
      <div class="flex justify-end gap-2">
        <Button variant="outline" size="sm" @click="emit('update:open', false)">Close</Button>
        <Button v-if="canSave && extracted && tools.length && !saved" size="sm" :disabled="saving" @click="saveAll">
          <Spinner v-if="saving" class="size-3.5" /> Save to group catalog
        </Button>
      </div>
    </template>
  </DetailDialog>
</template>
