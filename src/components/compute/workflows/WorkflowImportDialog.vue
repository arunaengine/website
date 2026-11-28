<script setup lang="ts">
// Imports a workflow into a group from a Git repository, uploaded files or files already in a
// bucket. Uploaded files are checked by the node before they are saved, and a Git source shows
// the steps the node finds in it; a bucket source is checked when the node reads it.
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { usePagedList } from '@/composables/usePagedList'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { apiErrorMessage } from '@/lib/api'
import {
  checkWorkflowVersion,
  createWorkflow,
  extractTools,
  validateWorkflow,
  WORKFLOW_LANGUAGES,
  type SourceFile,
  type WorkflowDiagnostic,
  type WorkflowLanguage,
  type WorkflowSource,
  type WorkflowVisibility,
} from '@/lib/api/workflows'
import { ENTRYPOINTS } from '@/composables/useWorkflowStudio'
import { Database, FileUp, GitBranch } from '@lucide/vue'

const props = defineProps<{ open: boolean; groupId: string }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'imported', workflowId: string): void }>()

type SourceKind = 'git' | 'upload' | 'objects'
const SOURCES = [
  { value: 'git', label: 'Git URL', icon: GitBranch },
  { value: 'upload', label: 'Upload files', icon: FileUp },
  { value: 'objects', label: 'From dataset', icon: Database },
]
const LANGUAGES = WORKFLOW_LANGUAGES.filter((entry) => entry.value !== 'wir').map((entry) => ({ value: entry.value, label: entry.label }))
const VISIBILITY = [
  { value: 'group', label: 'Group members' },
  { value: 'public', label: 'Everyone in the realm' },
]

const { searchBuckets, sessionEpoch } = useAruna()
const { isLocalNode } = useRealmNodes()
const kind = ref<SourceKind>('git')
const name = ref('')
const language = ref<WorkflowLanguage>('nextflow')
const visibility = ref<WorkflowVisibility>('group')
const gitUrl = ref('')
const gitRevision = ref('')
const gitPath = ref('')
const bucket = ref('')
const prefix = ref('')
const entrypoint = ref('')
const files = ref<SourceFile[]>([])
const readError = ref<string | null>(null)

const checking = ref(false)
const checked = ref<{ ok: boolean; steps: string[]; diagnostics: WorkflowDiagnostic[] } | null>(null)
const checkError = ref<string | null>(null)
const saving = ref(false)
const saveError = ref<string | null>(null)
const afterSave = ref<{ workflowId: string; diagnostics: WorkflowDiagnostic[] } | null>(null)
let generation = 0

watch(() => props.open, (open) => {
  if (!open) return
  generation++
  checked.value = null
  checkError.value = null
  saveError.value = null
  afterSave.value = null
})
// Any change to the source makes the last check stale.
watch([kind, language, gitUrl, gitRevision, gitPath, bucket, prefix, entrypoint, files], () => {
  generation++
  checked.value = null
  checkError.value = null
  checking.value = false
})

async function pickFiles(event: Event) {
  const input = event.target as HTMLInputElement
  readError.value = null
  try {
    const picked = await Promise.all([...(input.files ?? [])].map(async (file) => ({ path: file.webkitRelativePath || file.name, content: await file.text() })))
    files.value = picked
    if (!entrypoint.value || !picked.some((file) => file.path === entrypoint.value)) {
      entrypoint.value = picked.find((file) => file.path.endsWith(ENTRYPOINTS[language.value]))?.path ?? picked[0]?.path ?? ''
    }
    if (!name.value && picked[0]) name.value = picked[0].path.split('/')[0].replace(/\.[^.]+$/, '')
  } catch (cause) {
    readError.value = apiErrorMessage(cause)
  }
}

const source = computed<WorkflowSource | null>(() => {
  if (kind.value === 'git') {
    const url = gitUrl.value.trim()
    return url ? { git: { url, revision: gitRevision.value.trim() || undefined, path: gitPath.value.trim() || undefined, entrypoint: entrypoint.value.trim() || undefined } } : null
  }
  if (kind.value === 'upload') return files.value.length && entrypoint.value ? { upload: { files: files.value, entrypoint: entrypoint.value } } : null
  const name = bucket.value.trim()
  return name ? { objects: { bucket: name, prefix: prefix.value.trim() || undefined, entrypoint: entrypoint.value.trim() || undefined } } : null
})
const needsCheck = computed(() => kind.value !== 'objects')
const ready = computed(() => Boolean(source.value && name.value.trim() && props.groupId) && (!needsCheck.value || checked.value?.ok === true))

