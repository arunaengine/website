<script setup lang="ts">
// One settings page per bucket: a summary line, the description and releases, where its data
// goes (Storage), who may read it, its encryption and how files got in. Policy parts are gated
// by what the node will let this viewer write.
import OverviewCell from '@/components/dashboard/OverviewCell.vue'
import { ArrowLeftRight, ClipboardCheck, Files, FolderOpen, HardDrive, LayoutDashboard, Lock, Package, Server, Users } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import TabRow from '@/components/data/TabRow.vue'
import { provideTabActions } from '@/components/data/tabActions'
import BucketAccessTab from '@/components/storage/BucketAccessTab.vue'
import BucketBackendTab from '@/components/storage/BucketBackendTab.vue'
import BucketCheckSection from '@/components/storage/BucketCheckSection.vue'
import BucketLinkNote from '@/components/storage/BucketLinkNote.vue'
import BucketComplianceSection from '@/components/storage/BucketComplianceSection.vue'
import BucketDeleteSection from '@/components/storage/BucketDeleteSection.vue'
import GrantGuide from '@/components/distributed/GrantGuide.vue'
import BucketNodesTab from '@/components/storage/BucketNodesTab.vue'
import BucketEncryptionTab from '@/components/storage/BucketEncryptionTab.vue'
import BucketPolicySection from '@/components/storage/BucketPolicySection.vue'
import BucketSafetyCells from '@/components/storage/BucketSafetyCells.vue'
import DistributionOverview from '@/components/storage/DistributionOverview.vue'
import SetDeleteSection from '@/components/storage/SetDeleteSection.vue'
import BucketSources from '@/components/storage/BucketSources.vue'
import LinkedDatasets from '@/components/data/LinkedDatasets.vue'
import BucketMetadataSection from '@/components/storage/BucketMetadataSection.vue'
import TransfersTab from '@/components/storage/TransfersTab.vue'
import { useAruna } from '@/composables/useAruna'
import { activeGroupId, setActiveGroup } from '@/composables/useGroupSelection'
import { distinctHolders, lookupBuckets } from '@/composables/useBucketCount'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { useBucketDistribution } from '@/composables/useBucketDistribution'
import { useTableBuckets } from '@/composables/useTableBuckets'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useRouteTab } from '@/composables/useRouteTab'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { useS3 } from '@/composables/useS3'
import { isMulti } from '@/lib/distribution'
import { hasGroupWrite, isGroupAdmin } from '@/lib/groupAdmin'
import { countedFromCopy, type BucketSearchHit, type BucketUsageResponse, type GroupDetailResponse } from '@/lib/api'
import { errorMessage, formatBinary, formatNumber } from '@/lib/utils'

const route = useRoute()
const router = useRouter()
const { currentUser, getGroup, getBucketUsage, isRealmAdmin, myGroups, searchBuckets, sessionEpoch } = useAruna()
const { shown } = usePortalFeatures()
const { activeContext } = useS3()
const realmNodes = useRealmNodes()

const bucket = computed(() => String(route.params.bucketId ?? ''))
const nodeId = computed(() => {
  const value = route.query.node
  return typeof value === 'string' && value && !realmNodes.isLocalNode(value) ? value : null
})
const groupId = computed(() => {
  const value = route.query.group
  if (typeof value === 'string' && value) return value
  return activeContext.value?.groupId ?? null
})

