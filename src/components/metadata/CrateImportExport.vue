<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import Textarea from '@/components/ui/Textarea.vue'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  FileJson,
  FolderOpen,
} from '@lucide/vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAruna } from '@/composables/useAruna'
import { crateRevisions } from '@/composables/aruna/state'
import { ApiError, previewProfileValidation, type MetadataDocumentSummary, type RestrictedFile } from '@/lib/api'
import { crateGraph } from '@/lib/dataEntities'
import { analyzeCrateJson, downloadCrateJson, type CrateImportPreview } from '@/lib/crateImport'
import { leftOutText, rejectionIssues } from '@/lib/crate/issues'
import { copyToClipboard, errorMessage } from '@/lib/utils'

const props = defineProps<{
  crate: unknown
  documentId: string
  // Write permission heuristic from the parent; the backend still enforces it.
  canImport: boolean
  /** A public dataset lists its files for everyone, so those not everyone can read are named first. */
  isPublic?: boolean
  groupId?: string
}>()
// The imported event carries the summary the write returned, so the host view
// can adopt the new updated_at without a second fetch.
const emit = defineEmits<{ (e: 'imported', summary: MetadataDocumentSummary): void }>()

const { profiles, saving, replaceMetadataRoCrate, apiBaseUrl, authToken } = useAruna()

const showCrate = ref(false)
const importOpen = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const sectionEl = ref<HTMLElement | null>(null)
const pasteText = ref('')
const importError = ref('')
// What Aruna named in metadata it refused.
const refused = ref<string[]>([])
watch(importError, () => (refused.value = []), { flush: 'sync' })
const importing = ref(false)

const pendingImport = ref<CrateImportPreview | null>(null)
// The revision on screen when the preview was made; the page may read a newer one meanwhile.
let previewed: string | null | undefined
const unrecognizedImportProfiles = computed(() =>
  (pendingImport.value?.conformsToIds ?? []).filter(
    (iri) => !profiles.value.some((profile) => profile.profileUri === iri || profile.graphIri === iri),
  ),
)
const importedSummary = ref<{ rootName: string; entityCount: number; leftOut: string } | null>(null)
// A preview holds the text it was made from, so changed text needs a new one.
watch(pasteText, () => (pendingImport.value = null))

// Files visitors could not read, or null before the check; the next press replaces anyway.
const closedFiles = ref<{ files: RestrictedFile[]; unchecked: boolean } | null>(null)
watch(pendingImport, () => (closedFiles.value = null))
const fileLabel = (file: RestrictedFile) => (file.bucket && file.key ? `${file.bucket}/${file.key}` : file.entity_id)

/** Whether visitors can read every file of a public dataset; what they cannot is shown first. */
async function readableByAll(pending: CrateImportPreview): Promise<boolean> {
  if (!props.isPublic || closedFiles.value) return true
  let files: RestrictedFile[] = []
  let unchecked = true
  try {
    const answer = await previewProfileValidation(pending.crate, { baseUrl: apiBaseUrl.value, token: authToken.value ?? undefined }, undefined, props.groupId, true)
    files = answer.restricted_files ?? []
    unchecked = answer.restricted_files_complete !== true
  } catch (err) {
    // Metadata Aruna refuses is refused by the write too, which names the reasons.
    if (err instanceof ApiError && err.status === 400) return true
  }
  if (pending !== pendingImport.value) return false
  if (!files.length && !unchecked) return true
  closedFiles.value = { files, unchecked }
  return false
}