async function check() {
  if (!source.value) return
  const id = ++generation
  const epoch = sessionEpoch.value
  checking.value = true
  checkError.value = null
  try {
    const client = await nodeClientReady(null, epoch)
    if (kind.value === 'upload') {
      const answer = await validateWorkflow({ language: language.value, group_id: props.groupId, files: files.value, entrypoint: entrypoint.value }, client)
      if (id !== generation || epoch !== sessionEpoch.value) return
      checked.value = { ok: answer.check.ok, steps: (answer.graph?.nodes ?? []).filter((node) => node.kind === 'step' || node.kind === 'subworkflow').map((node) => node.label), diagnostics: answer.check.diagnostics }
    } else {
      const git = (source.value as { git: { url: string; revision?: string; path?: string } }).git
      const answer = await extractTools({ group_id: props.groupId, source: { git, language: language.value } }, client)
      if (id !== generation || epoch !== sessionEpoch.value) return
      const errors = answer.diagnostics.some((entry) => entry.severity === 'error')
      checked.value = { ok: !errors, steps: answer.tools.map((tool) => tool.title || tool.tool_id), diagnostics: answer.diagnostics }
    }
  } catch (cause) {
    if (id === generation) checkError.value = apiErrorMessage(cause)
  } finally {
    if (id === generation) checking.value = false
  }
}

// The node reads a bucket source only where the bucket is; null is the connected node.
async function bucketHolder(name: string): Promise<string | null> {
  const found = await searchBuckets(name, { limit: 50, groupId: props.groupId }).catch(() => null)
  const hits = (found?.hits ?? []).filter((hit) => hit.bucket === name && hit.group_id === props.groupId)
  return !hits.length || hits.some((hit) => isLocalNode(hit.node_id)) ? null : hits[0].node_id
}

// Sent once; an unknown outcome is shown, never sent again by itself.
async function save() {
  if (!source.value || !ready.value || saving.value) return
  const epoch = sessionEpoch.value
  saving.value = true
  saveError.value = null
  try {
    const holder = 'objects' in source.value ? await bucketHolder(source.value.objects.bucket) : null
    if (epoch !== sessionEpoch.value) return
    const client = await nodeClientReady(holder, epoch)
    const created = await createWorkflow({ group_id: props.groupId, name: name.value.trim(), language: language.value, visibility: visibility.value, ...source.value }, client)
    if (epoch !== sessionEpoch.value) return
    const result = await checkWorkflowVersion(created.workflow_id, created.version, client).catch(() => null)
    if (result && !result.ok) afterSave.value = { workflowId: created.workflow_id, diagnostics: result.diagnostics }
    else emit('imported', created.workflow_id)
  } catch (cause) {
    if (epoch === sessionEpoch.value) saveError.value = apiErrorMessage(cause)
  } finally {
    saving.value = false
  }
}

const steps = computed(() => checked.value?.steps ?? [])
const stepPager = usePagedList(steps)
const where = (entry: WorkflowDiagnostic) => [entry.file, entry.line ? `line ${entry.line}` : ''].filter(Boolean).join(', ')
</script>

