<script setup lang="ts">
// Page-header actions for one dataset: keep it offline, favourite and watch it, edit it; cite, the
// exports, the other transfers and Delete wait in the More menu. A run record leads with
// its results; edit, Ask AI and Copy link move into the menu.
import { computed, ref } from 'vue'
import { RouterLink, useRouter, type RouteLocationRaw } from 'vue-router'
import AskAiButton from '@/components/assistant/AskAiButton.vue'
import Button from '@/components/ui/Button.vue'
import Switch from '@/components/ui/Switch.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuLabel from '@/components/ui/DropdownMenuLabel.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import WatchButton from '@/components/watches/WatchButton.vue'
import WorkflowPickerDialog from '@/components/compute/workflows/WorkflowPickerDialog.vue'
import { useAruna } from '@/composables/useAruna'
import { useJobs } from '@/composables/useJobs'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { exactBuckets } from '@/composables/useBucketCount'
import { isHiddenBucket } from '@/lib/workspaces'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useS3 } from '@/composables/useS3'
import { dataEntitiesOf } from '@/lib/dataEntities'
import { datasetPicks, type LaunchItem } from '@/lib/workflows/launchMatch'
import type { DatasetViewState } from '@/composables/useDatasetView'
import { reportGlobalError } from '@/composables/useGlobalErrors'
import { downloadCrateJson } from '@/lib/crateImport'
import { assistantAvailable } from '@/composables/assistantState'
import { copyToClipboard, errorMessage } from '@/lib/utils'
import { Code2, Copy, Download, Ellipsis, FileArchive, FileJson2, Link, Pencil, Quote, SearchCode, Send, Share2, Sparkles, Star, Trash2, Upload, GitBranch, FileOutput } from '@lucide/vue'

// `results`: where a run record's results open; set only for a run record.
const props = defineProps<{ state: DatasetViewState; run?: boolean; results?: RouteLocationRaw | null }>()
const emit = defineEmits<{
  (e: 'cite'): void
  (e: 'export'): void
  (e: 'import'): void
  (e: 'publish'): void
  (e: 'raw'): void
  (e: 'delete'): void
  (e: 'share'): void
}>()
const {
  detailId,
  docState,
  current,
  currentCrate,
  crateHasEntities,
  canWrite,
  currentPath,
  watchPathPrefix,
  offlineShown,
  offlineSelected,
  offlineBusy,
  setOffline,
} = props.state

const router = useRouter()
const { currentUser, toggleFavourite, downloadProvenanceCrate, searchBuckets, listBucketObjects, sessionEpoch } = useAruna()
const { jobsEnabled } = useJobs()
const { shown } = usePortalFeatures()
// The Export group lists only what can be exported; without any entry it is left out.
const exportShown = computed(() => crateHasEntities.value || Boolean(currentUser.value))

const askPrompt = computed(() =>
  current.value ? `Summarize the dataset "${current.value.title}" (${current.value.ulid}): its files, license, and how it was made.` : '')

// The crate with its provenance, assembled by the node and saved as one file.
const exporting = ref(false)
// The file just saved, said beside the buttons for a moment.
const exported = ref<string | null>(null)
let exportedTimer: ReturnType<typeof setTimeout> | undefined
async function exportCrate() {
  exporting.value = true
  exported.value = null
  clearTimeout(exportedTimer)
  // The page may move on to another dataset while the node assembles this one.
  const id = detailId.value
  try {
    const blob = await downloadProvenanceCrate({ dataset: id })
    const anchor = document.createElement('a')
    anchor.href = URL.createObjectURL(blob)
    anchor.download = `${id}.zip`
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(anchor.href)
    if (id === detailId.value) {
      exported.value = anchor.download
      exportedTimer = setTimeout(() => (exported.value = null), 4000)
    }
  } catch (err) {
    reportGlobalError(errorMessage(err))
  } finally {
    exporting.value = false
  }
}

const locationHref = () => window.location.href
function askAi() {
  void import('@/composables/useAssistantChat').then(({ useAssistantChat }) => useAssistantChat().openWith(askPrompt.value, `dataset ${detailId.value}`))
}

// Run workflow: the dataset's files in buckets, each pinned to an exact version on the node that
// holds its bucket. A file whose node or version cannot be found is left out, never guessed,
// and the picker names it.
const s3 = useS3()
const { isTarget, isLocalNode, localNodeId } = useRealmNodes()
const picks = computed(() => (shown('workflows') && currentUser.value ? datasetPicks(dataEntitiesOf(currentCrate.value), s3.endpoint.value) : []))
const workflowItems = ref<LaunchItem[]>([])
const workflowSkipped = ref<string[]>([])
const workflowOpen = ref(false)
const workflowBusy = ref(false)
let workflowRun = 0

