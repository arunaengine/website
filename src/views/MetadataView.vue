<script setup lang="ts">
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import ContextSection from '@/components/metadata/ContextSection.vue'
import CrateTypeBadge from '@/components/datasets/CrateTypeBadge.vue'
import DatasetTile from '@/components/datasets/DatasetTile.vue'
import CiteDialog from '@/components/metadata/view/CiteDialog.vue'
import ShareLinkDialog from '@/components/data/ShareLinkDialog.vue'
import TabRow from '@/components/data/TabRow.vue'
import CrateRuns from '@/components/metadata/view/CrateRuns.vue'
import DatasetAbout from '@/components/metadata/view/DatasetAbout.vue'
import DatasetDetails from '@/components/metadata/view/DatasetDetails.vue'
import PeoplePlaces from '@/components/metadata/view/PeoplePlaces.vue'
import CrateImportExport from '@/components/metadata/CrateImportExport.vue'
import CrateTransferDialog from '@/components/metadata/CrateTransferDialog.vue'
import SubcratesSection from '@/components/metadata/SubcratesSection.vue'
import RunProvenancePanel from '@/components/metadata/RunProvenancePanel.vue'
import RepositoryLinksSection from '@/components/metadata/view/RepositoryLinksSection.vue'
import RepositoryPublishDialog from '@/components/metadata/view/RepositoryPublishDialog.vue'
import PublishedDialog from '@/components/metadata/view/PublishedDialog.vue'
import DatasetActions from '@/components/metadata/view/DatasetActions.vue'
import DatasetDetailSkeleton from '@/components/metadata/view/DatasetDetailSkeleton.vue'
import DatasetFiles from '@/components/metadata/view/DatasetFiles.vue'
import DatasetGraph from '@/components/metadata/view/DatasetGraph.vue'
import DatasetProvenance from '@/components/metadata/view/DatasetProvenance.vue'
import DatasetRelated from '@/components/metadata/view/DatasetRelated.vue'
import DatasetHistory from '@/components/metadata/history/DatasetHistory.vue'
import PreviewPane from '@/components/preview/PreviewPane.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import DataEntityDialog from '@/components/metadata/DataEntityDialog.vue'
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { provideTabActions } from '@/components/data/tabActions'
import { useAruna } from '@/composables/useAruna'
import { useAuth } from '@/composables/useAuth'
import { useDatasetView } from '@/composables/useDatasetView'
import { useDatasetHistory } from '@/composables/useDatasetHistory'
import { useRouteTab } from '@/composables/useRouteTab'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { providePageContext } from '@/composables/usePageContext'
import { useFirstPaint } from '@/composables/useFirstPaint'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { crateActions, crateRunState, crateTypeOf } from '@/lib/crateType'
import { aboutFacts, bylineOf, citationText } from '@/lib/datasetAbout'
import { mainAction } from '@/lib/datasetFacts'
import { crateGraph, crateRootId, stringProp } from '@/lib/dataEntities'
import { resultsFolder, runState } from '@/lib/runCrate'
import { folderRoute, parseDataIdentity } from '@/lib/crate/dataIdentity'
import { soleNode } from '@/lib/linkedPart'
import { useS3 } from '@/composables/useS3'
import { type MetadataDocumentSummary, type RepositoryLink, type ShareTarget } from '@/lib/api'
import { graphIriFor } from '@/lib/graphIri'
import { listPersistentIds } from '@/lib/pid'
import { publishedLinks } from '@/lib/repository'
import { errorMessage } from '@/lib/utils'
import { ArrowLeft, Braces, ChartNetwork, History as HistoryIcon, LayoutDashboard, List, LogIn, Shapes, Trash2, Waypoints, Wrench } from '@lucide/vue'

const router = useRouter()
const route = useRoute()
const { requestSignIn } = useAuth()
const { apiBaseUrl, authToken, currentUser, saving, deleteMetadataDocument, fullCrates, sessionEpoch } = useAruna()
const { shown } = usePortalFeatures()

