<script setup lang="ts">
// Imports a workflow into the header group, or with ?into= a new version of one: where it comes from,
// the node's check, then the name or the message. A public GitHub repository (and so nf-core) is read
// here file by file and sent as uploaded files.
import { computed, KeepAlive, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import BucketChooser from '@/components/compute/workflows/BucketChooser.vue'
import ImportOutcome, { type ImportDone } from '@/components/compute/workflows/ImportOutcome.vue'
import NfcorePicker from '@/components/compute/workflows/NfcorePicker.vue'
import ReleasePicker from '@/components/compute/workflows/ReleasePicker.vue'
import UploadedFiles from '@/components/compute/workflows/UploadedFiles.vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DetailList from '@/components/ui/DetailList.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import ExternalLink from '@/components/ui/ExternalLink.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import Progress from '@/components/ui/Progress.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Textarea from '@/components/ui/Textarea.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import { featureAnswer, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { activeGroupId } from '@/composables/useGroupSelection'
import { usePagedList } from '@/composables/usePagedList'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { ENTRYPOINTS } from '@/composables/useWorkflowStudio'
import { ApiError, apiErrorMessage } from '@/lib/api'
import {
  checkWorkflowVersion,
  createWorkflow,
  createWorkflowVersion,
  getWorkflow,
  languageLabel,
  validateWorkflow,
  WORKFLOW_LANGUAGES,
  type SourceFile,
  type WorkflowDiagnostic,
  type WorkflowLanguage,
  type WorkflowCreated,
  type WorkflowSource,
  type WorkflowSummary,
  type WorkflowVisibility,
} from '@/lib/api/workflows'
import { fetchFiles, listFiles, MAX_SOURCE_BYTES, readAddress, type Pipeline, type Repository } from '@/lib/workflows/github'
import { findEntry, languageOf, readableName, type PickedFiles } from '@/lib/workflows/importFiles'
import { formatCount } from '@/lib/formatCount'
import { errorMessage, formatBytes } from '@/lib/utils'
import { CheckCheck, Database, FileCode, FileUp, GitBranch, Library, Package, ShieldCheck } from '@lucide/vue'

type SourceKind = 'nfcore' | 'workflowhub' | 'git' | 'files' | 'bucket'
const SOURCES = [
  { value: 'nfcore', label: 'nf-core', icon: Package },
  { value: 'workflowhub', label: 'WorkflowHub', icon: Library },
  { value: 'git', label: 'Git URL', icon: GitBranch },
  { value: 'files', label: 'Upload files', icon: FileUp },
  { value: 'bucket', label: 'From a bucket', icon: Database },
]
const LANGUAGES = WORKFLOW_LANGUAGES.filter((entry) => entry.value !== 'wir').map((entry) => ({ value: entry.value, label: entry.label }))
const FOUND_LANGUAGE = [{ value: '', label: 'Find it from the files' }, ...LANGUAGES]
const VISIBILITY = [
  { value: 'group', label: 'Group members' },
  { value: 'public', label: 'Everyone in the realm' },
]

const route = useRoute()
const { sessionEpoch, myGroups } = useAruna()
const { isLocalNode } = useRealmNodes()
const groups = useWorkflowGroups()
const groupId = computed(() => activeGroupId.value ?? '')
const groupName = computed(() => myGroups.value.find((group) => group.id === groupId.value)?.name ?? 'this group')

// Off for the group or node: say so and offer nothing. Unknown is not off; the node decides.
watch(groupId, (id) => void (id && loadFeatures(id)), { immediate: true })
const off = computed(() => {
  const state = featureAnswer(groupId.value)?.features?.workflows
  if (state?.state !== 'off') return null
  const where = state.reason === 'group' ? ` for ${groupName.value}` : state.reason === 'node' ? ' on this node' : ' in this realm'
  return `Workflows are turned off${where}. Nothing can be imported or started.`
})
const canCreate = computed(() => groups.canWrite(groupId.value))
const mayImport = computed(() => Boolean(groupId.value) && canCreate.value && !off.value)

// ---- ?into=<id>: a new version of a workflow the caller may write, read from the connected node. ----
const intoId = typeof route.query.into === 'string' ? route.query.into : ''
const target = ref<WorkflowSummary | null>(null)
const targetState = ref<'none' | 'loading' | 'ready' | 'missing' | 'failed'>(intoId ? 'loading' : 'none')
const targetError = ref('')
async function loadTarget() {
  if (!intoId) return
  const epoch = sessionEpoch.value
  targetState.value = 'loading'
  try {
    const found = await getWorkflow(intoId, await nodeClientReady(null, epoch))
    if (epoch !== sessionEpoch.value) return
    target.value = found
    targetState.value = 'ready'
  } catch (cause) {
    if (epoch !== sessionEpoch.value) return
    targetState.value = cause instanceof ApiError && cause.status === 404 ? 'missing' : 'failed'
    targetError.value = apiErrorMessage(cause)
  }
}
watch(sessionEpoch, () => void loadTarget(), { immediate: true })
// A workflow that cannot take a version here says why, and the page imports a new workflow instead.
const intoNote = computed(() => {
  const found = target.value
  if (!canCreate.value) return null
  if (targetState.value === 'missing') return `That workflow is not among the workflows of ${groupName.value}. This imports a new workflow.`
  if (targetState.value !== 'ready' || !found) return null
  if (!(found.can_write ?? groups.canWrite(found.group_id))) return `You may not add versions to ${found.name}. This imports a new workflow.`
  if (found.group_id !== groupId.value) return `${found.name} is not among the workflows of ${groupName.value}. This imports a new workflow.`
  if (found.language === 'uwe') return `${found.name} is built in the Studio. Change it there. This imports a new workflow.`
  return null
})
const into = computed(() => (targetState.value === 'ready' && !intoNote.value ? target.value : null))
const nextVersion = computed(() => {
  const count = into.value?.version_count ?? Number(into.value?.latest_version)
  return Number.isInteger(count) ? String(count + 1) : null
})

// ---- Where it comes from. ?source= and ?url= open a source filled in. ----
const asked = String(route.query.source ?? '')
const kind = ref<SourceKind>(SOURCES.some((source) => source.value === asked) ? (asked as SourceKind) : 'nfcore')
const askedUrl = typeof route.query.url === 'string' ? route.query.url : ''
const askedPipeline = /^(?:https:\/\/github\.com\/)?nf-core\/([A-Za-z0-9_.-]+)$/.exec(askedUrl)?.[1]
const pipeline = ref<Pipeline | null>(kind.value === 'nfcore' && askedPipeline ? { name: `nf-core/${askedPipeline}`, repo: askedPipeline, description: '', license: null, branch: '' } : null)
const nfRevision = ref('')
// An nf-core pipeline imported here is named after it; its new version starts at that pipeline.
watch(into, (found) => {
  const repo = /^nf-core\/([A-Za-z0-9_.-]+)$/.exec(found?.name ?? '')?.[1]
  if (repo && !asked && !pipeline.value) pipeline.value = { name: found!.name, repo, description: '', license: null, branch: '' }
})
const git = ref({ url: kind.value === 'git' ? askedUrl : '', revision: '', folder: '', entry: '', language: '' })
// The releases of a typed address are read once typing pauses, or at once when Check comes first.
const gitRead = ref<Repository | null>(null)
let typing: ReturnType<typeof setTimeout> | undefined
function readTyped() {
  clearTimeout(typing)
  const found = readAddress(git.value.url)
  gitRead.value = found && 'owner' in found ? { owner: found.owner, repo: found.repo } : null
}
readTyped()
watch(() => git.value.url, () => {
  clearTimeout(typing)
  typing = setTimeout(readTyped, 600)
})
onBeforeUnmount(() => clearTimeout(typing))
const sameRepository = (left: Repository | null, right: Repository | null) => left?.owner === right?.owner && left?.repo === right?.repo
const upload = ref<PickedFiles | null>(null)
const bucket = ref<{ bucket: string; nodeId: string } | null>(null)
const bucketSettings = ref({ prefix: '', entry: '', language: '' })
const choosingBucket = ref(false)

const address = computed(() => readAddress(git.value.url))
// The repository the portal reads itself, or null when the source is no GitHub repository.
const repository = computed<Repository | null>(() => {
  if (kind.value === 'nfcore') return pipeline.value ? { owner: 'nf-core', repo: pipeline.value.repo } : null
  if (kind.value !== 'git' || !address.value || !('owner' in address.value)) return null
  return { owner: address.value.owner, repo: address.value.repo }
})
const otherHost = computed(() => (kind.value === 'git' && address.value && !('owner' in address.value) ? address.value.host : null))

const uploadBytes = computed(() => (upload.value?.files ?? []).reduce((sum, file) => sum + file.size, 0))

// ---- The node's check. GitHub sources are read here first: the file list, then each file. ----
interface Checked {
  ok: boolean
  language: WorkflowLanguage
  entry: string
  steps: string[]
  diagnostics: WorkflowDiagnostic[]
  files: SourceFile[]
  commit: string | null
}
type Reading = { phase: 'listing' } | { phase: 'fetching'; done: number; total: number; bytes: number } | { phase: 'checking' }
const reading = ref<Reading | null>(null)
const checked = ref<Checked | null>(null)
const checkError = ref<string | null>(null)
let generation = 0
let controller: AbortController | null = null

function stale() {
  generation++
  controller?.abort()
  controller = null
  reading.value = null
  checked.value = null
  checkError.value = null
}
watch([kind, pipeline, nfRevision, git, upload, bucket, bucketSettings, groupId, sessionEpoch], stale, { deep: true })
onBeforeUnmount(stale)

const readyToCheck = computed(() => {
  if (kind.value === 'nfcore' || kind.value === 'git') return Boolean(repository.value)
  return kind.value === 'files' && Boolean(upload.value?.files.length)
})

// A check asked while the releases are read runs once they are in, for the release then chosen.
const releasesReading = ref(false)
let checkAsked = false
watch(releasesReading, (running) => {
  if (running || !checkAsked) return
  checkAsked = false
  void check()
})
watch(kind, () => {
  checkAsked = false
  releasesReading.value = false
})

async function check() {
  if (!readyToCheck.value || !mayImport.value) return
  if (kind.value === 'git' && !sameRepository(gitRead.value, repository.value)) {
    checkAsked = true
    readTyped()
    return
  }
  if (releasesReading.value) {
    checkAsked = true
    return
  }
  stale()
  const id = generation
  const epoch = sessionEpoch.value
  const group = groupId.value
  const own = (controller = new AbortController())
  const current = () => id === generation && epoch === sessionEpoch.value && group === groupId.value
  try {
    let files: SourceFile[]
    let entry: string
    let wanted: string
    let commit: string | null = null
    const where = repository.value
    if (where) {
      const revision = kind.value === 'nfcore' ? nfRevision.value : git.value.revision
      const folder = kind.value === 'git' ? git.value.folder : ''
      reading.value = { phase: 'listing' }
      const list = await listFiles(where, revision, folder, fetch, own.signal)
      if (!current()) return
      const found = findEntry(list.files.map((file) => file.path), kind.value === 'git' ? git.value.entry.trim() : '')
      if (!found) {
        checkError.value = kind.value === 'git' && git.value.entry.trim() ? `The entry file ${git.value.entry.trim()} is not in the repository.` : 'No workflow file was found at the top of the repository. Name the entry file under More settings.'
        reading.value = null
        return
      }
      entry = found
      checkError.value = otherLanguage(entry)
      if (checkError.value) {
        reading.value = null
        return
      }
      wanted = (kind.value === 'git' && git.value.language) || languageOf(entry) || ''
      commit = list.commit
      reading.value = { phase: 'fetching', done: 0, total: list.files.length, bytes: list.bytes }
      files = await fetchFiles(where, list, folder, (done) => current() && reading.value?.phase === 'fetching' && (reading.value = { ...reading.value, done }), fetch, own.signal)
      if (!current()) return
    } else {
      const picked = upload.value!
      if (uploadBytes.value > MAX_SOURCE_BYTES) {
        checkError.value = `These files hold ${formatBytes(uploadBytes.value)}. The node takes at most ${formatBytes(MAX_SOURCE_BYTES)} of workflow files.`
        return
      }
      files = picked.files.map(({ path, content }) => ({ path, content }))
      entry = picked.entry
      wanted = picked.language
    }
    if (into.value) {
      checkError.value = otherLanguage(entry)
      if (checkError.value) return
      wanted = into.value.language
    }
    if (!wanted) {
      checkError.value = `The name ${entry} names no language. Choose the language.`
      reading.value = null
      return
    }
    const language = wanted as WorkflowLanguage
    reading.value = { phase: 'checking' }
    const client = await nodeClientReady(null, epoch)
    const answer = await validateWorkflow({ language, group_id: group, files, entrypoint: entry }, client, own.signal)
    if (!current()) return
    const steps = (answer.graph?.nodes ?? []).filter((node) => node.kind === 'step' || node.kind === 'subworkflow').map((node) => node.label)
    checked.value = { ok: answer.check.ok, language, entry, steps, diagnostics: answer.check.diagnostics, files, commit }
    reading.value = null
    fillName()
    fillMessage()
  } catch (cause) {
    if (!current() || own.signal.aborted) return
    reading.value = null
    checkError.value = cause instanceof ApiError && cause.status === 413 ? TOO_LARGE : errorMessage(cause)
  }
}
// A new version keeps the workflow's language; an entry file named for another is refused here.
function otherLanguage(entry: string): string | null {
  const fixed = into.value?.language
  const named = languageOf(entry)
  if (!fixed || !named || named === fixed) return null
  return `${into.value!.name} is a ${languageLabel(fixed)} workflow. A new version must be one too, and this source holds a ${languageLabel(named)} workflow.`
}
const TOO_LARGE = 'The node takes fewer bytes in one request than these files hold. Its operator sets this limit. Upload the files to a bucket and import them from there.'

function cancelReading() {
  stale()
}
const steps = computed(() => checked.value?.steps ?? [])
const stepPager = usePagedList(steps)
const where = (entry: WorkflowDiagnostic) => [entry.file, entry.line ? `line ${entry.line}` : ''].filter(Boolean).join(', ')

// ---- Name and who may see it, asked last; filled from the source until the person types. ----
const name = ref('')
const description = ref('')
const named = ref(false)
const visibility = ref<WorkflowVisibility>('group')
function fillName() {
  if (named.value) return
  if (kind.value === 'nfcore' && pipeline.value) {
    name.value = pipeline.value.name
    description.value = pipeline.value.description
  } else if (kind.value === 'git' && repository.value) name.value = readableName(repository.value.repo)
  else if (kind.value === 'files' && upload.value) name.value = readableName(upload.value.entry) || readableName(upload.value.entry.split('/')[0] ?? '')
  else if (kind.value === 'bucket' && bucket.value) name.value = readableName(bucketSettings.value.entry) || readableName(bucketSettings.value.prefix) || readableName(bucket.value.bucket)
}
watch([kind, pipeline, upload, bucket, bucketSettings], () => {
  if (named.value) return
  name.value = ''
  description.value = ''
  fillName()
}, { deep: true })
// The message of a new version, filled from the source until the person types.
const message = ref('')
const messageTyped = ref(false)
function fillMessage() {
  if (messageTyped.value) return
  const revision = kind.value === 'nfcore' ? nfRevision.value : git.value.revision
  if (kind.value === 'nfcore') message.value = revision ? `Imported from release ${revision}` : 'Imported from the default branch'
  else if (repository.value) message.value = `Imported from github.com/${repository.value.owner}/${repository.value.repo}${revision ? ` at ${revision}` : ''}`
  else if (kind.value === 'bucket' && bucket.value) message.value = `Imported from ${bucket.value.bucket}/${bucketSettings.value.prefix.trim()}`
  else message.value = 'Imported from files'
}
watch([kind, pipeline, nfRevision, git, bucket, bucketSettings], fillMessage, { deep: true, immediate: true })
function typeMessage(value: string) {
  message.value = value
  messageTyped.value = true
}
function typeName(value: string) {
  name.value = value
  named.value = true
}

// ---- Import: sent once. An answer that does not come is unknown and never sent again by itself. ----
const ready = computed(() => mayImport.value && Boolean(into.value || name.value.trim()) && (kind.value === 'bucket' ? Boolean(bucket.value) : checked.value?.ok === true))
const saving = ref(false)
const saveError = ref<string | null>(null)
const done = ref<ImportDone | null>(null)
const lost = ref<{ name: string; workflowId: string | null } | null>(null)

function sourceBody(): { source: WorkflowSource; language?: WorkflowLanguage; holder: string | null } | null {
  if (kind.value === 'bucket') {
    if (!bucket.value) return null
    const settings = bucketSettings.value
    const holder = isLocalNode(bucket.value.nodeId) ? null : bucket.value.nodeId
    const source = { objects: { bucket: bucket.value.bucket, prefix: settings.prefix.trim() || undefined, entrypoint: settings.entry.trim() || undefined } }
    return { source, language: (settings.language || undefined) as WorkflowLanguage | undefined, holder }
  }
  const result = checked.value
  return result ? { source: { upload: { files: result.files, entrypoint: result.entry } }, language: result.language, holder: null } : null
}

function fromText(): { from: string; link: string | null } {
  const result = checked.value
  const short = result?.commit ? `, commit ${result.commit.slice(0, 12)}` : ''
  if (repository.value) return { from: `github.com/${repository.value.owner}/${repository.value.repo}${short}`, link: `https://github.com/${repository.value.owner}/${repository.value.repo}` }
  if (kind.value === 'bucket' && bucket.value) return { from: `${bucket.value.bucket}/${bucketSettings.value.prefix.trim()}`, link: null }
  return { from: 'Uploaded files', link: null }
}

async function save() {
  const body = sourceBody()
  if (!body || !ready.value || saving.value) return
  const epoch = sessionEpoch.value
  const group = groupId.value
  const target = into.value
  const title = target ? target.name : name.value.trim()
  saving.value = true
  saveError.value = null
  try {
    const client = await nodeClientReady(body.holder, epoch)
    if (epoch !== sessionEpoch.value || group !== groupId.value) return
    let created: WorkflowCreated
    try {
      created = target
        ? await createWorkflowVersion(target.workflow_id, { ...body.source, message: message.value.trim() || undefined }, client)
        : await createWorkflow({ group_id: group, name: title, description: description.value.trim() || undefined, language: body.language, visibility: visibility.value, ...body.source }, client)
    } catch (cause) {
      if (epoch !== sessionEpoch.value) return
      // An answer of the node is final; no answer, or a gateway's, leaves the outcome open.
      if (cause instanceof ApiError && cause.status !== 502 && cause.status !== 504) saveError.value = cause.status === 413 ? TOO_LARGE : apiErrorMessage(cause)
      else lost.value = { name: title, workflowId: target?.workflow_id ?? null }
      return
    }
    if (epoch !== sessionEpoch.value) return
    const result = await checkWorkflowVersion(created.workflow_id, created.version, client).catch(() => null)
    const language = target?.language ?? body.language ?? checked.value?.language
    done.value = { workflowId: created.workflow_id, version: target ? created.version : null, name: title, visibility: visibility.value, language: language ? languageLabel(language) : 'Found by the node', ...fromText(), steps: checked.value?.steps.length ?? null, problems: result && !result.ok ? result.diagnostics : [] }
  } finally {
    saving.value = false
  }
}

function again() {
  if (into.value) void loadTarget()
  done.value = null
  lost.value = null
  named.value = false
  messageTyped.value = false
  name.value = ''
  description.value = ''
  stale()
  fillName()
  fillMessage()
}

const backToList = { name: 'compute', query: { tab: 'workflows' } }
const backTo = computed(() => (into.value ? { name: 'workflow-detail', params: { workflowId: into.value.workflow_id } } : backToList))
const crumbs = computed(() => (into.value ? [{ label: 'Workflows', to: backToList }, { label: into.value.name, to: backTo.value }, { label: 'New version' }] : [{ label: 'Workflows', to: backToList }, { label: 'Import' }]))
const intoDetails = computed(() => [
  { label: 'Workflow', value: into.value?.name ?? '' },
  ...(nextVersion.value ? [{ label: 'New version', value: `Version ${nextVersion.value}` }] : []),
  { label: 'Name, visibility, description', value: 'Stay as they are' },
])
</script>

<template>
  <div>
    <PageHeader
      :title="into ? 'Import a new version' : 'Import a workflow'"
      :description="into ? `${nextVersion ? `Version ${nextVersion} of ` : 'A new version of '}${into.name}, from its source. The node checks it before anything is stored.` : 'From nf-core, a Git repository or files. The node checks it before anything is stored.'"
      :crumbs="crumbs"
      :docs="{ topic: 'compute-run' }"
    />

    <div class="w-full space-y-6 px-4 py-6 sm:px-6">
      <Notice v-if="!groupId" tone="info" title="No group chosen">Choose a group in the top bar to import a workflow into it.</Notice>
      <Notice v-else-if="off" tone="warning">{{ off }}</Notice>
      <Notice v-else-if="!canCreate" tone="warning">You need write access in {{ groupName }} to import workflows.</Notice>

      <Notice v-if="intoNote" tone="warning" data-into-note>{{ intoNote }}</Notice>

      <SectionSkeleton v-if="targetState === 'loading'" />
      <ErrorPanel v-else-if="targetState === 'failed'" :message="targetError || 'The workflow could not be read.'" @retry="loadTarget" />
      <ImportOutcome v-else-if="lost || done" :done="done" :lost="lost" :group-name="groupName" @again="again" />

      <template v-else>
        <section class="space-y-3">
          <SectionHeading title="Where it comes from" :icon="FileCode" />
          <div class="surface space-y-4 p-5">
            <OptionToggle v-model="kind" :options="SOURCES" aria-label="Source" class="flex-wrap" />

            <div v-if="kind === 'nfcore'" class="space-y-3">
              <div>
                <h3 class="text-sm font-semibold text-foreground">nf-core pipelines</h3>
                <p class="mt-0.5 text-xs text-muted-foreground">Community pipelines in Nextflow, read from GitHub. Choose one, then the release to take.</p>
              </div>
              <KeepAlive>
                <NfcorePicker v-if="mayImport" :picked="pipeline?.name ?? ''" @pick="(next: Pipeline) => (pipeline = next)" />
              </KeepAlive>
              <div v-if="pipeline" class="grid gap-3 sm:grid-cols-2">
                <ReleasePicker v-if="mayImport" v-model="nfRevision" :repository="repository" :label="`Release of ${pipeline.name}`" @reading="(running: boolean) => (releasesReading = running)" />
                <div class="space-y-1 text-xs">
                  <span class="font-medium text-foreground">Repository</span>
                  <ExternalLink :href="`https://github.com/${pipeline.name}`" :label="`github.com/${pipeline.name}`" :show-icon="false" class="block text-sm" />
                </div>
              </div>
            </div>

            <div v-else-if="kind === 'workflowhub'" class="space-y-2">
              <h3 class="text-sm font-semibold text-foreground">WorkflowHub</h3>
              <Notice tone="info" data-needs-node>WorkflowHub cannot be read from the portal, and this node does not fetch from it yet. Download the workflow's files on WorkflowHub and choose Upload files.</Notice>
            </div>

            <div v-else-if="kind === 'git'" class="space-y-3">
              <div>
                <h3 class="text-sm font-semibold text-foreground">Git repository</h3>
                <p class="mt-0.5 text-xs text-muted-foreground">A public GitHub repository. The portal reads it file by file when you check, and the check shows the commit it read.</p>
              </div>
              <div class="grid gap-3 sm:grid-cols-2">
                <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">Repository URL<Input v-model="git.url" placeholder="https://github.com/nf-core/rnaseq" class="font-mono" /></label>
                <ReleasePicker v-if="mayImport && repository" v-model="git.revision" :repository="gitRead" label="Release" @reading="(running: boolean) => (releasesReading = running)" />
                <label v-if="!into" class="space-y-1 text-xs font-medium text-foreground">Language<Select v-model="git.language" :options="FOUND_LANGUAGE" aria-label="Language" /></label>
              </div>
              <Notice v-if="otherHost" tone="info" data-needs-node>The portal reads public GitHub repositories only, and this node does not fetch from {{ otherHost }} yet. Download the files and choose Upload files.</Notice>
              <details class="text-xs" :open="Boolean(git.folder || git.entry)">
                <summary class="cursor-pointer font-medium text-foreground">More settings</summary>
                <div class="mt-3 grid gap-3 sm:grid-cols-2">
                  <label class="space-y-1 font-medium text-foreground">Folder<Input v-model="git.folder" placeholder="Repository root" class="font-mono" /></label>
                  <label class="space-y-1 font-medium text-foreground">Entry file<Input v-model="git.entry" :placeholder="(into?.language ?? git.language) ? ENTRYPOINTS[(into?.language ?? git.language) as WorkflowLanguage] : 'Found from the files'" class="font-mono" /></label>
                </div>
              </details>
            </div>

            <UploadedFiles v-else-if="kind === 'files'" v-model="upload" :languages="LANGUAGES" :fixed="Boolean(into)" />

            <div v-else class="space-y-3">
              <div>
                <h3 class="text-sm font-semibold text-foreground">Files in a bucket</h3>
                <p class="mt-0.5 text-xs text-muted-foreground">Workflow files that are already stored. The node that holds the bucket reads and checks them when you import.</p>
              </div>
              <div class="flex flex-wrap items-center gap-3 text-xs">
                <template v-if="bucket">
                  <span class="font-mono text-sm text-foreground">{{ bucket.bucket }}</span>
                  <NodeLabel :node-id="bucket.nodeId" size="sm" />
                </template>
                <Button variant="outline" size="sm" :disabled="!groupId" @click="choosingBucket = true">{{ bucket ? 'Choose another bucket' : 'Choose bucket' }}</Button>
              </div>
              <div class="grid gap-3 sm:grid-cols-3">
                <label class="space-y-1 text-xs font-medium text-foreground">Folder<Input v-model="bucketSettings.prefix" placeholder="workflows/rnaseq/" class="font-mono" /><span class="block font-normal text-muted-foreground">Empty takes the whole bucket.</span></label>
                <label v-if="!into" class="space-y-1 text-xs font-medium text-foreground">Language<Select v-model="bucketSettings.language" :options="FOUND_LANGUAGE" aria-label="Language" /></label>
                <label class="space-y-1 text-xs font-medium text-foreground">Entry file<Input v-model="bucketSettings.entry" placeholder="Found from the files" class="font-mono" /></label>
              </div>
            </div>
          </div>
        </section>

        <section class="space-y-3">
          <SectionHeading title="The node's check" :icon="CheckCheck" />
          <div class="surface space-y-4 p-5">
            <p v-if="kind === 'bucket'" class="text-xs text-muted-foreground">The node checks the files of a bucket when it imports them. Nothing to check here first.</p>
            <template v-else>
              <div class="flex flex-wrap items-center gap-3">
                <Button v-if="mayImport" variant="outline" size="sm" :disabled="!readyToCheck || Boolean(reading)" @click="check"><Spinner v-if="reading" class="size-3.5" /> Check</Button>
                <span class="text-xs" data-check-state>
                  <span v-if="checked?.ok" class="text-emerald-700 dark:text-emerald-300">Ready to import</span>
                  <span v-else-if="checked" class="text-destructive">Cannot be imported</span>
                  <span v-else-if="!reading && !checkError && mayImport && kind !== 'workflowhub' && !otherHost" class="text-muted-foreground">{{ readyToCheck ? (repository ? 'Check reads the files from GitHub, then the node checks them.' : 'Not checked yet.') : 'Choose where it comes from first.' }}</span>
                </span>
              </div>
              <div v-if="reading" class="space-y-2 text-xs" data-reading>
                <p v-if="reading.phase === 'listing'" class="text-muted-foreground">Reading the file list from GitHub…</p>
                <template v-else-if="reading.phase === 'fetching'">
                  <p class="text-foreground">Fetching {{ formatCount(reading.done) }} of {{ formatCount(reading.total) }} files from GitHub, {{ formatBytes(reading.bytes) }} in all.</p>
                  <Progress :value="reading.done" :max="reading.total" :warn="101" :critical="101" label="Files fetched" class="max-w-md" />
                </template>
                <p v-else class="text-muted-foreground">The node checks the files…</p>
                <Button v-if="reading.phase !== 'checking'" variant="outline" size="sm" @click="cancelReading">Cancel</Button>
              </div>
              <Notice v-if="checkError" tone="error" data-check-error>{{ checkError }}</Notice>
              <template v-if="checked">
                <DetailList :items="[{ label: 'Language found', value: languageLabel(checked.language) }, { label: 'Entry file', value: checked.entry, mono: true }, ...(checked.commit ? [{ label: 'Commit', value: checked.commit, mono: true }] : [])]" />
                <ul v-if="checked.diagnostics.length" class="space-y-1 text-xs">
                  <li v-for="(entry, index) in checked.diagnostics" :key="index" :class="entry.severity === 'error' ? 'text-destructive' : 'text-muted-foreground'">
                    {{ entry.message }}<span v-if="where(entry)" class="text-muted-foreground"> ({{ where(entry) }})</span>
                  </li>
                </ul>
                <div v-if="steps.length" class="overflow-hidden rounded-md border border-border">
                  <p class="border-b border-border px-3 py-2 text-xs font-medium text-foreground">Steps found</p>
                  <ul class="divide-y divide-border text-xs">
                    <li v-for="step in stepPager.shown.value" :key="step" class="truncate px-3 py-1.5">{{ step }}</li>
                  </ul>
                  <ListPager v-if="stepPager.paged.value" v-model:page="stepPager.page.value" v-model:page-size="stepPager.pageSize.value" :total="stepPager.total.value" class="border-t border-border" />
                </div>
                <p v-if="checked.ok && checked.language !== 'uwe'" class="text-xs text-muted-foreground">{{ languageLabel(checked.language) }} may run more steps than the node finds before a run. The Studio shows its steps and does not change them.</p>
              </template>
            </template>
          </div>
        </section>

        <section v-if="into" class="space-y-3" data-new-version>
          <SectionHeading title="The new version" :icon="GitBranch" />
          <div class="surface space-y-4 p-5">
            <DetailList :items="intoDetails" />
            <label class="block space-y-1 text-xs font-medium text-foreground">
              Message
              <Input :model-value="message" placeholder="What this version brings" @update:model-value="(value: string | number) => typeMessage(String(value))" />
              <span class="block font-normal text-muted-foreground">Shown with the version in the list of versions.</span>
            </label>
            <Notice v-if="saveError" tone="error" data-save-error>{{ saveError }}</Notice>
            <div class="flex flex-wrap items-center gap-2">
              <Button size="sm" :disabled="!ready || saving" @click="save"><Spinner v-if="saving" class="size-3.5" /> {{ nextVersion ? `Import version ${nextVersion}` : 'Import version' }}</Button>
              <Button variant="outline" size="sm" as-child><RouterLink :to="backTo">Cancel</RouterLink></Button>
              <span class="text-xs text-muted-foreground">{{ ready ? '' : kind !== 'bucket' && !checked?.ok ? 'Import is possible after a passing check.' : 'Choose a bucket first.' }}</span>
            </div>
          </div>
        </section>

        <section v-else class="space-y-3">
          <SectionHeading title="Name and who may see it" :icon="ShieldCheck" />
          <div class="surface space-y-4 p-5">
            <div class="grid gap-3 sm:grid-cols-2">
              <label class="space-y-1 text-xs font-medium text-foreground">Name<Input :model-value="name" placeholder="rnaseq" @update:model-value="(value: string | number) => typeName(String(value))" /></label>
              <label class="space-y-1 text-xs font-medium text-foreground">
                Visible to
                <Select v-model="visibility" :options="VISIBILITY" aria-label="Visible to" />
                <span class="block font-normal text-muted-foreground">Group members of {{ groupName }} can always see and run it.</span>
              </label>
              <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">
                Description
                <Textarea v-model="description" rows="2" placeholder="Not stated" />
                <span class="block font-normal text-muted-foreground">{{ kind === 'nfcore' && pipeline ? 'From what nf-core states. You may change it.' : 'Optional.' }}</span>
              </label>
            </div>
            <Notice v-if="saveError" tone="error" data-save-error>{{ saveError }}</Notice>
            <div class="flex flex-wrap items-center gap-2">
              <template v-if="mayImport">
                <Button size="sm" :disabled="!ready || saving" @click="save"><Spinner v-if="saving" class="size-3.5" /> Import</Button>
                <Button variant="outline" size="sm" as-child><RouterLink :to="backToList">Cancel</RouterLink></Button>
                <span class="text-xs text-muted-foreground">{{ ready ? '' : kind !== 'bucket' && !checked?.ok ? 'Import is possible after a passing check.' : kind === 'bucket' && !bucket ? 'Choose a bucket first.' : 'Give it a name.' }}</span>
              </template>
              <Button v-else variant="outline" size="sm" as-child><RouterLink :to="backToList">Back to Workflows</RouterLink></Button>
            </div>
          </div>
        </section>
      </template>
    </div>

    <DetailDialog :open="choosingBucket" fit @update:open="(open: boolean) => (choosingBucket = open)">
      <template #header>
        <DialogTitle class="font-sans tracking-normal text-base font-semibold text-foreground">Choose bucket</DialogTitle>
        <DialogDescription class="mt-1 text-xs text-muted-foreground">A bucket of {{ groupName }}; the node that holds it reads the files.</DialogDescription>
      </template>
      <BucketChooser :group-id="groupId" @choose="(chosen) => { bucket = { bucket: chosen.bucket, nodeId: chosen.nodeId }; choosingBucket = false }" />
    </DetailDialog>
  </div>
</template>