// A link without a node names a bucket of any node: the realm's bucket search names its holder.
// Two buckets of one name, or a search some node did not answer, need the person to choose the
// node; until then nothing is asked or changed. A distributed bucket is one choice for all members.
const resolving = ref(false)
const resolveError = ref<string | null>(null)
const resolveAgain = ref(0)
const choices = ref<{ holders: BucketSearchHit[]; hits: BucketSearchHit[]; partial: boolean } | null>(null)
let resolveRun = 0
watch([bucket, () => route.query.node, groupId, sessionEpoch, resolveAgain], async ([name, node, scope]) => {
  const run = ++resolveRun
  resolving.value = false
  resolveError.value = null
  choices.value = null
  if (node || !name) return
  resolving.value = true
  let lookup: Awaited<ReturnType<typeof lookupBuckets>>
  // A link may carry a group that only reads the bucket; then the realm search names its owner.
  let scoped = Boolean(scope)
  try {
    lookup = await lookupBuckets(searchBuckets, name, { groupId: scope || undefined })
    if (scoped && !lookup.hits.length && run === resolveRun) {
      lookup = await lookupBuckets(searchBuckets, name)
      scoped = false
    }
  } catch (cause) {
    if (run !== resolveRun) return
    resolveError.value = errorMessage(cause)
    resolving.value = false
    return
  }
  if (run !== resolveRun) return
  const holders = distinctHolders(lookup.hits, realmNodes.isLocalNode)
  const holder = holders.length === 1 && lookup.complete ? holders[0] : null
  // The owner's group replaces the link's only when the user is a member of it.
  const member = (id: string | undefined) => Boolean(id) && myGroups.value.some((entry) => entry.id === id)
  const owner = scoped || !holder || (scope && !member(holder.group_id)) ? scope : holder.group_id
  if (!holder) choices.value = { holders, hits: lookup.hits, partial: !lookup.complete }
  else if (!realmNodes.isLocalNode(holder.node_id)) {
    await router.replace({ query: { ...route.query, node: holder.node_id, group: owner } })
  } else if (owner && owner !== scope) {
    // Without an S3 session the link is the only place the group of a local bucket comes from.
    await router.replace({ query: { ...route.query, group: owner } })
  }
  if (run === resolveRun) resolving.value = false
}, { immediate: true })
function choose(hit: BucketSearchHit) {
  void router.replace({ query: { ...route.query, node: hit.node_id, group: hit.group_id || groupId.value } })
}
function choiceLabel(hit: BucketSearchHit): string {
  if (!hit.set_id) return realmNodes.displayName(hit.node_id)
  const members = new Set(choices.value?.hits.filter((other) => other.set_id === hit.set_id).map((other) => other.node_id)).size
  return `${realmNodes.displayName(hit.node_id)}, stored on ${formatNumber(members)} nodes`
}
// Nothing is asked about the bucket until its node is known.
const knownBucket = computed(() => (resolving.value || resolveError.value || choices.value ? '' : bucket.value))

// Keep the portal switcher aligned with the storage page's resolved group when the viewer belongs to it.
watch([knownBucket, groupId, myGroups], ([known, id]) => {
  if (known && id && myGroups.value.some((entry) => entry.id === id)) setActiveGroup(id)
}, { immediate: true })

// A group picked in the top bar opens that group's bucket list. The sync above only moves the
// switcher onto this page's group, so a switch to any other group is the person's own choice.
watch(activeGroupId, (next, previous) => {
  const own = groupId.value
  if (!knownBucket.value || !own || !previous || !next || next === own) return
  void router.push({ name: 'buckets', query: { group: next } })
})

// The group decides the admin tabs; a failed read says so instead of hiding them unseen.
const group = ref<GroupDetailResponse | null>(null)
const groupError = ref<string | null>(null)
let groupRun = 0
async function loadGroup() {
  const run = ++groupRun
  const id = groupId.value
  group.value = null
  groupError.value = null
  if (!id) return
  try {
    const found = await getGroup(id)
    if (run === groupRun) group.value = found
  } catch (cause) {
    if (run === groupRun) groupError.value = errorMessage(cause)
  }
}
watch(groupId, loadGroup, { immediate: true })

// A bucket of this node that is stored on more nodes, as the node reports it. A table bucket
// has no distribution, so its node is not asked; an unread kind waits, a failed read asks.
const tableBuckets = useTableBuckets()
watch([knownBucket, groupId, nodeId], ([name, scope, node]) => tableBuckets.ensureBucket(name, scope, node), { immediate: true })
const notDistributed = computed<boolean | null>(() => {
  if (!knownBucket.value || !groupId.value) return false
  const kind = tableBuckets.kindOf(knownBucket.value, groupId.value, nodeId.value)
  if (kind) return kind === 'table'
  return tableBuckets.failure(groupId.value, nodeId.value, knownBucket.value) ? false : null
})
const distribution = useBucketDistribution(knownBucket, nodeId, notDistributed)
const tableBucket = computed(() => Boolean(knownBucket.value && groupId.value)
  && tableBuckets.kindOf(knownBucket.value, groupId.value, nodeId.value) === 'table')
