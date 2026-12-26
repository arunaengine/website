<script setup lang="ts">
import type { Share } from '@/components/ui/ShareBar.vue'
import ShareNames from '@/components/dashboard/ShareNames.vue'
import { fixedShares, foldedShares } from '@/components/dashboard/shareSteps'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import OverviewCell from '@/components/dashboard/OverviewCell.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconButton from '@/components/ui/IconButton.vue'
import IconTile from '@/components/ui/IconTile.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import Input from '@/components/ui/Input.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Select from '@/components/ui/Select.vue'
import PersonAvatar from '@/components/ui/PersonAvatar.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import ComputeAdminPanel from '@/components/compute-admin/ComputeAdminPanel.vue'
import AdminGroupsPanel from '@/components/groups/AdminGroupsPanel.vue'
import JobsPanel from '@/components/jobs/JobsPanel.vue'
import PlacementAdminPanel from '@/components/placement/PlacementAdminPanel.vue'
import DataPlacementPanel from '@/components/storage/DataPlacementPanel.vue'
import PoliciesSection from '@/components/policies/PoliciesSection.vue'
import FederationSettings from '@/components/federation/FederationSettings.vue'
import FeatureDefaults from '@/components/settings/FeatureDefaults.vue'
import RealmAssistant from '@/components/settings/RealmAssistant.vue'
import PluginRegistry from '@/components/plugins/PluginRegistry.vue'
import SecretsPanel from '@/components/secrets/SecretsPanel.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import { useRouteTab } from '@/composables/useRouteTab'
import { hasRealmGrant } from '@/composables/aruna/identity'
import { activeGroupId } from '@/composables/useGroupSelection'
import { adminTabs } from '@/views/adminTabs'
import { onBeforeRouteLeave, RouterLink, useRouter } from 'vue-router'
import { useAruna } from '@/composables/useAruna'
import { nodeInfo, refreshContext, sessionEpoch } from '@/composables/aruna/state'
import { useAuth } from '@/composables/useAuth'
import { useRefresh } from '@/composables/useRefresh'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { featureEnabled } from '@/lib/config'
import { formatBinary, formatNumber, shortUserId } from '@/lib/utils'
import { mapOrder, nodeName } from '@/components/nodes/node-display'
import { countText, useRealmBucketCount } from '@/composables/useBucketCount'
import { apiErrorMessage, listGroupStatistics, type GroupStatistics, type UserSearchHit } from '@/lib/api'
import {
  UNITS, amountToBytes, buildConfig, fieldBytes, seedDraft, text,
  type Draft, type OverrideRow, type QuotaField, type UserCapRow,
} from '@/views/adminQuota'
import { useUserPicker } from '@/composables/useUserPicker'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, Files, Gauge, HardDrive, Plus, Save, Server, ServerCog, ShieldAlert, ShieldCheck, Trash2, TriangleAlert, UserCog, Users } from '@lucide/vue'

const router = useRouter()
const realmNodeCount = computed(() => (realmInfo.value?.nodes ?? []).filter((node) => node.kind !== 'user').length)
const { realmInfo, usageInfo, isRealmAdmin, canManageOnboarding, canManageQuarantine, setRealmQuota, saving, myGroups, discoverableGroups, searchUsers, refresh } = useAruna()
// The three bars show together or not at all: the disk use of each node in the order of the Status
// page, then the files and the data of each group. A node or group that was not read leaves them out.
const groupFigures = ref<GroupStatistics[] | null>(null)
async function readGroupFigures() {
  const { epoch, client } = refreshContext()
  const answer = await listGroupStatistics(client).catch(() => null)
  if (epoch === sessionEpoch.value) groupFigures.value = answer?.groups ?? null
}
const bars = computed<{ disk: Share[]; files: Share[]; groups: Share[] } | null>(() => {
  const nodes = mapOrder((realmInfo.value?.nodes ?? []).filter((node) => node.kind !== 'user'), nodeInfo.value?.node.peer_id)
  const groups = [...(groupFigures.value ?? [])].sort((a, b) => b.logical_bytes - a.logical_bytes)
  if (!nodes.length || !groups.length || nodes.some((node) => node.info?.utilization?.storage_bytes_used == null)) return null
  return {
    disk: fixedShares(nodes.map((node) => ({ label: nodeName(node), value: node.info!.utilization!.storage_bytes_used, text: formatBinary(node.info!.utilization!.storage_bytes_used) }))),
    files: foldedShares(fixedShares(groups.map((group) => ({ label: group.display_name, value: group.objects, text: formatNumber(group.objects) }))), 0, 'groups', formatNumber),
    groups: foldedShares(fixedShares(groups.map((group) => ({ label: group.display_name, value: group.logical_bytes, text: formatBinary(group.logical_bytes) }))), 0, 'groups', formatBinary),
  }
})
const storedByGroups = computed(() => (groupFigures.value ?? []).reduce((sum, group) => sum + group.logical_bytes, 0))
const realmBuckets = useRealmBucketCount(computed(() => usageInfo.value?.realm))
const { isAuthenticated, authPending } = useAuth()
// Shared realm directory: resolves saved user-cap ids to display names so rows
// show a handle instead of the raw {ulid}@{realm} identity.
const { resolveUsers, cachedUser } = useUserDirectory()