// The page header's dropdown opens this panel from outside; the section sits
// at the bottom of the page, so scroll it into view.
function openImport() {
  if (!props.canImport) return
  importOpen.value = true
  requestAnimationFrame(() => sectionEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}

function openRaw() {
  showCrate.value = true
  requestAnimationFrame(() => sectionEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}
defineExpose({ openImport, openRaw })

// Navigating to another document resets the whole surface; stale previews must
// never replace a different crate.
watch(
  () => props.documentId,
  () => {
    showCrate.value = false
    importOpen.value = false
    pasteText.value = ''
    importError.value = ''
    pendingImport.value = null
    importedSummary.value = null
  },
)

const crateJson = computed(() => JSON.stringify(props.crate, null, 2))
const entityCount = computed(() => crateGraph(props.crate).length)
const hasCrate = computed(() => entityCount.value > 0)

const copied = ref(false)
let copyTimer: number | undefined
async function copyCrate() {
  await copyToClipboard(crateJson.value)
  copied.value = true
  window.clearTimeout(copyTimer)
  copyTimer = window.setTimeout(() => (copied.value = false), 1500)
}

function closeImport() {
  importOpen.value = false
  pendingImport.value = null
  importError.value = ''
}

function preview(text: string, source: string) {
  importError.value = ''
  importedSummary.value = null
  try {
    pendingImport.value = analyzeCrateJson(text, source)
    previewed = crateRevisions.has(props.documentId) ? crateRevisions.get(props.documentId) ?? null : undefined
  } catch (err) {
    pendingImport.value = null
    importError.value = errorMessage(err)
  }
}

function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => preview(String(reader.result), file.name)
  reader.onerror = () => {
    importError.value = 'Could not read that file.'
  }
  reader.readAsText(file)
  // Reset so re-selecting the same file fires change again.
  input.value = ''
}

function previewPaste() {
  preview(pasteText.value, 'pasted JSON')
}

async function confirmImport() {
  const pending = pendingImport.value
  if (!pending || importing.value) return
  // Without a read nobody knows what would be replaced; an older node is read without a revision.
  if (previewed === undefined) {
    importError.value = 'This dataset could not be read. Nothing was replaced. Reload the page and import again.'
    return
  }
  importing.value = true
  importError.value = ''
  try {
    if (!await readableByAll(pending)) return
    // `public` omitted keeps the document's current visibility.
    const summary = await replaceMetadataRoCrate(props.documentId, { rocrate: pending.crate, ...(previewed ? { expected_revision: previewed } : {}) })
    importedSummary.value = { rootName: pending.rootName, entityCount: pending.entityCount, leftOut: leftOutText(summary) }
    pendingImport.value = null
    pasteText.value = ''
    emit('imported', summary)
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) importError.value = 'You need write permission in the owning group.'
    else if (err instanceof ApiError && err.status === 412) importError.value = 'The dataset changed since this page read it. Nothing was replaced. Reload the page and import again.'
    else {
      const issues = rejectionIssues(err)
      importError.value = issues.length ? 'Aruna refused this metadata, so nothing was replaced.' : errorMessage(err)
      refused.value = [...new Set(issues.map((issue) => [[issue.entityId, issue.path].filter(Boolean).join(', '), issue.message].filter(Boolean).join(': ')))]
    }
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <section ref="sectionEl" class="surface scroll-mt-4 p-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <button
        type="button"
        class="inline-flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium text-foreground/80 hover:text-foreground"
        @click="showCrate = !showCrate"
      >
        <component :is="showCrate ? ChevronDown : ChevronRight" class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <Code2 class="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> RO-Crate JSON-LD (raw)
        <span v-if="hasCrate" class="text-xs font-normal text-muted-foreground">{{ entityCount }} {{ entityCount === 1 ? 'entity' : 'entities' }}</span>
      </button>
      <span class="flex items-center gap-1">
        <Button variant="ghost" size="icon-sm" :disabled="!hasCrate" aria-label="Copy JSON-LD to clipboard" title="Copy JSON-LD" @click="copyCrate">
          <Check v-if="copied" class="size-3.5 text-status-ok" />
          <Copy v-else class="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon-sm" :disabled="!hasCrate" aria-label="Download ro-crate-metadata.json" title="Download ro-crate-metadata.json" @click="downloadCrateJson(crate)">
          <Download class="size-3.5" />
        </Button>
      </span>
    </div>

    <pre
      v-if="showCrate"
      class="mt-3 max-h-[560px] overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/30 p-4 font-mono text-[11.5px] leading-relaxed text-foreground/85 scrollbar-thin"
    ><code>{{ crateJson }}</code></pre>

    <div v-if="importOpen && canImport" class="mt-3 space-y-3 rounded-xl border border-border bg-muted/20 p-4">
      <div class="flex items-start justify-between gap-2">
        <div>
          <h4 class="flex items-center gap-2 text-sm font-semibold text-foreground">
            <FileJson class="h-4 w-4 text-primary" /> Import RO-Crate metadata
          </h4>
          <p class="mt-1 text-xs text-muted-foreground">
            Replace this dataset with an <code class="font-mono">ro-crate-metadata.json</code> file. The import is previewed and confirmed before anything is written.
          </p>
        </div>
        <Button variant="ghost" size="sm" class="shrink-0" @click="closeImport">Close</Button>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <input ref="fileInput" type="file" accept="application/json,application/ld+json,.json,.jsonld" class="hidden" @change="onFile" />
        <Button type="button" variant="outline" size="sm" @click="fileInput?.click()">
          <FolderOpen class="size-3.5" /> Browse
        </Button>
        <span class="text-xs text-muted-foreground">or paste the JSON-LD below</span>
      </div>

      <div class="space-y-2">
        <Textarea v-model="pasteText" rows="6" class="font-mono text-xs" spellcheck="false" placeholder='{ "@context": "https://w3id.org/ro/crate/1.1/context", "@graph": [ … ] }' />
        <Button type="button" variant="outline" size="sm" :disabled="!pasteText.trim()" @click="previewPaste">Preview pasted JSON</Button>
      </div>

      <Notice v-if="importError" tone="error" class="flex items-start gap-2" :icon="false">
        <AlertTriangle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <div class="min-w-0">
          <p>{{ importError }}</p>
          <ul v-if="refused.length" class="mt-1 list-disc space-y-0.5 pl-4 [overflow-wrap:anywhere]"><li v-for="line in refused" :key="line">{{ line }}</li></ul>
        </div>
      </Notice>

      <div v-if="pendingImport" class="space-y-2 rounded-md border border-border bg-card px-3 py-2 text-xs">
        <div class="flex items-center gap-2 font-medium text-foreground">
          <FileJson class="h-3.5 w-3.5 shrink-0 text-primary" />
          {{ pendingImport.source }}: {{ pendingImport.rootName }}
          <span v-if="pendingImport.specVersion" class="ml-auto shrink-0 rounded-full border border-status-ok-edge bg-status-ok-ground px-2 py-0.5 text-xs font-medium text-status-ok">
            RO-Crate {{ pendingImport.specVersion }}
          </span>
        </div>
        <p class="text-muted-foreground">
          {{ pendingImport.entityCount }} {{ pendingImport.entityCount === 1 ? 'entity' : 'entities' }} in the graph,
          {{ pendingImport.fileCount }} referenced data {{ pendingImport.fileCount === 1 ? 'file' : 'files' }}.
        </p>
        <Notice v-if="pendingImport.unknownSpecVersion" tone="warning" class="flex items-start gap-2" :icon="false">
          <AlertTriangle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>RO-Crate {{ pendingImport.unknownSpecVersion }} is not recognized by this portal. The node may reject this import.</span>
        </Notice>
        <Notice v-if="unrecognizedImportProfiles.length" tone="warning" class="flex items-start gap-2" :icon="false">
          <AlertTriangle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            This dataset declares conformance to {{ unrecognizedImportProfiles.length === 1 ? 'a profile that is' : 'profiles that are' }} not yet recognized:
            <code class="break-all font-mono">{{ unrecognizedImportProfiles.join(', ') }}</code>. You can still import it.
          </span>
        </Notice>
        <Notice tone="warning" class="flex items-start gap-2" :icon="false">
          <AlertTriangle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>Importing replaces this dataset's current metadata, every field and file reference. This cannot be undone.</span>
        </Notice>
        <Notice v-if="closedFiles" tone="warning" :title="closedFiles.files.length ? 'Not everyone can read these files' : 'Some file access could not be checked'">
          <ul v-if="closedFiles.files.length" class="list-disc space-y-0.5 pl-4 font-mono">
            <li v-for="file in closedFiles.files" :key="file.entity_id" class="break-all">{{ fileLabel(file) }}</li>
          </ul>
          <p v-if="closedFiles.unchecked">Visitors may be unable to download some files.</p>
        </Notice>
        <div class="flex flex-wrap items-center gap-2">
          <Button type="button" variant="destructive" size="sm" :disabled="importing || saving" @click="confirmImport">
            <Spinner v-if="importing" class="text-current" aria-hidden="true" />
            <template v-else>{{ closedFiles ? 'Replace anyway' : 'Replace metadata' }}</template>
          </Button>
          <Button type="button" variant="ghost" size="sm" :disabled="importing" @click="pendingImport = null">Cancel</Button>
        </div>
      </div>

      <div v-if="importedSummary" class="rounded-md border border-status-ok-edge bg-status-ok-ground px-3 py-2 text-xs text-status-ok">
        <div class="flex items-center gap-2 font-medium">
          <CheckCircle2 class="h-3.5 w-3.5" />
          Imported {{ importedSummary.rootName }} ({{ importedSummary.entityCount }} {{ importedSummary.entityCount === 1 ? 'entity' : 'entities' }}).
        </div>
        <p class="mt-1">The datasets list may briefly lag while the new metadata materializes.</p>
      </div>
      <Notice v-if="importedSummary?.leftOut" tone="warning" class="[overflow-wrap:anywhere]">{{ importedSummary.leftOut }}</Notice>
    </div>
  </section>
</template>