const live = computed(() => distribution.view.value)
const nodes = computed(() => live.value ?? undefined)
const nodesTab = computed(() => Boolean(nodes.value && isMulti(nodes.value)))
// Who keeps the bucket's sources and imports: every member of a distributed bucket, else its node.
const ownerNodes = computed<(string | null)[] | null>(() => {
  const members = live.value?.members.map((member) => member.nodeId) ?? []
  if (members.length) return [...new Set(members)].map((id) => (realmNodes.isLocalNode(id) ? null : id))
  return distribution.state.value === 'loading' ? null : [nodeId.value]
})
const canAdminGroup = computed(() => isGroupAdmin(group.value, currentUser.value?.id ?? ''))
// Storage routing and the check of the files ask below the group's admin path.
const canAdminStorage = computed(() => Boolean(group.value && hasGroupWrite(group.value, `/${group.value.realm_id}/g/${group.value.group_id}/admin/**`, currentUser.value?.id ?? '')))
// A viewer of the bucket's group reads these settings and changes none of them.
const writableGroups = useWorkflowGroups()
const readsOnly = computed(() => Boolean(groupId.value) && writableGroups.groups.value.some((entry) => entry.group_id === groupId.value) && !writableGroups.canWrite(groupId.value))
// Deleting needs write in the group; a viewer or a person outside the group gets no Delete bucket.
const mayChange = computed(() => !groupId.value || writableGroups.canWrite(groupId.value))
// The node of the bucket answers for its settings, so they show for a bucket of any node.
const backendVisible = computed(() => canAdminStorage.value)
const placementVisible = computed(() => canAdminGroup.value || isRealmAdmin.value)
// The member nodes of a distributed bucket; each keeps its own storage rules and placement default.
const memberNodes = computed(() => [...new Set(live.value?.members.map((member) => member.nodeId) ?? [])])
// The default is applied where a range is written, so coordinators come first and are read from.
const placementNodes = computed<(string | null)[]>(() => {
  if (!memberNodes.value.length) return [nodeId.value]
  const coordinators = live.value?.ranges.map((range) => range.coordinator) ?? []
  const ordered = [...new Set([...coordinators, ...memberNodes.value])]
  return ordered.map((id) => (realmNodes.isLocalNode(id) ? null : id))
})
// A hidden feature loses its tab trigger only; a deep link still opens the tab.
const placementTrigger = computed(() => placementVisible.value && shown('placement'))

// Storage holds the backend rules, placement and the file check; old links to their tabs land there.
const storageVisible = computed(() => backendVisible.value || placementVisible.value)
const TAB_IDS = ['overview', 'nodes', 'storage', 'backend', 'placement', 'access', 'encryption', 'transfers']
provideTabActions()
const routeTab = useRouteTab(TAB_IDS, 'overview')
const tabs = computed(() => [
  { value: 'overview', label: 'Overview', icon: LayoutDashboard },
  ...(nodesTab.value ? [{ value: 'nodes', label: 'Nodes', icon: Server }] : []),
  ...(backendVisible.value || placementTrigger.value ? [{ value: 'storage', label: 'Storage', icon: HardDrive }] : []),
  ...(groupId.value ? [{ value: 'access', label: 'Access', icon: Users }] : []),
  { value: 'encryption', label: 'Encryption', icon: Lock },
  { value: 'transfers', label: 'Sources and transfers', icon: ArrowLeftRight },
])
// The page of the manual that explains the open section.
const DOCS: Record<string, { topic: string; section?: string }> = {
  overview: { topic: 'where-data-lives', section: 'Buckets' },
  storage: { topic: 'where-data-lives', section: 'Storage backend' },
  access: { topic: 'data-and-deletion', section: 'Public access' },
  encryption: { topic: 'encrypted-buckets' },
  transfers: { topic: 'where-data-lives', section: 'Syncs' },
}
const tab = computed({
  get() {
    const value = routeTab.value === 'backend' || routeTab.value === 'placement' ? 'storage' : routeTab.value
    if (value === 'nodes' && !nodesTab.value) return 'overview'
    if (value === 'storage' && !storageVisible.value) return 'overview'
    if (value === 'access' && !groupId.value) return 'overview'
    return value
  },
  set(next: string) {
    routeTab.value = next
  },
})

// The summary line: size, files and the nodes; delete markers and open uploads only when there are any.
const usage = ref<BucketUsageResponse | null>(null)
const usageFailed = ref(false)
let usageRun = 0
watch([knownBucket, nodeId, sessionEpoch], async ([name, node]) => {
  const run = ++usageRun
  usage.value = null
  if (!name) return
  usageFailed.value = false
  const counted = await getBucketUsage(name, node).catch(() => null)
  if (run !== usageRun) return
  usage.value = counted
  usageFailed.value = !counted
}, { immediate: true })
const plural = (count: number, one: string, many: string) => `${formatNumber(count)} ${count === 1 ? one : many}`
// Where the bucket is stored, in the header of every tab.
const place = computed(() => {
  const where = memberNodes.value.length ? memberNodes.value : [nodeId.value]
  const names = where.map((id) => realmNodes.displayName(id ?? realmNodes.localNodeId.value))
  return names[0] ? `On ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}` : ''
})