const state = useDatasetView()
const {
  cratePending,
  detailId,
  docState,
  docError,
  resolvingDoc,
  acceptedPreparing,
  fetchedSummary,
  resolveDoc,
  loadingCrate,
  crateNotReady,
  crateError,
  fetchCrate,
  current,
  currentCrate,
  currentProfile,
  profileName,
  currentPath,
  canWrite,
  subcrateIris,
  crateHasEntities,
  runProvenance,
  presentation,
  highlightId,
  jumpEntity,
  projectCrate,
} = state
const { displayName, isLocalNode } = useRealmNodes()

// One header for every crate: one type pill, a run's outcome, and who made it.
const crateType = computed(() => crateTypeOf(current.value))
const isRun = computed(() => crateType.value.endsWith('-run'))
const groupId = computed(() => current.value?.realmId || fetchedSummary.value?.group_id || '')
// A run still going shows its state; a finished one has the check or cross beside the title.
const runStateLabel = computed(() => {
  const value = runProvenance.value ? runState(runProvenance.value) : null
  return value === 'succeeded' || value === 'failed' ? null : value
})
const byline = computed(() => bylineOf(currentCrate.value, isRun.value ? mainAction(currentCrate.value) : undefined))
const userDir = useUserDirectory()
watch(() => byline.value.flatMap((person) => person.userId ?? []), (ids) => {
  if (ids.length) void userDir.resolveUsers(ids)
}, { immediate: true })
// An unnamed Aruna user shows by the user's name once known, never by the raw id.
const bylineNames = computed(() => byline.value.flatMap((person) => {
  const name = person.userId ? userDir.cachedUser(person.userId)?.name : person.name
  return name ? [{ id: person.id, name }] : []
}))
// Run details name who started the run, so the header names a person only where they cannot.
const bylineShown = computed(() => bylineNames.value.length > 0 && !(isRun.value && runProvenance.value?.agent))
const pageTitle = computed(() => current.value?.title || fetchedSummary.value?.document_path || 'Dataset')
const runEnded = computed(() => isRun.value && crateRunState(currentCrate.value) !== null)
const titleParts = computed(() => {
  const at = pageTitle.value.lastIndexOf(' ') + 1
  // A last word too long for a phone keeps its own breaks.
  return pageTitle.value.length - at > 16 ? { head: pageTitle.value, tail: '' } : { head: pageTitle.value.slice(0, at), tail: pageTitle.value.slice(at) }
})
// Datasets, then the kind's own list where it has one, then this page.
const crumbs = computed(() => {
  if (!current.value) return []
  const kind = isRun.value
    ? [{ label: 'Run records', to: { name: 'datasets', query: { type: 'process-run,workflow-run' } } }]
    : crateType.value === 'profile' ? [{ label: 'Profiles', to: { name: 'profiles' } }] : []
  return [...kind, { label: pageTitle.value }]
})
// Show results opens the results folder in the record's group, on the node that holds it, with only
// this run's files. An output without a node in its id was written where the run ran.
const { endpoint: s3Endpoint } = useS3()
const runResults = computed(() => {
  const run = runProvenance.value
  const folder = run ? resultsFolder(run, s3Endpoint.value) : null
  if (!run || !folder) return null
  const route = folderRoute(folder.bucket, folder.prefix, groupId.value)
  const node = parseDataIdentity(run.outputs[0], s3Endpoint.value).arn?.nodeId ?? run.site?.nodeId
  return { ...route, query: { ...route.query, ...(isLocalNode(node) ? {} : { node }), ...(run.runId ? { run: run.runId } : {}) } }
})
// The record's own card in its provenance: its results, their folder and where the run ran.
const runRecord = computed(() => {
  const run = runProvenance.value
  if (!run?.outputs.length) return null
  const folder = resultsFolder(run, s3Endpoint.value)
  const path = folder ? `${folder.bucket}/${folder.prefix ? `${folder.prefix}/` : ''}` : ''
  const where = run.site?.nodeId ? displayName(run.site.nodeId) : ''
  const holder = parseDataIdentity(run.outputs[0], s3Endpoint.value).arn?.nodeId
  return { files: run.outputs.length, path, node: holder ? displayName(holder) : where, to: runResults.value, runId: run.runId, where }
})