// The header refresh reads the lists of the open tab again too.
const panelRevision = ref(0)
const { busy: refreshBusy, refresh: onRefresh } = useRefresh(() => {
  panelRevision.value++
  return refresh()
})

// Record placement and data placement are tabs of this view (config-gated);
// the legacy /app/admin/placement route redirects here with ?tab=placement.
const placementAdminEnabled = featureEnabled('placementAdmin')
const policiesEnabled = featureEnabled('policies')

const tabs = adminTabs({ placement: placementAdminEnabled, policies: policiesEnabled, jobs: featureEnabled('jobs'), plugins: true })
const tab = useRouteTab(
  tabs.map((entry) => entry.id),
  'realm',
)
watch([tab, isRealmAdmin, panelRevision, sessionEpoch], () => {
  if (tab.value === 'realm' && isRealmAdmin.value) void readGroupFigures()
}, { immediate: true })
// The node whose secrets the second list holds is the one that answers.
const secretsNode = computed(() => {
  const node = (realmInfo.value?.nodes ?? []).find((entry) => entry.node_id === nodeInfo.value?.node.peer_id)
  return node ? nodeName(node) : 'this node'
})
const activeGroup = computed(() => myGroups.value.find((group) => group.id === activeGroupId.value))
// The docs button stands on every tab and follows it, to the page on the realm without a closer one.
const REALM_DOCS = { topic: 'realm-nodes-groups', section: 'Nodes and the realm' }
const TAB_DOCS: Record<string, { topic: string; section?: string }> = {
  groups: { topic: 'realm-nodes-groups', section: 'Groups own your work' },
  compute: { topic: 'data-to-compute', section: 'How placement is decided' },
  assistant: { topic: 'assistant', section: 'Bring your own provider' },
  jobs: { topic: 'states-and-retry', section: 'State meanings' },
  placement: { topic: 'data-to-compute', section: 'Placement policies and record placement' },
  'data-placement': { topic: 'where-data-lives', section: 'Placement policies' },
}

const unitOptions = UNITS.map((u) => ({ value: u.value, label: u.value }))
const U32_MAX = 4294967295

const draft = ref<Draft>(seedDraft(realmInfo.value?.quota))
const baseline = ref(JSON.stringify(draft.value))
const dirty = computed(() => JSON.stringify(draft.value) !== baseline.value)
const saveError = ref<string | null>(null)
const saveMessage = ref<string | null>(null)

function reseed() {
  const names = new Map(draft.value.userCaps.filter((u) => u.name).map((u) => [u.user_id, u.name]))
  draft.value = seedDraft(realmInfo.value?.quota, names)
  baseline.value = JSON.stringify(draft.value)
}
// Re-seed from a refreshed realm config only while the admin has no edits open.
watch(() => realmInfo.value?.quota, () => { if (!dirty.value) reseed() })
watch(dirty, (d) => { if (d) { saveError.value = null; saveMessage.value = null } })