const browserLink = computed(() => ({
  name: 'bucket',
  params: { bucketId: bucket.value },
  query: {
    ...(nodeId.value ? { node: nodeId.value } : {}),
    ...(groupId.value ? { group: groupId.value } : {}),
  },
}))
</script>

<template>
  <div>
    <PageHeader
      title="Bucket settings"
      :icon="Package"
      :crumbs="[{ label: bucket, to: browserLink }, { label: 'Settings' }]"
      :docs="DOCS[tab] ?? DOCS.overview"
    >
      <template v-if="!resolving && !choices && place" #description>Stored {{ place.replace('On', 'on') }}</template>
      <template #actions>
        <Button variant="outline" size="sm" as-child><RouterLink :to="browserLink"><FolderOpen class="h-4 w-4" /> Open files</RouterLink></Button>
      </template>
    </PageHeader>

    <Spinner v-if="resolving" label="Finding the node of this bucket" class="m-6" />
    <div v-else-if="resolveError" class="page-x py-6">
      <Notice tone="error">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span>The node of this bucket could not be found: {{ resolveError }}</span>
          <Button variant="outline" size="sm" @click="resolveAgain++">Retry</Button>
        </div>
      </Notice>
    </div>
    <div v-else-if="choices" class="page-x py-6">
      <Notice :tone="choices.partial ? 'warning' : 'info'">
        <p v-if="choices.holders.length > 1">Multiple matches. Choose a node.</p>
        <p v-if="choices.partial">Some nodes unavailable. Choose a node or retry.</p>
        <p v-else-if="!choices.holders.length">No matching bucket</p>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <Button v-for="hit in choices.holders" :key="hit.set_id ?? hit.node_id" variant="outline" size="sm" @click="choose(hit)">
            {{ choiceLabel(hit) }}
          </Button>
          <Button variant="ghost" size="sm" @click="resolveAgain++">Search again</Button>
        </div>
      </Notice>
    </div>
    <Tabs v-else v-model="tab" class="w-full page-x space-y-5 py-6">
      <Notice v-if="groupError" tone="error">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span>The group of this bucket could not be read, so its admin settings are hidden: {{ groupError }}</span>
          <Button variant="outline" size="sm" @click="loadGroup">Retry</Button>
        </div>
      </Notice>
      <TabRow>
        <TabsList aria-label="Bucket settings sections" :picker="tabs">
          <TabsTrigger v-for="entry in tabs" :key="entry.value" :value="entry.value" :icon="entry.icon">{{ entry.label }}</TabsTrigger>
        </TabsList>
      </TabRow>

      <TabsContent value="overview" class="mt-0 space-y-8">
        <Notice v-if="readsOnly" tone="info">You may only read the buckets of {{ group?.display_name || 'this group' }}.</Notice>
        <!-- What the bucket holds; each value leads to the section that explains it. Figures and words
             stand in one size; on a phone they take the line below the icon. -->
        <div v-if="usage && !tableBucket" class="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4 [&_.type-number]:text-2xl [&_.type-number]:leading-9 [&_.type-number]:max-sm:whitespace-nowrap [&_.type-number]:max-sm:pt-1.5 [&_.type-number]:max-sm:text-lg [&_.type-number]:max-sm:leading-7">
          <OverviewCell label="Stored" :icon="HardDrive" :to="tabs.some((entry) => entry.value === 'storage') ? { query: { ...route.query, tab: 'storage' } } : undefined">
            <template #value>{{ usage.complete ? '' : 'at least ' }}{{ formatBinary(usage.logical_bytes) }}</template>
            <span v-if="usage.referenced_bytes">{{ formatBinary(usage.referenced_bytes) }} referenced</span>
            <span v-else-if="usage.complete && !countedFromCopy(usage)">Nothing referenced</span>
            <span v-if="countedFromCopy(usage)">Counted from a copy, may be behind</span>
          </OverviewCell>
          <OverviewCell label="Files" :icon="Files" :to="browserLink">
            <template #value>{{ formatNumber(usage.objects) }}</template>
            <!-- Older versions count toward the size too; a partial count never says there are none. -->
            <span v-if="!usage.complete">At least {{ plural(usage.versions, 'version', 'versions') }}</span>
            <span v-else-if="usage.versions > usage.objects || !countedFromCopy(usage)">{{ usage.versions > usage.objects ? plural(usage.versions, 'version', 'versions') : 'No older versions' }}</span>
          </OverviewCell>
          <BucketSafetyCells :bucket="bucket" :node-id="nodeId" :group-id="groupId" />
        </div>
        <BucketLinkNote v-if="!nodeId" :bucket="bucket" :group-id="groupId" />
        <DistributionOverview v-if="live" :bucket="live" />
        <BucketMetadataSection :bucket="bucket" :node-id="nodeId" :can-admin="canAdminGroup" />
        <LinkedDatasets heading="Linked by datasets" card quiet-empty :target="{ bucket, key: '', folder: true, node: nodeId }" />
        <Notice v-if="distribution.error.value" tone="error">
          How this bucket is stored could not be read: {{ distribution.error.value }}
        </Notice>
        <!-- A bucket still loading or unreadable is not taken for an ordinary one. -->
        <template v-if="mayChange && (live || nodeId || distribution.state.value === 'ordinary')">
          <SetDeleteSection v-if="live" :bucket="live" :admin="canAdminGroup" @changed="distribution.reload" />
          <BucketDeleteSection v-else :bucket="bucket" :group-id="groupId" :node-id="nodeId" :table-bucket="tableBucket" />
        </template>
      </TabsContent>

      <TabsContent v-if="nodes && nodesTab" value="nodes" class="mt-0">
        <BucketNodesTab :bucket="nodes" :admin="canAdminGroup" :busy="distribution.state.value === 'loading'" @reload="distribution.reload" />
      </TabsContent>

      <TabsContent v-if="storageVisible" value="storage" class="mt-0 space-y-8">
        <!-- Each node keeps its own rules, so none are set before the nodes are known. -->
        <Notice v-if="distribution.state.value === 'unavailable'" tone="error">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span>How this bucket is stored could not be read: {{ distribution.error.value }}</span>
            <Button variant="outline" size="sm" @click="distribution.reload">Retry</Button>
          </div>
        </Notice>
        <Spinner v-else-if="distribution.state.value === 'loading'" />
        <template v-else>
          <BucketBackendTab v-if="backendVisible" :bucket="bucket" :group-id="groupId" :node-id="nodeId" :members="memberNodes" />
          <BucketPolicySection
            v-if="placementVisible"
            :bucket="bucket"
            :group-id="groupId"
            :group-name="group?.display_name ?? null"
            :can-publish-for-group="canAdminGroup"
            :can-publish-for-realm="isRealmAdmin && !canAdminGroup"
            :nodes="placementNodes"
          />
        </template>
        <!-- A node without these checks shows no row, and without a row the section goes too. -->
        <section class="hidden has-[[data-check]]:block">
          <SectionHeading title="Existing files" :icon="ClipboardCheck" />
          <div class="surface divide-y divide-border-subtle">
            <!-- The node reports coverage to realm admins only. -->
            <BucketComplianceSection
              v-if="isRealmAdmin"
              :bucket="bucket"
              :node-id="nodeId"
              :can-apply="canAdminGroup || isRealmAdmin"
              blocked-reason="Only group admins of this bucket and realm admins may apply the rules."
            />
            <BucketCheckSection v-if="canAdminStorage" :bucket="bucket" :node-id="nodeId" />
          </div>
        </section>
      </TabsContent>

      <TabsContent v-if="groupId" value="access" class="mt-0 space-y-8">
        <GrantGuide v-if="live?.live" :live="live.live" />
        <BucketAccessTab v-if="groupId" :bucket="bucket" :group-id="groupId" :node-id="nodeId" />
      </TabsContent>

      <TabsContent value="encryption" class="mt-0">
        <BucketEncryptionTab :bucket="bucket" :node-id="nodeId" :group-id="groupId" :table-bucket="tableBucket" />
      </TabsContent>

      <TabsContent value="transfers" class="mt-0 space-y-8">
        <BucketSources :bucket="bucket" :nodes="ownerNodes" :group-id="groupId" />
        <TransfersTab
          :bucket="bucket"
          :node-id="nodeId"
          :owner-nodes="ownerNodes"
          :group-id="groupId"
          :reads-only="!mayChange"
          :focus-sync="typeof route.query.sync === 'string' ? route.query.sync : null"
        />
      </TabsContent>
    </Tabs>
  </div>
</template>