// The page paints once the registry entry and the crate have both answered;
// a save or a provenance poll later refreshes in place.
const painted = useFirstPaint(
  () => docState.value !== 'loading' && !(docState.value === 'found' && loadingCrate.value),
  () => detailId.value,
)

providePageContext(() => {
  const summary = fetchedSummary.value
  const doc = current.value
  if (!summary && !doc) return null
  const graph = (currentCrate.value as { '@graph'?: unknown[] })?.['@graph']
  return {
    kind: 'dataset',
    title: doc?.title ?? summary?.document_path ?? '',
    details: {
      'document id': summary?.document_id ?? doc?.ulid ?? '',
      path: currentPath.value,
      group: summary?.group_id ?? doc?.realmId ?? '',
      profile: profileName.value,
      visibility: summary ? (summary.public ? 'public' : 'private') : '',
      entities: Array.isArray(graph) ? String(graph.length) : '',
    },
  }
})

// Overview, Provenance, History and the raw JSON-LD; an old link to the graph tab opens the graph.
provideTabActions()
const routeTab = useRouteTab(['overview', 'graph', 'provenance', 'history', 'jsonld'], 'overview')
const history = useDatasetHistory(
  detailId,
  () => docState.value === 'found' && Boolean(currentUser.value),
  () => routeTab.value === 'history',
)
const historySupported = history.supported
// History needs a signed-in reader and a node with the versions routes.
const historyShown = computed(() => Boolean(currentUser.value) && historySupported.value !== false)
const tab = computed({
  get: () => ((routeTab.value === 'history' && !historyShown.value) || routeTab.value === 'graph' ? 'overview' : routeTab.value),
  set: (next: string) => (routeTab.value = next),
})