// Saved overrides carry only ids; hydrate names through the shared directory so
// each row can show a handle. Rows re-render as the reactive cache fills in.
watch(
  () => draft.value.userCaps.map((u) => u.user_id),
  (ids) => { if (ids.length) void resolveUsers(ids) },
  { immediate: true },
)
// Handle first, raw {ulid}@{realm} identity kept in the row title and copyable
// elsewhere. Falls back to a short ULID form when no name is known.
function capName(u: UserCapRow): string {
  return u.name || cachedUser(u.user_id)?.name || shortUserId(u.user_id)
}
function capHasName(u: UserCapRow): boolean {
  return !!(u.name || cachedUser(u.user_id)?.name)
}
const groupOptions = computed(() => {
  const seen = new Map<string, string>()
  for (const g of [...myGroups.value, ...discoverableGroups.value]) if (!seen.has(g.id)) seen.set(g.id, g.name)
  return [...seen].map(([value, label]) => ({ value, label }))
})

function duplicates<T>(rows: T[], key: (row: T) => string): Set<string> {
  const seen = new Set<string>()
  const dup = new Set<string>()
  for (const row of rows) {
    const id = key(row)
    if (!id) continue
    if (seen.has(id)) dup.add(id)
    else seen.add(id)
  }
  return dup
}
const duplicateGroupIds = computed(() => duplicates(draft.value.overrides, (o) => o.group_id))
const duplicateUserIds = computed(() => duplicates(draft.value.userCaps, (u) => u.user_id))

function quotaFieldValid(f: QuotaField): boolean {
  return f.unlimited || amountToBytes(f.value, f.unit) != null
}
function intOrEmptyValid(v: string | number): boolean {
  const s = text(v).trim()
  if (s === '') return true
  const n = Number(s)
  return Number.isInteger(n) && n >= 0 && n <= U32_MAX
}
const graceInvalid = computed(() => { const g = Number(draft.value.grace); return !Number.isInteger(g) || g < 100 || g > U32_MAX })
const warnInvalid = computed(() => { const w = Number(draft.value.warn); return !Number.isInteger(w) || w < 1 || w > 100 })

const clientErrors = computed(() => {
  const errs: string[] = []
  if (graceInvalid.value) errs.push('Upload cutoff must be a whole number of at least 100%.')
  if (warnInvalid.value) errs.push('Warn threshold must be a whole number between 1 and 100%.')
  if (!quotaFieldValid(draft.value.defaultQuota)) errs.push('Default group quota must be a non-negative number below ~8 PiB.')
  if (!intOrEmptyValid(draft.value.maxGroups)) errs.push('Max groups per user must be a non-negative whole number.')
  // The backend refuses zero rather than reading it as "no devices at all".
  if (!intOrEmptyValid(draft.value.maxDevices) || Number(text(draft.value.maxDevices).trim() || 1) < 1)
    errs.push('Max devices per user must be empty or a whole number of at least 1.')
  draft.value.overrides.forEach((o, i) => {
    if (!o.group_id) errs.push(`Group override ${i + 1} needs a group.`)
    if (!quotaFieldValid(o.quota)) errs.push(`Group override ${i + 1} quota must be a non-negative number below ~8 PiB.`)
    if (!o.quota.unlimited && text(o.grace).trim() !== '') { const g = Number(o.grace); if (!Number.isInteger(g) || g < 100 || g > U32_MAX) errs.push(`Group override ${i + 1} upload cutoff must be at least 100%.`) }
  })
  if (duplicateGroupIds.value.size) errs.push('Each group may appear in at most one override.')
  draft.value.userCaps.forEach((u, i) => { if (!intOrEmptyValid(u.max_groups)) errs.push(`User cap ${i + 1} max groups must be a non-negative whole number.`) })
  if (duplicateUserIds.value.size) errs.push('Each user may appear in at most one cap override.')
  return errs
})
// Without the stored policy the form holds only defaults, and saving them would drop every override.
const unread = computed(() => {
  if (draft.value.stored) return ''
  return realmInfo.value?.quota
    ? 'The stored limits are read now. Press Reset to load them.'
    : 'The stored limits could not be read. These values are only the defaults. Refresh the page.'
})
const invalid = computed(() => Boolean(unread.value) || clientErrors.value.length > 0)