<template>
  <DetailDialog :open="open" fit @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <h2 class="text-base font-semibold text-foreground">Import workflow</h2>
      <p class="mt-1 text-xs text-muted-foreground">The node keeps the files and pins the version it read.</p>
    </template>

    <div v-if="afterSave" class="space-y-3">
      <Notice tone="warning" title="Imported with problems">The node found these problems in the saved version.</Notice>
      <ul class="space-y-1 text-xs">
        <li v-for="(entry, index) in afterSave.diagnostics" :key="index" :class="entry.severity === 'error' ? 'text-destructive' : 'text-muted-foreground'">
          {{ entry.message }}<span v-if="where(entry)" class="text-muted-foreground"> ({{ where(entry) }})</span>
        </li>
      </ul>
    </div>

    <div v-else class="space-y-4">
      <OptionToggle v-model="kind" :options="SOURCES" aria-label="Source" />
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="space-y-1 text-xs font-medium text-foreground">Name<Input v-model="name" placeholder="rnaseq" /></label>
        <label class="space-y-1 text-xs font-medium text-foreground">Language<Select v-model="language" :options="LANGUAGES" aria-label="Language" /></label>
        <label class="space-y-1 text-xs font-medium text-foreground">Visible to<Select v-model="visibility" :options="VISIBILITY" aria-label="Visible to" /></label>
      </div>

      <div v-if="kind === 'git'" class="grid gap-3 sm:grid-cols-2">
        <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">Repository URL<Input v-model="gitUrl" placeholder="https://github.com/nf-core/rnaseq" /></label>
        <label class="space-y-1 text-xs font-medium text-foreground">Branch, tag or commit<Input v-model="gitRevision" placeholder="Default branch" /></label>
        <label class="space-y-1 text-xs font-medium text-foreground">Folder<Input v-model="gitPath" placeholder="Repository root" /></label>
        <label class="space-y-1 text-xs font-medium text-foreground">Entry file<Input v-model="entrypoint" :placeholder="ENTRYPOINTS[language]" /></label>
      </div>

      <div v-else-if="kind === 'upload'" class="space-y-3">
        <label class="block space-y-1 text-xs font-medium text-foreground">
          Files
          <input type="file" multiple class="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-1.5 file:text-xs" @change="pickFiles" />
        </label>
        <Notice v-if="readError" tone="error">{{ readError }}</Notice>
        <label v-if="files.length" class="block space-y-1 text-xs font-medium text-foreground">
          Entry file
          <Select v-model="entrypoint" :options="files.map((file) => ({ value: file.path, label: file.path }))" aria-label="Entry file" />
        </label>
      </div>

      <div v-else class="grid gap-3 sm:grid-cols-2">
        <label class="space-y-1 text-xs font-medium text-foreground">Bucket<Input v-model="bucket" placeholder="pipelines" /></label>
        <label class="space-y-1 text-xs font-medium text-foreground">Folder<Input v-model="prefix" placeholder="rnaseq/" /></label>
        <label class="space-y-1 text-xs font-medium text-foreground">Entry file<Input v-model="entrypoint" :placeholder="ENTRYPOINTS[language]" /></label>
        <Notice tone="info" class="sm:col-span-2">The node checks these files when it reads them.</Notice>
      </div>

      <div v-if="needsCheck" class="space-y-2">
        <div class="flex items-center gap-2">
          <Button variant="outline" size="sm" :disabled="!source || checking" @click="check">
            <Spinner v-if="checking" class="size-3.5" /> Check
          </Button>
          <span v-if="checked" class="text-xs" :class="checked.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-destructive'">
            {{ checked.ok ? 'Ready to import' : 'Fix the problems first' }}
          </span>
        </div>
        <Notice v-if="checkError" tone="error">{{ checkError }}</Notice>
        <template v-if="checked">
          <ul v-if="checked.diagnostics.length" class="space-y-1 text-xs">
            <li v-for="(entry, index) in checked.diagnostics" :key="index" :class="entry.severity === 'error' ? 'text-destructive' : 'text-muted-foreground'">
              {{ entry.message }}<span v-if="where(entry)" class="text-muted-foreground"> ({{ where(entry) }})</span>
            </li>
          </ul>
          <div v-if="steps.length" class="surface overflow-hidden">
            <p class="border-b border-border px-3 py-2 text-xs font-medium text-foreground">Steps found</p>
            <ul class="divide-y divide-border text-xs">
              <li v-for="step in stepPager.shown.value" :key="step" class="truncate px-3 py-1.5">{{ step }}</li>
            </ul>
            <ListPager
              v-if="stepPager.paged.value"
              v-model:page="stepPager.page.value"
              v-model:page-size="stepPager.pageSize.value"
              :total="stepPager.total.value"
              class="border-t border-border"
            />
          </div>
        </template>
      </div>
      <Notice v-if="saveError" tone="error">{{ saveError }}</Notice>
    </div>

    <template #footer>
      <div class="flex justify-end gap-2">
        <template v-if="afterSave">
          <Button size="sm" @click="emit('imported', afterSave.workflowId)">Done</Button>
        </template>
        <template v-else>
          <Button variant="outline" size="sm" @click="emit('update:open', false)">Cancel</Button>
          <Button size="sm" :disabled="!ready || saving" @click="save"><Spinner v-if="saving" class="size-3.5" /> Import</Button>
        </template>
      </div>
    </template>
  </DetailDialog>
</template>