// The overview shows every section at once. The entities show as lists or as one graph, kept in
// `?entities=`; an old graph tab or area link opens the graph.
const facts = computed(() => aboutFacts(currentCrate.value))
const actionCount = computed(() => crateActions(currentCrate.value).length)
const routeEntities = useRouteTab(['list', 'graph'], 'list', 'entities')
const entityView = computed({
  get: () => (routeTab.value === 'graph' || route.query.seg === 'graph' ? 'graph' : routeEntities.value),
  // Only the overview offers the switch, so it also drops an old `tab` or `seg` link.
  set: (next: string) => void router.replace({ query: { ...route.query, tab: undefined, seg: undefined, entities: next === 'graph' ? next : undefined } }),
})
const entityOptions = [
  { value: 'list', label: 'List', icon: List },
  { value: 'graph', label: 'Graph', icon: ChartNetwork },
]
// Without a list of entities above, Details offers the graph and the page goes to it.
async function showGraph() {
  await router.replace({ query: { ...route.query, entities: 'graph' } })
  await nextTick()
  document.getElementById('entities-heading')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
const hasEntities = computed(() => {
  const view = presentation.value
  return Boolean(view.people.length + view.organizations.length + view.entities.length + view.comments.length + subcrateIris.value.size)
})
const software = computed(() => presentation.value.entities.filter((entity) => entity.kind === 'software'))
const otherEntities = computed(() => presentation.value.entities.filter((entity) => entity.kind !== 'places' && entity.kind !== 'software'))
// People and places stand in their own cards; the list below names only the rest.
const listed = computed(() => Boolean(subcrateIris.value.size + software.value.length + otherEntities.value.length + presentation.value.comments.length))
// Short sections pair up on wide screens as equal-height cards; an empty cell takes no room.
const cell = 'flex min-w-0 flex-col empty:hidden [&>section]:flex [&>section]:flex-1 [&>section]:flex-col [&>section>.surface]:flex-1'
// A card whose partner cell is empty spans both columns, so no card stands alone at half width.
const first = 'lg:[&:has(+:empty)]:col-span-2'
const second = 'lg:[:empty+&]:col-span-2'
const showCrateExport = ref(false)
const showPublish = ref(false)
const repositoryLinks = ref<InstanceType<typeof RepositoryLinksSection> | null>(null)
// The Repositories section loads the links; null means unknown.
const repositoryList = ref<RepositoryLink[] | null>(null)
watch([detailId, sessionEpoch], () => (repositoryList.value = null))
const published = computed(() => publishedLinks(repositoryList.value))
const subtitle = computed(() => Boolean((current.value && !runEnded.value) || runStateLabel.value || projectCrate.value || bylineShown.value || published.value.length))
const showPublished = ref(false)

async function manageRepositories() {
  showPublished.value = false
  tab.value = 'overview'
  await nextTick()
  repositoryLinks.value?.$el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
}
const showDelete = ref(false)
const deleteError = ref<string | null>(null)

async function confirmDelete() {
  if (!current.value) return
  deleteError.value = null
  try {
    await deleteMetadataDocument(current.value.ulid)
    showDelete.value = false
    router.push({ name: 'datasets' })
  } catch (err) {
    deleteError.value = errorMessage(err)
  }
}

async function onSaved(summary?: MetadataDocumentSummary) {
  if (summary) fetchedSummary.value = summary
  await fetchCrate(detailId.value)
}

// Header import and raw view both drive the crate section on the JSON-LD tab.
const crateSection = ref<InstanceType<typeof CrateImportExport> | null>(null)
const details = ref<InstanceType<typeof DatasetDetails> | null>(null)
// The section exists only once its tab is open, so what to open there waits for it.
let crateOpens: 'openImport' | 'openRaw' = 'openRaw'
function openCrate(part: 'openImport' | 'openRaw') {
  if (tab.value === 'jsonld') return crateSection.value?.[part]()
  crateOpens = part
  tab.value = 'jsonld'
}
watch(tab, async (value) => {
  const part = crateOpens
  crateOpens = 'openRaw'
  if (value !== 'jsonld') return
  await nextTick()
  crateSection.value?.[part]()
}, { immediate: true })

// Cite: authors, year, title, publisher and the DOI, or else this page's address.
const showCite = ref(false)
const showShare = ref(false)
const shareTarget = computed<ShareTarget>(() => ({ kind: 'dataset', dataset_id: detailId.value }))
// The link is made on the node that holds the files, so a visitor can list them there.
const shareNode = computed(() => {
  const node = soleNode(crateGraph(currentCrate.value).map((entity) => String(entity['@id'])))
  return node && !isLocalNode(node) ? node : null
})
/** The registered address of the persistent ID, once the About section has read it. */
const persistentId = ref<string | null>(null)
watch([detailId, sessionEpoch], () => (persistentId.value = null))
// The About section stands in the Overview only, so Cite reads the ID itself on another tab.
watch([detailId, tab, sessionEpoch], async ([id, shownTab], _before, onCleanup) => {
  if (!id || shownTab === 'overview' || persistentId.value) return
  let current = true
  onCleanup(() => (current = false))
  const [pid] = await listPersistentIds(id, { baseUrl: apiBaseUrl.value, token: authToken.value }).catch(() => [])
  if (current && pid?.state === 'active') persistentId.value = pid.value ?? graphIriFor(id)
}, { immediate: true })
const citation = computed(() => {
  const root = crateGraph(currentCrate.value).find((entity) => entity['@id'] === crateRootId(currentCrate.value))
  const publisher = presentation.value.organizations.find((entity) => entity.roles.includes('Publisher'))?.name
  return citationText({
    authors: bylineOf(currentCrate.value).map((entry) => entry.name),
    year: (stringProp(root?.datePublished) ?? '').slice(0, 4),
    title: pageTitle.value,
    publisher: publisher ?? '',
    link: facts.value.doi ?? persistentId.value ?? new URL(router.resolve({ name: 'dataset', params: { id: detailId.value } }).href, window.location.origin).href,
  })
})

const infoEntityId = ref('')
const infoOpen = ref(false)
const previewOpen = ref(false)
const previewTarget = ref<{ bucket: string; key: string; name: string; size?: number; contentType?: string } | null>(null)

function openPreview(target: { bucket: string; key: string; name: string; size?: number; contentType?: string }) {
  previewTarget.value = target
  previewOpen.value = true
}

function openInfo(entityId: string) {
  infoEntityId.value = entityId
  infoOpen.value = true
}

// A jump lands on an overview section, so the overview has to show the entity lists.
function jumpTo(entityId: string) {
  entityView.value = 'list'
  jumpEntity(entityId)
}
</script>

<template>
  <div>
    <PageHeader
      :title="pageTitle"
      :crumbs="crumbs"
      :docs="{ topic: 'datasets', section: 'The bundle is an RO-Crate' }"
    >
      <template v-if="current" #leading><DatasetTile :doc="current" size="xl" class="self-start sm:mt-0.5" /></template>
      <!-- How a finished run ended stands at the last word of its title, so it never wraps alone. -->
      <template v-if="runEnded" #title>{{ titleParts.head }}<span class="whitespace-nowrap">{{ titleParts.tail }}<CrateTypeBadge mark :type="crateType" :crate="currentCrate" class="ml-2.5 align-[-0.15em]" /></span></template>
      <!-- The breadcrumb already names a run record, so its type needs no line. -->
      <template v-if="subtitle" #description>
        <span class="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <CrateTypeBadge v-if="current && !runEnded" :type="crateType" :crate="currentCrate" />
          <StatusPill v-if="runStateLabel" :state="runStateLabel" />
          <span v-if="projectCrate" class="text-xs">Project dataset</span>
          <span v-if="bylineShown" class="min-w-0 text-foreground">
            <template v-if="isRun">Run by </template>
            <template v-for="(person, index) in bylineNames" :key="person.id">
              <button type="button" class="inline-block max-w-[20rem] truncate align-bottom text-primary hover:underline" :title="person.name" @click="openInfo(person.id)">{{ person.name }}</button><template v-if="index < bylineNames.length - 1">, </template>
            </template>
          </span>
          <button v-if="published.length" type="button" class="rounded-full" aria-label="Published. Show where this dataset is published" @click="showPublished = true">
            <Badge state variant="success" class="cursor-pointer hover:opacity-80">Published</Badge>
          </button>
        </span>
      </template>
      <template #actions>
        <DatasetActions
          :state="state"
          :run="isRun"
          :results="runResults"
          @cite="showCite = true"
          @share="showShare = true"
          @export="showCrateExport = true"
          @import="openCrate('openImport')"
          @publish="showPublish = true"
          @raw="openCrate('openRaw')"
          @delete="deleteError = null; showDelete = true"
        />
      </template>
    </PageHeader>

    <div class="w-full space-y-8 page-x py-6">
      <DatasetDetailSkeleton v-if="!painted" />

      <template v-else-if="docState === 'found'">
        <Tabs :model-value="tab" @update:model-value="(value: string) => (tab = value)">
          <TabRow>
            <TabsList aria-label="Dataset views">
              <TabsTrigger value="overview" :icon="LayoutDashboard">Overview</TabsTrigger>
              <TabsTrigger value="provenance" :icon="Waypoints">Provenance</TabsTrigger>
              <TabsTrigger v-if="historyShown" value="history" :icon="HistoryIcon">History</TabsTrigger>
              <TabsTrigger value="jsonld" :icon="Braces">JSON-LD</TabsTrigger>
            </TabsList>
          </TabRow>
        </Tabs>

        <DatasetProvenance
          v-if="tab === 'provenance'"
          :state="state"
          :document-id="detailId"
          :title="current?.title || fetchedSummary?.document_path || 'Dataset'"
          :record="runRecord"
        />

        <DatasetHistory v-if="tab === 'history'" :history="history" :state="state" />

        <CrateImportExport
          v-if="tab === 'jsonld'"
          ref="crateSection"
          :crate="currentCrate"
          :document-id="detailId"
          :can-import="canWrite"
          :is-public="fetchedSummary?.public"
          :group-id="fetchedSummary?.group_id"
          @imported="onSaved"
        />

        <template v-if="tab === 'overview'">
          <Notice v-if="history.conflicts.value.length && historyShown" tone="warning">
            <strong>{{ history.conflicts.value.length === 1 ? '1 unresolved change' : `${history.conflicts.value.length} unresolved changes` }}.</strong>
            Another node saved at the same time.
            <button type="button" class="text-primary hover:underline" @click="tab = 'history'">{{ canWrite ? 'Review' : 'View' }} them in History</button>
          </Notice>
          <DatasetAbout :state="state" @open="openInfo" @persistent-id="(address: string | null) => (persistentId = address)" />

          <DatasetFiles :state="state" :run="runProvenance" @preview="openPreview" @info="openInfo" />

          <div class="hidden gap-6 has-[>:not(:empty)]:grid lg:grid-cols-2">
            <div :class="[cell, first]"><PeoplePlaces :state="state" part="people" @open="openInfo" /></div>
            <div :class="[cell, second]"><PeoplePlaces :state="state" part="places" @open="openInfo" /></div>
          </div>

          <div v-if="runProvenance || actionCount" class="space-y-8">
            <RunProvenancePanel v-if="runProvenance" :run="runProvenance" :document-id="detailId" :published="current?.createdAt" />
            <CrateRuns
              :crate="currentCrate"
              :skip="runProvenance?.actionId"
              :title="runProvenance ? 'Other runs' : 'Runs'"
              @open="openInfo"
            />
          </div>

          <div>
            <SectionHeading
              v-if="(hasEntities && listed) || entityView === 'graph'"
              id="entities-heading"
              title="Related items"
              :icon="Shapes"
              :info="entityView === 'graph' ? 'Click a node to see its links, double-click to open it.' : undefined"
            >
              <template #actions>
                <OptionToggle
                  :model-value="entityView"
                  :options="entityOptions"
                  aria-label="Show the related items as"
                  @update:model-value="(value: string) => (entityView = value)"
                />
              </template>
            </SectionHeading>
            <div class="grid gap-6 lg:grid-cols-2">
              <template v-if="entityView === 'list'">
                <div :class="[cell, first]">
                  <SubcratesSection v-if="subcrateIris.size" :crate="currentCrate" :document-id="detailId" :can-write="Boolean(current) && canWrite" />
                </div>
                <div :class="[cell, second]"><DatasetRelated :state="state" /></div>
                <div :class="[cell, first]">
                  <ContextSection title="Software" :icon="Wrench" :entities="software" :comments="[]" :highlight-id="highlightId" @jump="jumpEntity" />
                </div>
              </template>
              <DatasetGraph v-else :state="state" hide-heading class="lg:col-span-2" @open="openInfo" />
              <div :class="[cell, entityView === 'list' ? second : 'lg:col-span-2']">
                <DatasetDetails
                  ref="details"
                  :state="state"
                  :links="repositoryList"
                  :graph="hasEntities && entityView === 'list' && !listed"
                  @graph="showGraph"
                />
              </div>
              <div v-if="entityView === 'list'" :class="[cell, 'lg:col-span-2']">
                <ContextSection :entities="otherEntities" :comments="presentation.comments" :highlight-id="highlightId" @jump="jumpEntity" />
              </div>
            </div>
          </div>
        </template>

        <!-- Stays mounted on every tab: the header badge needs its links. -->
        <RepositoryLinksSection
          v-if="fetchedSummary && currentUser"
          ref="repositoryLinks"
          :class="{ hidden: tab !== 'overview' || !shown('repositories') }"
          :document-id="detailId"
          :group-id="fetchedSummary.group_id"
          :can-write="canWrite"
          @publish="showPublish = true"
          @settled="details?.reload()"
          @links="(list: RepositoryLink[] | null) => (repositoryList = list)"
        />
      </template>

      <EmptyState
        v-else-if="docState === 'preparing'"
        :title="acceptedPreparing ? 'Accepted, preparing dataset' : 'Preparing dataset'"
        :description="detailId"
      >
        <Button variant="outline" size="sm" :disabled="resolvingDoc" @click="resolveDoc(detailId)">
          {{ resolvingDoc ? 'Checking…' : 'Retry' }}
        </Button>
      </EmptyState>

      <EmptyState
        v-else-if="docState === 'not-found'"
        :title="currentUser ? 'This dataset does not exist, was deleted, or you may not read it.' : 'This dataset is not public, or it does not exist.'"
        :description="currentUser ? detailId : 'Sign in to see it if you have access.'"
      >
        <Button v-if="!currentUser" size="sm" @click="requestSignIn({ redirectTo: route.fullPath })"><LogIn class="h-4 w-4" /> Sign in</Button>
        <Button variant="outline" as-child>
          <RouterLink :to="{ name: 'datasets' }"><ArrowLeft class="h-4 w-4" /> Datasets</RouterLink>
        </Button>
      </EmptyState>

      <EmptyState
        v-else-if="docState === 'forbidden'"
        title="This dataset is not public"
        :description="currentUser ? 'Sign in with an authorized account' : 'Sign in with an authorized account'"
      >
        <Button variant="outline" as-child>
          <RouterLink :to="{ name: 'datasets' }"><ArrowLeft class="h-4 w-4" /> Datasets</RouterLink>
        </Button>
      </EmptyState>

      <ErrorPanel
        v-else-if="docState === 'error'"
        :message="docError ?? 'Dataset unavailable'"
        @retry="resolveDoc(detailId)"
      />
    </div>

    <PreviewPane
      v-if="previewTarget"
      v-model:open="previewOpen"
      :bucket="previewTarget.bucket"
      :object-key="previewTarget.key"
      :name="previewTarget.name"
      :size="previewTarget.size"
      :content-type="previewTarget.contentType"
    />

    <DataEntityDialog
      v-model:open="infoOpen"
      :crate="fullCrates[detailId] ?? current?.roCrate"
      :entity-id="infoEntityId"
      :profile="currentProfile"
      :document-id="detailId"
      @jump="jumpTo"
    />

    <CiteDialog v-model:open="showCite" :citation="citation" />
    <ShareLinkDialog v-model:open="showShare" :target="shareTarget" :node-id="shareNode" :name="current?.title ?? 'dataset'" />
    <CrateTransferDialog v-model:open="showCrateExport" :document-id="detailId" :document-path="currentPath" />
    <RepositoryPublishDialog
      v-if="fetchedSummary"
      v-model:open="showPublish"
      :document-id="detailId"
      :group-id="fetchedSummary.group_id"
      @linked="repositoryLinks?.reload()"
    />
    <PublishedDialog
      v-model:open="showPublished"
      :links="published"
      :hide-manage="!shown('repositories')"
      @manage="manageRepositories"
    />

    <Dialog :open="showDelete" @update:open="(v: boolean) => (showDelete = v)">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="Trash2" danger>Delete dataset</DialogTitle>
          <DialogDescription>
            Deletes <span class="font-medium text-foreground">{{ current?.title }}</span>
            (<span class="font-mono text-xs">{{ currentPath }}</span>) and its RO-Crate from datasets. Referenced files are not touched.
            <RouterLink
              :to="{ name: 'docs', params: { topic: 'data-and-deletion' } }"
              class="font-medium text-primary hover:underline"
            >Learn more</RouterLink>
          </DialogDescription>
        </DialogHeader>
        <Notice v-if="deleteError" tone="error">{{ deleteError }}</Notice>
        <DialogFooter>
          <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
          <Button variant="destructive" :disabled="saving" @click="confirmDelete">{{ saving ? 'Deleting…' : 'Delete' }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