function addOverride() {
  draft.value.overrides.push({ group_id: '', quota: { unlimited: false, value: '', unit: 'GiB' }, grace: '', count_replicas: null })
}
// Unlimited now exempts a group entirely; grace on an unlimited row is incoherent
// and rejected by the backend, so drop any stale grace when the toggle turns on.
function setOverrideUnlimited(o: OverrideRow, unlimited: boolean) {
  o.quota.unlimited = unlimited
  if (unlimited) o.grace = ''
}
function removeOverride(index: number) {
  draft.value.overrides.splice(index, 1)
}
function removeUserCap(index: number) {
  draft.value.userCaps.splice(index, 1)
}

const userQuery = ref('')
// People with an override already are left out of each page; Next reaches the people after them.
const users = useUserPicker(searchUsers, () => new Set(draft.value.userCaps.map((u) => u.user_id)))
const visibleUsers = users.items
watch(userQuery, (term) => users.search(term))
function addUserCap(hit: UserSearchHit) {
  draft.value.userCaps.push({ user_id: hit.user_id, name: hit.name, max_groups: '' })
  userQuery.value = ''
}

function reset() {
  reseed()
  saveError.value = null
  saveMessage.value = null
}
// The draft outlives a change of the tab, so only leaving Admin with unsaved limits asks first.
const leaveTarget = ref<string | null>(null)
const unsaved = () => isRealmAdmin.value && dirty.value
onBeforeRouteLeave((to) => {
  if (!unsaved()) return true
  leaveTarget.value = to.fullPath
  return false
})
function warnUnload(event: BeforeUnloadEvent) {
  if (!unsaved()) return
  event.preventDefault()
  event.returnValue = ''
}
onMounted(() => {
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', warnUnload)
})
onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('beforeunload', warnUnload)
})
function discardAndLeave() {
  const target = leaveTarget.value
  reset()
  leaveTarget.value = null
  if (target) void router.push(target)
}
async function save() {
  if (!dirty.value || saving.value || invalid.value) return
  saveError.value = null
  saveMessage.value = null
  try {
    await setRealmQuota(buildConfig(draft.value), draft.value.stored)
    reseed()
    saveMessage.value = 'Quota policy saved.'
  } catch (err) {
    saveError.value = apiErrorMessage(err)
  }
}
</script>

