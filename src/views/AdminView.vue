<script setup lang="ts">
import OptionToggle from '@/components/ui/OptionToggle.vue'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import OverviewCell from '@/components/dashboard/OverviewCell.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import Input from '@/components/ui/Input.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Select from '@/components/ui/Select.vue'
import Switch from '@/components/ui/Switch.vue'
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
import { RouterLink, useRouter } from 'vue-router'
import { useAruna } from '@/composables/useAruna'
import { useAuth } from '@/composables/useAuth'
import { useRefresh } from '@/composables/useRefresh'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { featureEnabled } from '@/lib/config'
import { formatBytes, formatNumber, shortUserId } from '@/lib/utils'
import { countText, useRealmBucketCount } from '@/composables/useBucketCount'
import { apiErrorMessage, type UserSearchHit } from '@/lib/api'
import {
  UNITS, amountToBytes, buildConfig, fieldBytes, seedDraft, text,
  type Draft, type OverrideRow, type QuotaField, type UserCapRow,
} from '@/views/adminQuota'
import { useUserPicker } from '@/composables/useUserPicker'
import { computed, ref, watch } from 'vue'
import { Boxes, ChevronDown, Files, Gauge, HardDrive, Link2, ListTodo, Plus, Save, ServerCog, ShieldAlert, ShieldCheck, Trash2, UserCog, Users } from '@lucide/vue'

const router = useRouter()
const realmNodeCount = computed(() => (realmInfo.value?.nodes ?? []).filter((node) => node.kind !== 'user').length)
const { realmInfo, usageInfo, isRealmAdmin, canInspectUsers, canManageOnboarding, canManageQuarantine, setRealmQuota, saving, myGroups, discoverableGroups, searchUsers, refresh } = useAruna()
const realmBuckets = useRealmBucketCount(computed(() => usageInfo.value?.realm))
const { isAuthenticated, authPending } = useAuth()
// Shared realm directory: resolves saved user-cap ids to display names so rows
// show a handle instead of the raw {ulid}@{realm} identity.
const { resolveUsers, cachedUser } = useUserDirectory()

// The header refresh reads the secret lists again too.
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
const activeGroup = computed(() => myGroups.value.find((group) => group.id === activeGroupId.value))
// The docs button follows the open tab; a tab without a fitting topic shows none.
const TAB_DOCS: Record<string, { topic: string; section?: string }> = {
  groups: { topic: 'realm-nodes-groups', section: 'Groups own your work' },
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
// Human-readable meaning of the per-user cap value (unit: group memberships).
function maxGroupsPreview(value: string | number): string {
  const s = text(value).trim()
  if (s === '') return 'Unlimited group memberships (overrides the realm maximum).'
  const n = Number(s)
  if (!Number.isInteger(n) || n < 0) return 'Enter a whole number of groups, or leave empty for unlimited.'
  return `May join up to ${n} ${n === 1 ? 'group' : 'groups'} (overrides the realm maximum).`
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
  if (graceInvalid.value) errs.push('Grace factor must be a whole number of at least 100%.')
  if (warnInvalid.value) errs.push('Warn threshold must be a whole number between 1 and 100%.')
  if (!quotaFieldValid(draft.value.defaultQuota)) errs.push('Default group quota must be a non-negative number below ~8 PiB.')
  if (!intOrEmptyValid(draft.value.maxGroups)) errs.push('Max groups per user must be a non-negative whole number.')
  // The backend refuses zero rather than reading it as "no devices at all".
  if (!intOrEmptyValid(draft.value.maxDevices) || Number(text(draft.value.maxDevices).trim() || 1) < 1)
    errs.push('Max devices per user must be empty or a whole number of at least 1.')
  draft.value.overrides.forEach((o, i) => {
    if (!o.group_id) errs.push(`Group override ${i + 1} needs a group.`)
    if (!quotaFieldValid(o.quota)) errs.push(`Group override ${i + 1} quota must be a non-negative number below ~8 PiB.`)
    if (!o.quota.unlimited && text(o.grace).trim() !== '') { const g = Number(o.grace); if (!Number.isInteger(g) || g < 100 || g > U32_MAX) errs.push(`Group override ${i + 1} grace factor must be at least 100%.`) }
  })
  if (duplicateGroupIds.value.size) errs.push('Each group may appear in at most one override.')
  draft.value.userCaps.forEach((u, i) => { if (!intOrEmptyValid(u.max_groups)) errs.push(`User cap ${i + 1} max groups must be a non-negative whole number.`) })
  if (duplicateUserIds.value.size) errs.push('Each user may appear in at most one cap override.')
  return errs
})
const invalid = computed(() => clientErrors.value.length > 0)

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
async function save() {
  if (!dirty.value || saving.value || invalid.value) return
  saveError.value = null
  saveMessage.value = null
  try {
    await setRealmQuota(buildConfig(draft.value))
    reseed()
    saveMessage.value = 'Quota policy saved.'
  } catch (err) {
    saveError.value = apiErrorMessage(err)
  }
}
</script>