async function runWorkflow() {
  const id = ++workflowRun
  const epoch = sessionEpoch.value
  const dataset = detailId.value
  const current = () => id === workflowRun && epoch === sessionEpoch.value && dataset === detailId.value
  workflowBusy.value = true
  try {
    const wanted = picks.value
    // A bucket without a node is looked up by name: a copy here wins, one other node is taken, and a
    // name on several other nodes stays unknown.
    const places = new Map<string, string | null>()
    for (const name of new Set(wanted.filter((pick) => !pick.node_id).map((pick) => pick.bucket))) {
      const hits = await exactBuckets(searchBuckets, name, { keep: (hit) => !isHiddenBucket(hit.bucket) && isTarget(hit.node_id), enough: (found) => found.some((hit) => isLocalNode(hit.node_id)) })
      if (!current()) return
      const nodes = [...new Set(hits.map((hit) => hit.node_id))]
      if (nodes.some(isLocalNode)) places.set(name, null)
      else if (nodes.length === 1) places.set(name, nodes[0]!)
    }
    const items: LaunchItem[] = []
    const skipped: string[] = []
    for (const pick of wanted) {
      const node = pick.node_id ?? (places.has(pick.bucket) ? places.get(pick.bucket) ?? localNodeId.value : null)
      if (!node) {
        skipped.push(pick.key)
        continue
      }
      let version = pick.version_id
      if (version === null) {
        const page = await listBucketObjects(pick.bucket, { prefix: pick.key, limit: 1 }, isLocalNode(node) ? null : node)
        if (!current()) return
        version = page.objects.find((object) => object.key === pick.key)?.version_id ?? null
      }
      if (version === null) {
        skipped.push(pick.key)
        continue
      }
      items.push({ kind: pick.kind, bucket: pick.bucket, key: pick.key, version_id: version, source_node_id: node, size_bytes: pick.size_bytes, media_type: pick.media_type, dataset_id: dataset })
    }
    if (!items.length) throw new Error('No file of this dataset could be pinned to an exact version on its node.')
    workflowItems.value = items
    workflowSkipped.value = skipped
    workflowOpen.value = true
  } catch (err) {
    if (current()) reportGlobalError(errorMessage(err))
  } finally {
    if (id === workflowRun) workflowBusy.value = false
  }
}

const isFav = computed(() => Boolean(currentUser.value?.favouriteMetadataIds?.includes(detailId.value)))
const favBusy = ref(false)
async function toggleFav() {
  if (favBusy.value) return
  favBusy.value = true
  try {
    await toggleFavourite(detailId.value)
  } catch (err) {
    reportGlobalError(errorMessage(err))
  } finally {
    favBusy.value = false
  }
}
</script>