<template>
  <div>
    <PageHeader title="Admin" :docs="TAB_DOCS[tab] ?? REALM_DOCS">
      <template #actions>
        <RefreshButton :busy="refreshBusy" @click="onRefresh" />
        <!-- The admin pages about nodes in one menu; the navigation leads to Users. -->
        <DropdownMenu v-if="isRealmAdmin && (canManageOnboarding || canManageQuarantine)">
          <DropdownMenuTrigger as-child>
            <Button size="sm" variant="outline"><Server class="h-4 w-4" /> Nodes <ChevronDown class="h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-56 p-1.5">
            <DropdownMenuItem v-if="isRealmAdmin && canManageOnboarding" class="cursor-pointer" @click="router.push({ name: 'admin-onboarding' })"><ServerCog class="h-4 w-4" /> Node onboarding</DropdownMenuItem>
            <DropdownMenuItem v-if="isRealmAdmin && canManageQuarantine" class="cursor-pointer" @click="router.push({ name: 'admin-quarantine' })"><ShieldAlert class="h-4 w-4" /> Sync quarantine</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>
    </PageHeader>

    <!-- Session restore in flight: the admin role is unknown until the user
         profile resolves, never flash the access-required gate. -->
    <div v-if="authPending" class="w-full page-x py-6">
      <section class="surface mx-auto max-w-xl space-y-3 p-8">
        <Skeleton class="mx-auto h-8 w-8 rounded-full" />
        <Skeleton class="mx-auto h-4 w-44" />
        <Skeleton class="mx-auto h-3 w-64" />
      </section>
    </div>

    <!-- The feature policy reads with READ on the realm configuration; others see their group's features. -->
    <div v-else-if="!isRealmAdmin && isAuthenticated && tab === 'portal-features'" class="w-full page-x py-6">
      <FeatureDefaults v-if="hasRealmGrant('admin/config', 'Read')" read-only />
      <EmptyState v-else title="Realm admin policy">
        <Button v-if="activeGroup" as-child>
          <RouterLink :to="{ name: 'group', params: { id: activeGroup.id }, query: { tab: 'features' } }">Features of {{ activeGroup.name }}</RouterLink>
        </Button>
      </EmptyState>
    </div>

    <div v-else-if="!isRealmAdmin" class="w-full page-x py-6">
      <EmptyState :icon="ShieldCheck" title="Realm admin access required" :description="isAuthenticated ? 'Your account does not hold WRITE permission on the realm administration configuration.' : 'Sign in as a realm admin.'">
        <!-- Quarantine is its own grant, so it stays reachable without it. -->
        <Button v-if="canManageQuarantine" variant="outline" size="sm" as-child>
          <RouterLink :to="{ name: 'admin-quarantine' }">Sync quarantine</RouterLink>
        </Button>
      </EmptyState>
    </div>

    <Tabs v-else v-model="tab" side>
      <!-- Its height does not count, so the ground of a short section starts below the section. -->
      <div class="w-full page-x pt-6 lg:h-full lg:pr-0 lg:contain-size">
        <TabsList aria-label="Realm administration sections" :picker="tabs.map((entry) => ({ value: entry.id, label: entry.label, icon: entry.icon }))">
          <template v-for="(entry, index) in tabs" :key="entry.id">
            <!-- The line of the sidebar parts what is used, where data goes and what is offered. -->
            <span v-if="index && tabs[index - 1]!.part !== entry.part" class="mx-1 my-1.5 border-t border-border/60" aria-hidden="true" />
            <TabsTrigger :value="entry.id" :icon="entry.icon">{{ entry.label }}</TabsTrigger>
          </template>
        </TabsList>
      </div>

      <TabsContent value="groups" class="mt-0 w-full page-x py-6"><AdminGroupsPanel :revision="panelRevision" /></TabsContent>

      <TabsContent value="compute" class="mt-0"><ComputeAdminPanel :revision="panelRevision" /></TabsContent>

      <TabsContent value="assistant" class="mt-0 w-full page-x py-6"><RealmAssistant :revision="panelRevision" /></TabsContent>

      <TabsContent v-if="tabs.some((entry) => entry.id === 'jobs')" value="jobs" class="mt-0 w-full page-x py-6"><JobsPanel in-place :refresh-revision="panelRevision" /></TabsContent>

      <TabsContent v-if="placementAdminEnabled" value="placement" class="mt-0"><PlacementAdminPanel :revision="panelRevision" /></TabsContent>

      <TabsContent v-if="placementAdminEnabled" value="data-placement" class="mt-0"><DataPlacementPanel :revision="panelRevision" /></TabsContent>

      <TabsContent v-if="policiesEnabled" value="policies" class="w-full page-x mt-0 space-y-8 py-6">
        <PoliciesSection scope="realm" :can-admin="isRealmAdmin" :revision="panelRevision" />
      </TabsContent>

      <TabsContent value="secrets" class="w-full page-x mt-0 space-y-8 py-6">
        <SecretsPanel scope="realm" :can-write="isRealmAdmin" :revision="panelRevision" title="Realm secrets" />
        <SecretsPanel scope="node" :can-write="isRealmAdmin" :revision="panelRevision" title="Node secrets" :place="secretsNode" secondary />
      </TabsContent>

      <TabsContent value="federation" class="w-full page-x mt-0 py-6"><FederationSettings /></TabsContent>

      <TabsContent value="portal-features" class="w-full page-x mt-0 py-6"><FeatureDefaults :revision="panelRevision" /></TabsContent>

      <TabsContent value="plugins" class="w-full page-x mt-0 py-6"><PluginRegistry mode="admin" :revision="panelRevision" /></TabsContent>

      <TabsContent value="realm" class="w-full page-x mt-0 space-y-8 py-6">
        <section id="usage" class="scroll-mt-24" aria-label="Realm usage">
          <div v-if="usageInfo?.realm" class="grid gap-3 sm:grid-cols-3 sm:gap-4">
            <OverviewCell class="@container" label="Data on disk" :icon="HardDrive" :parts="bars?.disk" :to="{ name: 'status' }" info="Linked data stays at its source and counts toward no quota.">
              <template #value>{{ formatBinary(usageInfo.realm.stored_bytes ?? 0) }}</template>
              <!-- The logical size says something only where it differs from the bytes on disk. -->
              <span v-if="formatBinary(usageInfo.realm.logical_bytes) !== formatBinary(usageInfo.realm.stored_bytes ?? 0)"><b>{{ formatBinary(usageInfo.realm.logical_bytes) }}</b> logical</span>
              <ShareNames v-if="bars" :parts="bars.disk" />
              <span v-else-if="realmNodeCount">On <b>{{ formatNumber(realmNodeCount) }}</b> {{ realmNodeCount === 1 ? 'node' : 'nodes' }}</span>
              <span v-if="usageInfo.realm.referenced_bytes"><b>{{ formatBinary(usageInfo.realm.referenced_bytes) }}</b> linked</span>
            </OverviewCell>
            <OverviewCell class="@container" label="Files" :icon="Files" :parts="bars?.files" :to="{ name: 'buckets' }">
              <template #value>{{ formatNumber(usageInfo.realm.objects) }}</template>
              <!-- A bucket on several nodes counts once. -->
              <template #unit>in {{ realmBuckets ? countText(realmBuckets, formatNumber) : formatNumber(usageInfo.realm.buckets) }} buckets</template>
              <ShareNames v-if="bars" :parts="bars.files" />
              <span v-if="usageInfo.realm.stored_blobs"><b>{{ formatNumber(usageInfo.realm.stored_blobs) }}</b> stored copies</span>
            </OverviewCell>
            <OverviewCell v-if="groupOptions.length" class="@container" label="Groups" :icon="Users" :parts="bars?.groups" :to="{ query: { tab: 'groups' } }">
              <template #value>{{ formatNumber(bars ? groupFigures!.length : groupOptions.length) }}</template>
              <template v-if="bars" #unit>with {{ formatBinary(storedByGroups) }}</template>
              <ShareNames v-if="bars" :parts="bars.groups" />
            </OverviewCell>
          </div>
          <EmptyState v-else compact :icon="Gauge" title="Realm totals need a signed-in session on a quota-aware node" />
        </section>

        <!-- One form with one Save: the policy, its overrides and the caps are stored together. -->
        <section id="policy" class="scroll-mt-24" aria-labelledby="admin-policy-heading">
          <SectionHeading id="admin-policy-heading" title="Limits" :icon="Gauge" />
          <div class="surface divide-y divide-border-subtle">
            <!-- What holds without an exception, beside what holds for every quota. -->
            <div class="grid lg:grid-cols-2 lg:divide-x lg:divide-border-subtle max-lg:divide-y max-lg:divide-border-subtle">
              <div class="pb-2 pt-4">
                <h3 class="px-5 pb-1 text-sm font-medium text-foreground">Default limits</h3>
                <div class="quota-row">
                  <span class="quota-name">Group quota</span>
                  <span class="flex flex-wrap items-center gap-2">
                    <template v-if="!draft.defaultQuota.unlimited">
                      <Input v-model="draft.defaultQuota.value" type="number" min="0" placeholder="0" class="w-24" aria-label="Default group quota" />
                      <Select v-model="draft.defaultQuota.unit" :options="unitOptions" class="w-20" aria-label="Unit of the default quota" />
                    </template>
                    <OptionToggle
                      :model-value="draft.defaultQuota.unlimited ? 'none' : 'limit'"
                      :options="[{ value: 'none', label: 'No limit' }, { value: 'limit', label: 'Set limit' }]"
                      aria-label="Default group quota"
                      @update:model-value="(value: string) => (draft.defaultQuota.unlimited = value === 'none')"
                    />
                  </span>
                </div>
                <div class="quota-row">
                  <label for="quota-groups" class="quota-name">Groups per user</label>
                  <Input id="quota-groups" v-model="draft.maxGroups" type="number" min="0" placeholder="No limit" class="w-36" />
                </div>
                <div class="quota-row">
                  <label for="quota-devices" class="quota-name" title="Counts enrolled devices and open codes">Devices per user</label>
                  <Input id="quota-devices" v-model="draft.maxDevices" type="number" min="1" placeholder="No limit" class="w-36" />
                </div>
              </div>
              <div class="pb-2 pt-4">
                <h3 class="px-5 pb-1 text-sm font-medium text-foreground">Thresholds</h3>
                <div class="quota-row">
                  <label for="quota-warn" class="quota-name">Warn at</label>
                  <span class="relative"><Input id="quota-warn" v-model="draft.warn" type="number" min="1" max="100" class="w-36 pr-8" :invalid="warnInvalid ? 'error' : undefined" /><span class="pointer-events-none absolute right-3 top-2 text-sm text-muted-foreground">%</span></span>
                </div>
                <div class="quota-row">
                  <label for="quota-grace" class="quota-name">Uploads fail above</label>
                  <span class="relative"><Input id="quota-grace" v-model="draft.grace" type="number" min="100" class="w-36 pr-8" :invalid="graceInvalid ? 'error' : undefined" /><span class="pointer-events-none absolute right-3 top-2 text-sm text-muted-foreground">%</span></span>
                </div>
              </div>
            </div>

            <section id="group-overrides" class="scroll-mt-24">
              <div class="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
                <IconTile :icon="Users" size="sm" />
                <h3 class="min-w-0 text-sm font-medium text-foreground max-sm:flex-1 sm:mr-3 sm:w-60">Group overrides</h3>
                <span v-if="!draft.overrides.length" class="flex-1 type-secondary max-sm:hidden">None</span>
                <Button size="sm" variant="outline" class="ml-auto" @click="addOverride"><Plus class="h-3.5 w-3.5" /> Add override</Button>
              </div>
              <ul v-if="draft.overrides.length" class="divide-y divide-border-subtle border-t border-border-subtle">
                <li v-for="(o, i) in draft.overrides" :key="i" class="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
                  <SearchableSelect v-model="o.group_id" :options="groupOptions" placeholder="Select group" aria-label="Group of the quota override" class="w-56" :invalid="duplicateGroupIds.has(o.group_id) ? 'error' : undefined" />
                  <OptionToggle
                    :model-value="o.quota.unlimited ? 'none' : 'limit'"
                    :options="[{ value: 'none', label: 'No limit' }, { value: 'limit', label: 'Set limit' }]"
                    aria-label="Quota of the group"
                    @update:model-value="(value: string) => setOverrideUnlimited(o, value === 'none')"
                  />
                  <template v-if="!o.quota.unlimited">
                    <span class="flex items-center gap-2">
                      <Input v-model="o.quota.value" type="number" min="0" placeholder="0" class="w-28" aria-label="Quota of the group" />
                      <Select v-model="o.quota.unit" :options="unitOptions" class="w-20" aria-label="Unit of the quota" />
                    </span>
                    <label class="flex items-center gap-2 text-sm text-muted-foreground" title="Empty uses the upload cutoff of the realm">
                      Uploads fail above <Input v-model="o.grace" type="number" min="100" :placeholder="String(draft.grace)" class="w-20 text-foreground" aria-label="Upload cutoff of the group in percent" /> %
                    </label>
                  </template>
                  <IconButton label="Remove this override" class="ml-auto text-muted-foreground" @click="removeOverride(i)"><Trash2 class="size-4" /></IconButton>
                </li>
              </ul>
            </section>

            <section id="user-overrides" class="scroll-mt-24">
              <div class="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
                <IconTile :icon="UserCog" size="sm" />
                <h3 class="min-w-0 text-sm font-medium text-foreground max-sm:flex-1 sm:mr-3 sm:w-60">Group limits by user</h3>
                <span v-if="!draft.userCaps.length" class="flex-1 type-secondary max-sm:hidden">None</span>
                <div class="relative ml-auto w-full sm:w-72">
                  <Input v-model="userQuery" class="h-8" placeholder="Find a user" aria-label="Find a user" />
                  <div v-if="userQuery.trim()" class="absolute right-0 z-20 mt-1 w-full overflow-hidden rounded-md border border-border bg-popover shadow-md">
                    <div v-if="userQuery.trim().length < 2" class="px-3 py-2 text-xs text-muted-foreground">At least 2 characters</div>
                    <div v-else-if="users.state.value === 'loading'" class="px-3 py-2 text-xs text-muted-foreground">Searching…</div>
                    <div v-else-if="users.error.value" class="px-3 py-2 text-xs text-destructive">{{ users.error.value }}</div>
                    <div v-else-if="!visibleUsers.length" class="px-3 py-2 text-xs text-muted-foreground">{{ users.excluded.value ? 'All listed users have overrides' : 'No matching users.' }}</div>
                    <button
                      v-for="hit in visibleUsers"
                      :key="hit.user_id"
                      type="button"
                      class="flex w-full items-baseline justify-between gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted"
                      @click="addUserCap(hit)"
                    >
                      <span class="truncate text-foreground">{{ hit.name || shortUserId(hit.user_id) }}</span>
                      <span class="shrink-0 font-mono text-xs text-muted-foreground" :title="hit.user_id">{{ shortUserId(hit.user_id) }}</span>
                    </button>
                    <div v-if="users.hasPrevious.value || users.hasNext.value" class="flex justify-end gap-1 border-t border-border-subtle px-2 py-1">
                      <Button v-if="users.hasPrevious.value" variant="ghost" size="sm" @click="users.previousPage()">Previous</Button>
                      <Button v-if="users.hasNext.value" variant="ghost" size="sm" @click="users.nextPage()">Next</Button>
                    </div>
                  </div>
                </div>
              </div>
              <ul v-if="draft.userCaps.length" class="divide-y divide-border-subtle border-t border-border-subtle">
                <li v-for="(u, i) in draft.userCaps" :key="u.user_id" class="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
                  <PersonAvatar :id="u.user_id" :name="capName(u)" />
                  <div class="min-w-0 flex-1" :title="u.user_id">
                    <RouterLink :to="{ name: 'user', params: { id: u.user_id } }" class="block text-sm font-medium text-foreground hover:underline">{{ capName(u) }}</RouterLink>
                    <div v-if="capHasName(u)" class="font-mono text-xs text-muted-foreground">{{ shortUserId(u.user_id) }}</div>
                  </div>
                  <div class="flex items-center gap-2">
                    <label :for="`user-cap-${i}`" class="text-sm text-muted-foreground">Max groups</label>
                    <Input :id="`user-cap-${i}`" v-model="u.max_groups" type="number" min="0" placeholder="No limit" class="w-24" />
                    <IconButton label="Remove this cap" class="text-muted-foreground" @click="removeUserCap(i)"><Trash2 class="size-4" /></IconButton>
                  </div>
                </li>
              </ul>
            </section>

            <!-- The foot follows the page while something is unsaved. On a phone it stands above the bottom bar. -->
            <div class="flex flex-wrap items-center justify-between gap-3 rounded-b-xl py-3 pl-5" :class="dirty ? 'sticky bottom-0 z-10 bg-card pr-20 shadow-lg lg:pr-12 max-md:bottom-[calc(4.0625rem+max(env(safe-area-inset-bottom),0.5rem))]' : 'pr-5'">
              <p class="min-w-0 text-[13px] leading-[18px] empty:hidden" role="status">
                <span v-if="saveError" class="text-destructive">{{ saveError }}</span>
                <span v-else-if="unread" class="text-destructive">{{ unread }}</span>
                <span v-else-if="dirty && invalid" class="text-destructive">{{ clientErrors[0] }}</span>
                <span v-else-if="saveMessage" class="text-status-ok">{{ saveMessage }}</span>
                <span v-else-if="dirty" class="flex items-center gap-2 text-muted-foreground"><TriangleAlert class="size-4 shrink-0 text-status-warn" aria-hidden="true" /> Saving replaces the entire realm quota policy.</span>
              </p>
              <div class="ml-auto flex items-center gap-2">
                <Button v-if="dirty" variant="outline" size="sm" :disabled="saving" @click="reset">Reset</Button>
                <Button size="sm" :disabled="!dirty || saving || invalid" @click="save"><Save class="h-3.5 w-3.5" /> Save</Button>
              </div>
            </div>
          </div>
        </section>
      </TabsContent>
    </Tabs>

    <ConfirmDialog
      :open="leaveTarget !== null"
      title="Leave without saving"
      description="Leaving discards unsaved changes to the limits."
      confirm-label="Discard and leave"
      @update:open="(open: boolean) => !open && (leaveTarget = null)"
      @confirm="discardAndLeave"
    />
  </div>
</template>

<style scoped>
.quota-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem 1.5rem;
  padding: 0.5rem 1.25rem;
}
.quota-name {
  min-width: 0;
  flex: 1 1 8rem;
  font-size: 0.875rem;
  font-weight: 500;
}
</style>