<template>
  <div>
    <PageHeader title="Realm administration" description="Usage, limits and features for every group and node of the realm." :docs="TAB_DOCS[tab]">
      <template #actions>
        <!-- These two tabs hold a draft and reload it with a button of their own. -->
        <RefreshButton v-if="tab !== 'compute' && tab !== 'placement'" :busy="refreshBusy" @click="onRefresh" />
        <!-- The other admin pages in one menu, so the header keeps few controls. -->
        <DropdownMenu v-if="isRealmAdmin && (canInspectUsers || canManageOnboarding || canManageQuarantine)">
          <DropdownMenuTrigger as-child>
            <Button size="sm" variant="outline"><Users class="h-4 w-4" /> Users and nodes <ChevronDown class="h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-56 p-1.5">
            <DropdownMenuItem v-if="isRealmAdmin && canInspectUsers" class="cursor-pointer" @click="router.push({ name: 'admin-users' })"><Users class="h-4 w-4" /> Users</DropdownMenuItem>
            <DropdownMenuItem v-if="isRealmAdmin && canManageOnboarding" class="cursor-pointer" @click="router.push({ name: 'admin-onboarding' })"><ServerCog class="h-4 w-4" /> Node onboarding</DropdownMenuItem>
            <DropdownMenuItem v-if="isRealmAdmin && canManageQuarantine" class="cursor-pointer" @click="router.push({ name: 'admin-quarantine' })"><ShieldAlert class="h-4 w-4" /> Sync quarantine</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>
    </PageHeader>

    <!-- Session restore in flight: the admin role is unknown until the user
         profile resolves, never flash the access-required gate. -->
    <div v-if="authPending" class="w-full px-4 sm:px-6 py-6">
      <section class="surface mx-auto max-w-xl space-y-3 p-8">
        <Skeleton class="mx-auto h-8 w-8 rounded-full" />
        <Skeleton class="mx-auto h-4 w-44" />
        <Skeleton class="mx-auto h-3 w-64" />
      </section>
    </div>

    <!-- The feature policy reads with READ on the realm configuration; others see their group's features. -->
    <div v-else-if="!isRealmAdmin && isAuthenticated && tab === 'portal-features'" class="w-full px-4 sm:px-6 py-6">
      <FeatureDefaults v-if="hasRealmGrant('admin/config', 'Read')" read-only />
      <EmptyState v-else title="Only realm admins set the feature policy" description="You can see what is on for your group on each node, and why.">
        <Button v-if="activeGroup" as-child>
          <RouterLink :to="{ name: 'group', params: { id: activeGroup.id }, query: { tab: 'features' } }">Features of {{ activeGroup.name }}</RouterLink>
        </Button>
      </EmptyState>
    </div>

    <div v-else-if="!isRealmAdmin" class="w-full px-4 sm:px-6 py-6">
      <section class="surface mx-auto max-w-xl p-8 text-center">
        <ShieldCheck class="mx-auto h-8 w-8 text-muted-foreground/70" />
        <h2 class="mt-3 font-display text-base font-semibold text-foreground">Realm admin access required</h2>
        <p class="mt-1.5 text-sm text-muted-foreground">
          {{ isAuthenticated ? 'Your account does not hold WRITE permission on the realm administration configuration.' : 'Sign in with an account that can administer the realm configuration.' }}
        </p>
        <!-- Quarantine is its own grant, so it stays reachable without it. -->
        <Button v-if="canManageQuarantine" variant="outline" size="sm" class="mt-4" as-child>
          <RouterLink :to="{ name: 'admin-quarantine' }">Sync quarantine</RouterLink>
        </Button>
      </section>
    </div>

    <Tabs v-else v-model="tab" side>
      <div class="w-full px-4 pt-6 sm:px-6 lg:h-full lg:pr-0">
        <TabsList aria-label="Realm administration sections" :picker="tabs.map((entry) => ({ value: entry.id, label: entry.label }))">
          <TabsTrigger v-for="entry in tabs" :key="entry.id" :value="entry.id" :icon="entry.icon" :tone="entry.tone">{{ entry.label }}</TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="groups" class="mt-0 w-full px-4 py-6 sm:px-6"><AdminGroupsPanel /></TabsContent>

      <TabsContent value="compute" class="mt-0"><ComputeAdminPanel /></TabsContent>

      <TabsContent value="assistant" class="mt-0 w-full px-4 py-6 sm:px-6"><RealmAssistant /></TabsContent>

      <TabsContent v-if="tabs.some((entry) => entry.id === 'jobs')" value="jobs" class="mt-0 w-full px-4 py-6 sm:px-6"><SectionHeading title="System jobs" :icon="ListTodo" info="Background work the nodes run: staging, provenance and maintenance." /><JobsPanel in-place /></TabsContent>

      <TabsContent v-if="placementAdminEnabled" value="placement" class="mt-0"><PlacementAdminPanel /></TabsContent>

      <TabsContent v-if="placementAdminEnabled" value="data-placement" class="mt-0"><DataPlacementPanel :revision="panelRevision" /></TabsContent>

      <TabsContent v-if="policiesEnabled" value="policies" class="w-full px-4 sm:px-6 mt-0 space-y-8 py-6">
        <PoliciesSection scope="realm" :can-admin="isRealmAdmin" />
      </TabsContent>

      <TabsContent value="secrets" class="w-full px-4 sm:px-6 mt-0 space-y-8 py-6">
        <SecretsPanel scope="realm" :can-write="isRealmAdmin" :revision="panelRevision" title="Realm secrets" description="Credentials the groups named in their use rules may use." />
        <SecretsPanel scope="node" :can-write="isRealmAdmin" :revision="panelRevision" title="This node's secrets" description="Credentials kept on this node only." />
      </TabsContent>

      <TabsContent value="federation" class="w-full px-4 sm:px-6 mt-0 py-6"><FederationSettings /></TabsContent>

      <TabsContent value="portal-features" class="w-full px-4 sm:px-6 mt-0 py-6"><FeatureDefaults /></TabsContent>

      <TabsContent value="plugins" class="w-full px-4 sm:px-6 mt-0 py-6"><PluginRegistry mode="admin" /></TabsContent>

      <TabsContent value="realm" class="w-full px-4 sm:px-6 mt-0 space-y-8 py-6">
        <section id="usage" class="scroll-mt-24" aria-labelledby="admin-usage-heading">
          <SectionHeading id="admin-usage-heading" title="Realm usage" :icon="Gauge" />
          <div v-if="usageInfo?.realm" class="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <OverviewCell label="Data on disk" :icon="HardDrive" info="Physical blob storage on every node, beside the logical size of the stored data.">
              <template #value>{{ formatBytes(usageInfo.realm.stored_bytes ?? 0) }}</template>
              <span><b>{{ formatBytes(usageInfo.realm.logical_bytes) }}</b> logical</span>
            </OverviewCell>
            <OverviewCell label="Linked data" :icon="Link2" tone="aqua" info="Data that stays at its source. Quotas do not count it.">
              <template #value>{{ formatBytes(usageInfo.realm.referenced_bytes) }}</template>
              <span>Stays at its source</span>
            </OverviewCell>
            <OverviewCell label="Files" :icon="Files" tone="sky">
              <template #value>{{ formatNumber(usageInfo.realm.objects) }}</template>
              <span v-if="usageInfo.realm.stored_blobs"><b>{{ formatNumber(usageInfo.realm.stored_blobs) }}</b> stored copies</span>
              <span v-else>Across all groups</span>
            </OverviewCell>
            <OverviewCell label="Buckets" :icon="Boxes" tone="royal" info="A bucket on several nodes counts once." :to="{ name: 'buckets' }">
              <template #value>{{ realmBuckets ? countText(realmBuckets, formatNumber) : formatNumber(usageInfo.realm.buckets) }}</template>
              <span v-if="realmNodeCount">On <b>{{ formatNumber(realmNodeCount) }}</b> {{ realmNodeCount === 1 ? 'node' : 'nodes' }}</span>
            </OverviewCell>
          </div>
          <EmptyState v-else title="Realm totals need a signed-in session on a quota-aware node" />
        </section>

        <section id="policy" class="scroll-mt-24" aria-labelledby="admin-policy-heading">
          <SectionHeading id="admin-policy-heading" title="Quota policy" :icon="ShieldCheck" />
          <div class="surface divide-y divide-border-subtle">
            <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4">
              <span class="min-w-0 flex-1 basis-64"><label class="block text-sm font-medium text-foreground">Default group quota</label><span class="block text-[13px] leading-[18px] text-muted-foreground">Applies to every group without an override. Without a limit, a group can store as much as fits.</span></span>
              <span class="flex flex-wrap items-center gap-2">
                <template v-if="!draft.defaultQuota.unlimited">
                  <Input v-model="draft.defaultQuota.value" type="number" min="0" placeholder="0" class="w-28" aria-label="Default group quota" />
                  <Select v-model="draft.defaultQuota.unit" :options="unitOptions" class="w-24" />
                </template>
                <OptionToggle
                  :model-value="draft.defaultQuota.unlimited ? 'none' : 'limit'"
                  :options="[{ value: 'none', label: 'No limit' }, { value: 'limit', label: 'Set a limit' }]"
                  aria-label="Default group quota"
                  @update:model-value="(value: string) => (draft.defaultQuota.unlimited = value === 'none')"
                />
              </span>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4">
              <span class="min-w-0 flex-1 basis-64"><label for="quota-warn" class="block text-sm font-medium text-foreground">Warn at, in % of the quota</label><span class="block text-[13px] leading-[18px] text-muted-foreground">A group with a quota is flagged on its page from this share on.</span></span>
              <Input id="quota-warn" v-model="draft.warn" type="number" min="1" max="100" class="w-36" :invalid="warnInvalid ? 'error' : undefined" />
            </div>
            <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4">
              <span class="min-w-0 flex-1 basis-64"><label for="quota-grace" class="block text-sm font-medium text-foreground">Grace factor, in % of the quota</label><span class="block text-[13px] leading-[18px] text-muted-foreground">A group with a quota may go over it up to this share; then the node rejects uploads. At least 100.</span></span>
              <Input id="quota-grace" v-model="draft.grace" type="number" min="100" class="w-36" :invalid="graceInvalid ? 'error' : undefined" />
            </div>
            <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4">
              <span class="min-w-0 flex-1 basis-64"><label for="quota-groups" class="block text-sm font-medium text-foreground">Groups one user may create</label><span class="block text-[13px] leading-[18px] text-muted-foreground">Empty means no limit.</span></span>
              <Input id="quota-groups" v-model="draft.maxGroups" type="number" min="0" placeholder="No limit" class="w-36" />
            </div>
            <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4">
              <span class="min-w-0 flex-1 basis-64"><label for="quota-devices" class="block text-sm font-medium text-foreground">Devices one user may enroll</label><span class="block text-[13px] leading-[18px] text-muted-foreground">Empty means no limit. Enrolled devices and open enrollment codes both count.</span></span>
              <Input id="quota-devices" v-model="draft.maxDevices" type="number" min="1" placeholder="No limit" class="w-36" />
            </div>
          </div>
          <p class="mt-2 text-xs text-muted-foreground">Changes apply to the whole realm once you save them.</p>
        </section>

        <section id="group-overrides" class="scroll-mt-24" aria-labelledby="admin-group-overrides-heading">
          <SectionHeading id="admin-group-overrides-heading" title="Group overrides" :icon="Users">
            <template #actions>
              <Button size="sm" variant="outline" @click="addOverride"><Plus class="h-3.5 w-3.5" /> Add override</Button>
            </template>
          </SectionHeading>
          <div class="surface space-y-3 p-5">
            <div v-for="(o, i) in draft.overrides" :key="i" class="rounded-lg border border-border bg-background p-3">
              <div class="flex flex-wrap items-center gap-2">
                <SearchableSelect v-model="o.group_id" :options="groupOptions" placeholder="Select group" aria-label="Group of the quota override" class="w-56" :invalid="duplicateGroupIds.has(o.group_id) ? 'error' : undefined" />
                <label class="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Switch :checked="o.quota.unlimited" @update:checked="setOverrideUnlimited(o, $event)" /> Unlimited
                </label>
                <template v-if="!o.quota.unlimited">
                  <Input v-model="o.quota.value" type="number" min="0" placeholder="0" class="w-28" />
                  <Select v-model="o.quota.unit" :options="unitOptions" class="w-24" />
                </template>
                <Input v-model="o.grace" type="number" min="100" placeholder="grace %" class="w-28" :disabled="o.quota.unlimited" />
                <Button variant="ghost" size="sm" class="ml-auto text-destructive hover:text-destructive" @click="removeOverride(i)"><Trash2 class="h-3.5 w-3.5" /></Button>
              </div>
              <div class="mt-1.5 text-xs text-muted-foreground">
                <template v-if="o.quota.unlimited">Unlimited, exempts this group from byte quotas entirely.</template>
                <template v-else>
                  <span v-if="quotaFieldValid(o.quota)">Quota {{ formatBytes(fieldBytes(o.quota) ?? 0) }}</span>
                  · Grace {{ text(o.grace).trim() === '' ? 'inherits the global factor' : `${o.grace}%` }}
                </template>
              </div>
            </div>
            <EmptyState v-if="!draft.overrides.length" compact bare class="!p-0" :icon="Users" title="No group overrides" description="Every group uses the default quota." />
          </div>
        </section>

        <section id="user-overrides" class="scroll-mt-24" aria-labelledby="admin-user-caps-heading">
          <SectionHeading id="admin-user-caps-heading" title="User caps" :icon="UserCog" info="The most groups one user may create, above the realm default." />
          <div class="surface space-y-3 p-5">
            <div v-for="(u, i) in draft.userCaps" :key="u.user_id" class="rounded-lg border border-border bg-background p-3">
              <div class="flex flex-wrap items-center gap-2">
                <div class="min-w-0" :title="u.user_id">
                  <RouterLink :to="{ name: 'user', params: { id: u.user_id } }" class="block truncate text-sm font-medium text-foreground hover:underline">{{ capName(u) }}</RouterLink>
                  <div v-if="capHasName(u)" class="truncate font-mono text-xs text-muted-foreground">{{ shortUserId(u.user_id) }}</div>
                </div>
                <div class="ml-auto flex items-center gap-2">
                  <label :for="`user-cap-${i}`" class="text-xs font-medium text-muted-foreground">Max groups</label>
                  <Input :id="`user-cap-${i}`" v-model="u.max_groups" type="number" min="0" placeholder="Unlimited" class="w-24 text-right" />
                  <Button variant="ghost" size="sm" class="text-destructive hover:text-destructive" @click="removeUserCap(i)"><Trash2 class="h-3.5 w-3.5" /></Button>
                </div>
              </div>
              <p class="mt-1.5 text-xs text-muted-foreground">{{ maxGroupsPreview(u.max_groups) }}</p>
            </div>
            <EmptyState v-if="!draft.userCaps.length" compact bare class="!p-0" :icon="UserCog" title="No user has a cap of their own" description="The realm maximum applies to everyone." />
            <div class="relative max-w-md">
              <Input v-model="userQuery" placeholder="Search users to add (min 2 characters)" />
              <div v-if="userQuery.trim().length >= 2" class="absolute z-10 mt-1 w-full overflow-hidden rounded-md border border-border bg-popover shadow-md">
                <div v-if="users.state.value === 'loading'" class="px-3 py-2 text-xs text-muted-foreground">Searching…</div>
                <div v-else-if="users.error.value" class="px-3 py-2 text-xs text-destructive">{{ users.error.value }}</div>
                <div v-else-if="!visibleUsers.length" class="px-3 py-2 text-xs text-muted-foreground">{{ users.excluded.value ? 'Everyone on this page has an override already.' : 'No matching users.' }}</div>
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
        </section>

        <!-- Only a change or its result needs the bar. On a phone it stands above the bottom bar. -->
        <div v-if="dirty || saving || saveError || saveMessage" class="surface surface-focus sticky bottom-4 max-md:bottom-[calc(4.0625rem+max(env(safe-area-inset-bottom),0.5rem))] flex flex-wrap items-center justify-between gap-3 py-3 pl-5 pr-20 shadow-lg">
          <div class="min-w-0 text-xs">
            <span v-if="saveError" class="text-destructive">{{ saveError }}</span>
            <span v-else-if="invalid" class="text-destructive">{{ clientErrors[0] }}</span>
            <span v-else-if="saveMessage" class="text-emerald-700 dark:text-emerald-300">{{ saveMessage }}</span>
            <span v-else-if="dirty" class="text-muted-foreground">Unsaved changes, replaces the entire realm quota policy.</span>
            <span v-else class="text-muted-foreground">All changes saved.</span>
          </div>
          <div class="flex items-center gap-2">
            <Button variant="outline" size="sm" :disabled="!dirty || saving" @click="reset">Reset</Button>
            <Button size="sm" :disabled="!dirty || saving || invalid" @click="save"><Save class="h-3.5 w-3.5" /> Save policy</Button>
          </div>
        </div>
      </TabsContent>
    </Tabs>
  </div>
</template>