<template>
  <label
    v-if="offlineShown"
    class="flex h-8 cursor-pointer items-center gap-2 rounded-md border border-border px-2.5 text-xs text-muted-foreground"
  >
    <Switch
      :checked="offlineSelected"
      :disabled="offlineBusy"
      aria-label="Available offline"
      @update:checked="setOffline"
    />
    <span>Available offline</span>
  </label>
  <Button
    v-if="current && currentUser"
    variant="outline"
    size="icon-sm"
    :disabled="favBusy"
    :aria-label="isFav ? 'Remove from favorites' : 'Add to favorites'"
    :title="isFav ? 'Remove from favorites' : 'Add to favorites'"
    @click="toggleFav"
  >
    <Star class="h-4 w-4" :class="isFav ? 'text-primary' : ''" :fill="isFav ? 'currentColor' : 'none'" />
  </Button>
  <WatchButton
    v-if="docState === 'found'"
    surface="dataset"
    size="sm"
    :path-prefix="watchPathPrefix"
    :group-id="current?.realmId ?? null"
    :resource-label="currentPath"
    label-class="max-sm:sr-only"
  />
  <AskAiButton v-if="current && !run" :prompt="askPrompt" :subject="`dataset ${current.ulid}`" icon-only />
  <span class="text-xs text-muted-foreground empty:hidden" role="status">{{ exporting ? 'Exporting…' : exported ? 'Exported' : '' }}<span v-if="exported" class="sr-only"> as {{ exported }}</span></span>
  <Button v-if="current && canWrite && !run" variant="outline" size="sm" @click="router.push({ name: 'dataset-edit', params: { id: detailId } })"><Pencil class="h-4 w-4" /> Edit</Button>
  <Button v-else-if="results" size="sm" as-child>
    <RouterLink :to="results"><FileOutput class="h-4 w-4" /> Results</RouterLink>
  </Button>
  <!-- The other transfers, the raw crate and Delete, each named by what it moves. -->
  <DropdownMenu v-if="docState === 'found'">
    <DropdownMenuTrigger as-child>
      <Button variant="outline" size="icon-sm" :aria-label="run ? 'More actions' : 'More'" :title="run ? 'More actions' : 'More'">
        <Ellipsis class="h-4 w-4" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-80 p-1.5">
      <DropdownMenuItem class="cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2" @click="emit('cite')">
        <Quote class="h-4 w-4 shrink-0 text-muted-foreground" /> Cite
      </DropdownMenuItem>
      <DropdownMenuItem class="cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2" @click="copyToClipboard(detailId)">
        <Copy class="h-4 w-4 shrink-0 text-muted-foreground" /> Copy dataset ID
      </DropdownMenuItem>
      <template v-if="run">
        <DropdownMenuItem class="cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2" @click="copyToClipboard(locationHref())">
          <Link class="h-4 w-4 shrink-0 text-muted-foreground" /> Copy link
        </DropdownMenuItem>
        <DropdownMenuItem v-if="current && canWrite" class="cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2" @click="router.push({ name: 'dataset-edit', params: { id: detailId } })">
          <Pencil class="h-4 w-4 shrink-0 text-muted-foreground" /> Edit
        </DropdownMenuItem>
        <DropdownMenuItem v-if="current && assistantAvailable" class="cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2" @click="askAi">
          <Sparkles class="h-4 w-4 shrink-0 text-muted-foreground" /> Ask the assistant
        </DropdownMenuItem>
        <DropdownMenuSeparator />
      </template>
      <DropdownMenuItem as-child class="cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2">
        <RouterLink :to="{ name: 'datasets', query: { expert: '1', document: detailId } }"><SearchCode class="h-4 w-4 shrink-0 text-muted-foreground" /> Run query</RouterLink>
      </DropdownMenuItem>
      <template v-if="currentUser">
        <DropdownMenuItem class="cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2" @click="emit('share')">
          <Share2 class="h-4 w-4 shrink-0 text-muted-foreground" /> Share
        </DropdownMenuItem>
        <DropdownMenuItem v-if="picks.length" class="cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2" :disabled="workflowBusy" @click="runWorkflow">
          <GitBranch class="h-4 w-4 shrink-0 text-muted-foreground" /> {{ workflowBusy ? 'Pinning files…' : 'Run workflow' }}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
      </template>
      <DropdownMenuLabel v-if="exportShown">Export</DropdownMenuLabel>
      <DropdownMenuItem v-if="currentUser" class="cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2.5" :disabled="exporting" @click="exportCrate">
        <Download class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <span class="min-w-0">
          <span class="block text-sm font-medium text-foreground">Dataset with provenance</span>
          <span class="block text-xs leading-relaxed text-muted-foreground">One zip file, saved at once.</span>
        </span>
      </DropdownMenuItem>
      <DropdownMenuItem
        v-if="crateHasEntities"
        class="cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2.5"
        @click="downloadCrateJson(currentCrate)"
      >
        <FileJson2 class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <span class="min-w-0">
          <span class="block text-sm font-medium text-foreground">Metadata file only</span>
          <span class="block text-xs leading-relaxed text-muted-foreground">Downloads ro-crate-metadata.json without any data files.</span>
        </span>
      </DropdownMenuItem>
      <DropdownMenuItem
        v-if="currentUser && jobsEnabled"
        class="cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2.5"
        @click="emit('export')"
      >
        <FileArchive class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <span class="min-w-0">
          <span class="block text-sm font-medium text-foreground">Dataset ZIP</span>
          <span class="block text-xs leading-relaxed text-muted-foreground">Includes referenced files. Prepared in background.</span>
        </span>
      </DropdownMenuItem>
      <DropdownMenuItem
        v-if="currentUser && jobsEnabled && canWrite && shown('repositories')"
        class="cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2.5"
        @click="emit('publish')"
      >
        <Send class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <span class="min-w-0">
          <span class="block text-sm font-medium text-foreground">Publish to repository</span>
        </span>
      </DropdownMenuItem>
      <template v-if="canWrite">
        <DropdownMenuSeparator v-if="exportShown" />
        <DropdownMenuLabel>Import</DropdownMenuLabel>
        <DropdownMenuItem class="cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2.5" @click="emit('import')">
          <Upload class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <span class="min-w-0">
            <span class="block text-sm font-medium text-foreground">Replace from file</span>
            <span class="block text-xs leading-relaxed text-muted-foreground">Overwrites it with an uploaded ro-crate-metadata.json, previewed first.</span>
          </span>
        </DropdownMenuItem>
      </template>
      <DropdownMenuSeparator v-if="exportShown || canWrite" />
      <DropdownMenuItem class="cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2.5" @click="emit('raw')">
        <Code2 class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <span class="block text-sm font-medium text-foreground">View raw JSON-LD</span>
      </DropdownMenuItem>
      <template v-if="current && canWrite">
        <DropdownMenuSeparator />
        <DropdownMenuItem class="cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-destructive" @click="emit('delete')">
          <Trash2 class="h-4 w-4 shrink-0" /> Delete dataset
        </DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
  <WorkflowPickerDialog
    v-if="picks.length"
    :open="workflowOpen"
    :items="workflowItems"
    :skipped="workflowSkipped"
    origin="dataset"
    :group-id="current?.realmId ?? null"
    @update:open="(open: boolean) => (workflowOpen = open)"
  />
</template>
