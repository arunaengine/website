<script setup lang="ts">
import SettingsFold from '@/components/settings/SettingsFold.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import { computed, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Notice from '@/components/ui/Notice.vue'
import Button from '@/components/ui/Button.vue'
import FactTile from '@/components/ui/FactTile.vue'
import IconButton from '@/components/ui/IconButton.vue'
import IconTile from '@/components/ui/IconTile.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Input from '@/components/ui/Input.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Switch from '@/components/ui/Switch.vue'
import AmountField from '@/components/compute-admin/AmountField.vue'
import ComputeQuotaFields from '@/components/compute-admin/ComputeQuotaFields.vue'
import { useAruna } from '@/composables/useAruna'
import { useComputeAdmin } from '@/composables/useComputeAdmin'
import { useRealmNodes } from '@/composables/useRealmNodes'
import {
  BYTE_UNITS,
  DURATION_UNITS,
  computeAdminErrorMessage,
  computeConfigBodyFromDraft,
  computeConfigDraftFromBody,
  emptyQuotaDraft,
  isComputeAdminUnsupported,
  validateComputeConfigDraft,
} from '@/lib/computeAdmin'
import type {
  ComputeConfigBody,
  ComputeConfigDraft,
  ComputeSnapshotsResponse,
} from '@/lib/computeAdmin'
import { knownLocations as placementLocations } from '@/lib/placement'
import { formatBytes, formatClock, formatDateTime, formatDuration, formatNumber, spaced, stableJson } from '@/lib/utils'
import { ArrowRight, Clock, Cpu, Gauge, HardDrive, MemoryStick, Network, Plus, Save, Server, ServerCog, Trash2, TriangleAlert, Users, Workflow } from '@lucide/vue'

// The refresh button stands in the page header, so AdminView counts its clicks in `revision`.
const props = defineProps<{ revision?: number }>()

// AdminView owns the WRITE /{realm}/admin/config permission gate.
const {
  bootstrapped,
  currentUser,
  discoverableGroups,
  isRealmAdmin,
  myGroups,
  realmInfo,
} = useAruna()
const { getComputeConfig, getComputeSnapshots, putComputeConfig, setComputeDrain } = useComputeAdmin()

const ready = computed(
  () =>
    bootstrapped.value
    && Boolean(currentUser.value)
    && isRealmAdmin.value,
)
const knownLocations = computed(() => placementLocations(realmInfo.value?.nodes ?? []))
const bandwidthUnitOptions = BYTE_UNITS.map(({ value, label }) => ({ value, label: `${label}/s` }))
const TIMINGS = [
  { key: 'availability_stale_after_ms', label: 'Availability stale after', info: 'The free resources a node reports count for this long.' },
  { key: 'witness_base_delay_ms', label: 'Witness base delay', info: 'How long each node waits for the one before it when a run is planned.' },
  { key: 'session_idle_after_ms', label: 'Notebook idle timeout', info: '' },
] as const
const groupOptions = computed(() => {
  const labels = new Map<string, string>()
  for (const group of [...myGroups.value, ...discoverableGroups.value]) labels.set(group.id, group.name)
  for (const entry of draft.value?.group_quotas ?? []) {
    if (!labels.has(entry.group_id)) labels.set(entry.group_id, entry.group_id)
  }
  return [...labels].map(([value, label]) => ({ value, label }))
})

const config = ref<ComputeConfigBody | null>(null)
const draft = ref<ComputeConfigDraft | null>(null)
const baseline = ref('')
const loading = ref(false)
const unsupported = ref(false)
const loadError = ref<string | null>(null)
const saving = ref(false)
const saveError = ref<string | null>(null)
const saveMessage = ref<string | null>(null)

const dirty = computed(() => Boolean(draft.value && JSON.stringify(draft.value) !== baseline.value))
const clientErrors = computed(() => draft.value ? validateComputeConfigDraft(draft.value) : [])

function seedConfig(stored: ComputeConfigBody) {
  config.value = stored
  draft.value = computeConfigDraftFromBody(stored)
  baseline.value = JSON.stringify(draft.value)
}

async function loadConfig() {
  loading.value = true
  unsupported.value = false
  loadError.value = null
  saveError.value = null
  saveMessage.value = null
  try {
    seedConfig(await getComputeConfig())
  } catch (error) {
    config.value = null
    draft.value = null
    if (isComputeAdminUnsupported(error)) unsupported.value = true
    else loadError.value = computeAdminErrorMessage(error)
  } finally {
    loading.value = false
  }
}

// After a failed save the node may hold other settings, so they are read again.
function resetConfig() {
  if (saveError.value) return void loadConfig()
  if (config.value) seedConfig(config.value)
  saveError.value = null
  saveMessage.value = null
}

async function saveConfig() {
  if (!draft.value || clientErrors.value.length || saving.value || !dirty.value) return
  saving.value = true
  saveError.value = null
  saveMessage.value = null
  try {
    // The PUT replaces the whole configuration, so a change made elsewhere since the read would be undone.
    if (stableJson(await getComputeConfig()) !== stableJson(config.value)) {
      saveError.value = 'Not saved. The compute settings changed elsewhere. Reset loads the current ones.'
      return
    }
    // Settings this page does not show go back as they came.
    const { revision, ...shown } = config.value!
    const stored = await putComputeConfig({ ...shown, ...computeConfigBodyFromDraft(draft.value), ...(revision ? { expected_revision: revision } : {}) })
    seedConfig(stored)
    saveMessage.value = 'Compute settings saved'
  } catch (error) {
    saveError.value = computeAdminErrorMessage(error)
  } finally {
    saving.value = false
  }
}

function addLink() {
  draft.value?.links.push({
    from: '',
    to: '',
    bandwidth: { value: '', unit: 'MiB' },
  })
}

function removeLink(index: number) {
  draft.value?.links.splice(index, 1)
}

// The override just added opens at once.
const addedQuota = ref(-1)
function addGroupQuota() {
  if (!draft.value) return
  const selected = new Set(draft.value.group_quotas.map((entry) => entry.group_id))
  const groupId = groupOptions.value.find((option) => !selected.has(option.value))?.value ?? ''
  addedQuota.value = draft.value.group_quotas.push({ group_id: groupId, quota: emptyQuotaDraft() }) - 1
}

function removeGroupQuota(index: number) {
  draft.value?.group_quotas.splice(index, 1)
}

const snapshots = ref<ComputeSnapshotsResponse | null>(null)
const snapshotGroupId = ref('')
const snapshotLoading = ref(false)
const snapshotError = ref<string | null>(null)

// Only the newest read counts, so a slow answer never shows the demand of another group.
let snapshotReads = 0
async function loadSnapshots() {
  const mine = ++snapshotReads
  snapshotLoading.value = true
  snapshotError.value = null
  try {
    const answer = await getComputeSnapshots(snapshotGroupId.value || undefined)
    if (mine === snapshotReads) snapshots.value = answer
  } catch (error) {
    if (mine === snapshotReads) snapshotError.value = computeAdminErrorMessage(error)
  } finally {
    if (mine === snapshotReads) snapshotLoading.value = false
  }
}
watch(snapshotGroupId, () => void loadSnapshots())

const drainBusy = ref(false)
const drainError = ref<string | null>(null)
const drainMessage = ref<string | null>(null)

async function setDrain(draining: boolean) {
  if (drainBusy.value) return
  drainBusy.value = true
  drainError.value = null
  drainMessage.value = null
  try {
    const response = await setComputeDrain(draining)
    if (snapshots.value) snapshots.value.operator_draining = response.draining
    drainMessage.value = response.changed
      ? `This node is now ${response.draining ? 'draining' : 'accepting new compute work'}.`
      : `This node was already ${response.draining ? 'draining' : 'accepting new compute work'}.`
  } catch (error) {
    drainError.value = computeAdminErrorMessage(error)
  } finally {
    drainBusy.value = false
  }
}

const { localNodeId, displayName } = useRealmNodes()
const thisNode = computed(() => (localNodeId.value ? displayName(localNodeId.value) : ''))

function groupName(groupId: string): string {
  return groupOptions.value.find((option) => option.value === groupId)?.label ?? groupId
}

function quotaValue(value: number | undefined, kind: 'count' | 'bytes' | 'duration' = 'count'): string {
  if (value == null) return 'No limit'
  if (kind === 'bytes') return formatBytes(value)
  if (kind === 'duration') return formatDuration(value)
  return formatNumber(value)
}

// What each folded part of the settings holds now.
const filled = (value: string | number | undefined) => String(value ?? '').trim()
const amount = (field: { value: string | number; unit: string } | undefined, suffix = '') => (field && filled(field.value) ? `${filled(field.value)}\u00a0${field.unit}${suffix}` : '')
const linksSummary = computed(() => {
  const count = draft.value?.links.length ?? 0
  const base = amount(draft.value?.pessimistic_bandwidth, '/s')
  return spaced([`${count} ${count === 1 ? 'link' : 'links'}`, base && `Default ${base}`])
})
// What people notice of the timing; the other values stand in the open part.
const timingSummary = computed(() => {
  const idle = amount(draft.value?.session_idle_after_ms)
  return idle ? `Notebooks stop after ${idle} idle` : 'Not set'
})
function quotaSummary(quota: ComputeConfigDraft['default_group_quota']): string {
  const limits = (parts: string[]) => parts.filter(Boolean).join(', ') || 'no limit'
  const count = (value: string | number | undefined, unit: string) => (filled(value) ? `${filled(value)} ${unit}` : '')
  return spaced([
    `Per group: ${limits([count(quota.max_jobs, 'runs'), count(quota.max_cpu_cores, 'CPU cores'), amount(quota.max_ram_bytes, ' RAM'), amount(quota.max_disk_bytes, ' disk')])}`,
    `Per run: ${limits([amount(quota.max_job_walltime_ms), count(quota.max_job_cpu_cores, 'CPU cores'), amount(quota.max_job_ram_bytes, ' RAM'), amount(quota.max_job_disk_bytes, ' disk')])}`,
  ])
}

// Nodes that reported in the same minute need no column for it.
const observedTogether = computed(() => {
  const times = new Set((snapshots.value?.nodes ?? []).map((node) => formatDateTime(node.observed_at_ms)))
  if (times.size !== 1) return ''
  const at = snapshots.value!.nodes[0]!.observed_at_ms
  // A report of today needs no date.
  return new Date(at).toDateString() === new Date().toDateString() ? formatClock(at) : [...times][0]!
})
const idle = ({ reserved, demand_groups }: ComputeSnapshotsResponse['nodes'][number]) =>
  !reserved.count && !reserved.cpu_cores && !reserved.ram_bytes && !reserved.disk_bytes && !demand_groups
/** The groups with unfinished runs; a report that was cut names at least so many. */
const activeGroups = (node: ComputeSnapshotsResponse['nodes'][number]) => `${node.demand_truncated ? 'at least ' : ''}${formatNumber(node.demand_groups)}`
/** The figures of one node as a line, for a window without room for columns. */
const nodeStates = (node: ComputeSnapshotsResponse['nodes'][number]): Array<{ word: string; look: 'success' | 'warn' | 'destructive' }> => [
  node.compute_draining ? { word: 'Draining', look: 'warn' } : { word: 'Accepting', look: 'success' },
  ...(node.leaving ? [{ word: 'Leaving', look: 'destructive' as const }] : []),
]
const nodeLine = (node: ComputeSnapshotsResponse['nodes'][number]) => (idle(node) ? 'Nothing reserved' : spaced([
  `${formatNumber(node.reserved.count)} ${node.reserved.count === 1 ? 'run' : 'runs'}`,
  `${formatNumber(node.reserved.cpu_cores)} cores`,
  `${formatBytes(node.reserved.ram_bytes)} RAM`,
  `${formatBytes(node.reserved.disk_bytes)} disk`,
  `${activeGroups(node)} active ${node.demand_groups === 1 ? 'group' : 'groups'}`,
].map((part) => part.replaceAll(' ', '\u00a0'))))
const groupFacts = computed(() => {
  const group = snapshots.value?.group
  if (!group) return []
  const { demand, quota } = group
  return [
    { label: 'Runs', icon: Workflow, value: formatNumber(demand.count), limit: quotaValue(quota.max_jobs) },
    { label: 'CPU cores', icon: Cpu, value: formatNumber(demand.cpu_cores), limit: quotaValue(quota.max_cpu_cores) },
    { label: 'RAM', icon: MemoryStick, value: formatBytes(demand.ram_bytes), limit: quotaValue(quota.max_ram_bytes, 'bytes') },
    { label: 'Disk', icon: HardDrive, value: formatBytes(demand.disk_bytes), limit: quotaValue(quota.max_disk_bytes, 'bytes') },
  ]
})

async function loadAll() {
  await Promise.all([loadConfig(), loadSnapshots()])
}

// Unsaved edits stay; only the reports of the nodes are read again then.
watch(() => props.revision, () => {
  if (ready.value) void (dirty.value ? loadSnapshots() : loadAll())
})

let loaded = false
watch(
  ready,
  (isReady) => {
    if (isReady && !loaded) {
      loaded = true
      void loadAll()
    }
  },
  { immediate: true },
)
</script>

<template>
  <div v-if="!bootstrapped" class="w-full space-y-3 page-x py-6">
    <Skeleton class="h-24" />
    <Skeleton class="h-40" />
  </div>

  <div v-else class="w-full min-w-0 space-y-8 page-x py-6">
    <!-- What runs now comes first; the switch acts at once, the settings below wait for Save. -->
    <section id="compute-snapshots" class="scroll-mt-24">
      <SectionHeading title="Reserved on nodes" :icon="Server" :level="3" :info="`Approximate: each node reports on its own schedule.${observedTogether ? ` Observed ${observedTogether}.` : ''}`" />
      <ErrorPanel v-if="snapshotError" :message="snapshotError" @retry="loadSnapshots" />
      <template v-else-if="snapshots">
        <div class="surface divide-y divide-border-subtle" :aria-busy="snapshotLoading">
          <table v-if="snapshots.nodes.length" class="data-table data-table-tall [&_:is(th,td):first-child]:pl-5 [&_:is(th,td):last-child]:pr-5">
            <caption class="sr-only">Compute reserved on the nodes</caption>
            <thead class="max-sm:hidden">
              <tr>
                <th>Node</th>
                <th class="num w-[13%]">Runs</th>
                <th class="num w-[13%]">CPU cores</th>
                <th class="num w-[13%]">RAM</th>
                <th class="num w-[13%]">Disk</th>
                <th class="num w-[13%]" title="Groups with unfinished runs">Active groups</th>
                <th v-if="!observedTogether">Observed</th>
                <th class="w-[16%] text-right!">State</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="node in snapshots.nodes" :key="node.node_id">
                <td class="font-medium max-sm:pr-5!">
                  <div class="flex items-center gap-3">
                    <IconTile :icon="Server" size="sm" class="max-sm:self-start" />
                    <div class="min-w-0 max-sm:flex-1">
                      <div class="flex flex-wrap items-center justify-between gap-x-2">
                        <NodeLabel :node-id="node.node_id" class="[&_span]:text-sm" />
                        <span class="flex gap-1 sm:hidden"><Badge v-for="state in nodeStates(node)" :key="state.word" state :variant="state.look">{{ state.word }}</Badge></span>
                      </div>
                      <p class="font-normal type-secondary sm:hidden">{{ nodeLine(node) }}</p>
                    </div>
                  </div>
                </td>
                <td class="num max-sm:hidden">{{ formatNumber(node.reserved.count) }}</td>
                <td class="num max-sm:hidden">{{ formatNumber(node.reserved.cpu_cores) }}</td>
                <td class="num max-sm:hidden">{{ formatBytes(node.reserved.ram_bytes) }}</td>
                <td class="num max-sm:hidden">{{ formatBytes(node.reserved.disk_bytes) }}</td>
                <td class="num max-sm:hidden">{{ activeGroups(node) }}</td>
                <td v-if="!observedTogether" class="whitespace-nowrap text-muted-foreground max-sm:hidden">{{ formatDateTime(node.observed_at_ms) }}</td>
                <td class="max-sm:hidden">
                  <div class="flex flex-wrap justify-end gap-1">
                    <Badge v-for="state in nodeStates(node)" :key="state.word" state :variant="state.look">{{ state.word }}</Badge>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
          <EmptyState v-else compact bare :icon="Server" title="No node reports yet" />
        </div>

        <div class="surface mt-4 divide-y divide-border-subtle">
          <label id="compute-drain" class="flex min-h-14 cursor-pointer items-center gap-3 px-5 py-3">
            <IconTile :icon="ServerCog" size="sm" />
            <span class="min-w-0 flex-1">
              <span class="text-sm font-medium text-foreground">
                {{ snapshots.operator_draining ? 'Draining' : 'Accept new runs' }}{{ thisNode ? ' on ' : '' }}<span class="whitespace-nowrap">{{ thisNode }}
                <InfoHint label="Queued work continues while the switch is off." name="About accepting runs" /></span>
              </span>
              <span v-if="drainError" class="block text-[13px] leading-[18px] text-destructive">{{ drainError }}</span>
              <span v-else-if="drainMessage" class="block text-[13px] leading-[18px] text-status-ok">{{ drainMessage }}</span>
            </span>
            <!-- On while the node accepts work, as the node table above says. -->
            <Switch :checked="!snapshots.operator_draining" :disabled="drainBusy" aria-label="Accept new compute work on this node" @update:checked="(accepting: boolean) => setDrain(!accepting)" />
          </label>

          <div class="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
            <IconTile :icon="Users" size="sm" />
            <span class="flex-1 text-sm font-medium text-foreground">Group demand</span>
            <div class="flex min-w-0 items-center gap-2 max-sm:w-full">
              <Button v-if="snapshotGroupId" variant="ghost" size="sm" :disabled="snapshotLoading" @click="snapshotGroupId = ''">Clear</Button>
              <SearchableSelect v-model="snapshotGroupId" :options="groupOptions" placeholder="Select group" class="w-56 max-sm:flex-1" aria-label="Group demand lookup" />
            </div>
          </div>

          <div v-if="snapshots.group" class="space-y-4 px-5 py-4">
            <p class="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
              {{ groupName(snapshots.group.group_id) }}
              <Badge v-if="snapshots.group.truncated" variant="warn">Demand cut</Badge>
            </p>
            <dl class="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <FactTile v-for="fact in groupFacts" :key="fact.label" :icon="fact.icon" :label="fact.label">
                {{ fact.value }}
                <span class="block type-secondary font-normal">Quota {{ fact.limit }}</span>
              </FactTile>
            </dl>
            <p class="type-secondary">
              Per run: {{ spaced([
                `${quotaValue(snapshots.group.quota.max_job_cpu_cores)} CPU`,
                `${quotaValue(snapshots.group.quota.max_job_ram_bytes, 'bytes')} RAM`,
                `${quotaValue(snapshots.group.quota.max_job_disk_bytes, 'bytes')} disk`,
                `${quotaValue(snapshots.group.quota.max_job_walltime_ms, 'duration')} run time`,
              ]) }}
            </p>
          </div>
        </div>

        <Notice v-if="snapshots.departure" tone="warning" class="mt-4">
          <div class="flex flex-wrap items-center gap-2 font-medium">
            This node has a departure report with {{ snapshots.departure.unresolved.length }} unresolved executions.
            <Badge v-if="snapshots.departure.truncated" variant="warn">List cut</Badge>
          </div>
          <p class="mt-1">Membership generation {{ snapshots.departure.membership_generation }}. Unresolved never means finished.</p>
        </Notice>
      </template>
      <div v-else-if="snapshotLoading" class="space-y-2"><Skeleton class="h-20" /><Skeleton class="h-20" /></div>
    </section>

    <template v-if="loading && !draft">
      <Skeleton class="h-44" />
      <Skeleton class="h-64" />
    </template>
    <EmptyState v-else-if="unsupported" :icon="Cpu" title="Compute configuration is unavailable" description="This node may lack the realm configuration.">
      <Button @click="loadConfig">Try again</Button>
    </EmptyState>
    <ErrorPanel v-else-if="loadError" :message="loadError" @retry="loadConfig" />

    <!-- One form with one Save: links, timing and quotas are stored together. -->
    <section v-else-if="draft">
      <SectionHeading title="Defaults and limits" :icon="Cpu" :level="3" />
      <div class="surface divide-y divide-border-subtle">
        <SettingsFold id="compute-links" class="scroll-mt-24" title="Bandwidth links" :icon="Network" :summary="linksSummary">
          <ul class="divide-y divide-border-subtle" aria-label="Bandwidth links">
            <li v-if="draft.links.length" class="link-row py-2 type-label max-sm:hidden!" aria-hidden="true"><span>From</span><span /><span>To</span><span>Bandwidth</span></li>
            <li v-for="(link, index) in draft.links" :key="index" class="link-row py-2.5">
              <label class="min-w-0"><span class="mb-1 block type-label sm:hidden">From</span><Input v-model="link.from" list="compute-locations" placeholder="From" :aria-label="`From location for link ${index + 1}`" /></label>
              <ArrowRight class="size-4 text-muted-foreground max-sm:mt-5" aria-hidden="true" />
              <label class="min-w-0"><span class="mb-1 block type-label sm:hidden">To</span><Input v-model="link.to" list="compute-locations" placeholder="To" :aria-label="`To location for link ${index + 1}`" /></label>
              <div class="min-w-0 max-sm:col-span-3">
                <span class="mb-1 block type-label sm:hidden">Bandwidth</span>
                <span class="flex min-w-0 items-center gap-2">
                  <AmountField v-model="link.bandwidth" class="flex-1" :units="bandwidthUnitOptions" :label="`Bandwidth for link ${index + 1}`" />
                  <IconButton :label="`Remove link ${index + 1}`" class="text-muted-foreground" @click="removeLink(index)"><Trash2 class="size-4" /></IconButton>
                </span>
              </div>
            </li>
            <li class="link-row py-2.5">
              <span class="text-sm font-medium text-foreground col-span-3">Default bandwidth</span>
              <AmountField v-model="draft.pessimistic_bandwidth" class="max-sm:col-span-3 sm:mr-10" :units="bandwidthUnitOptions" label="Default bandwidth" />
            </li>
            <li class="px-5 py-3"><Button size="sm" variant="outline" @click="addLink"><Plus class="h-3.5 w-3.5" /> Add link</Button></li>
          </ul>
          <datalist id="compute-locations">
            <option v-for="location in knownLocations" :key="location" :value="location" />
          </datalist>
        </SettingsFold>

        <SettingsFold id="compute-timing" class="scroll-mt-24" title="Timing" :icon="Clock" :summary="timingSummary">
          <div class="divide-y divide-border-subtle">
            <div v-for="timing in TIMINGS" :key="timing.key" class="flex items-center justify-between gap-x-4 px-5 py-2.5">
              <span class="flex items-center gap-1.5 text-sm font-medium text-foreground">{{ timing.label }} <InfoHint v-if="timing.info" :label="timing.info" :name="`About ${timing.label}`" /></span>
              <AmountField v-model="draft[timing.key]" class="w-48 shrink-0 max-sm:w-40" :units="DURATION_UNITS" :label="timing.label" />
            </div>
          </div>
        </SettingsFold>

        <SettingsFold id="compute-quotas" class="scroll-mt-24" title="Default quotas" :icon="Gauge" :summary="quotaSummary(draft.default_group_quota)">
          <ComputeQuotaFields v-model="draft.default_group_quota" />
        </SettingsFold>

        <section id="compute-overrides" class="scroll-mt-24">
          <div class="flex min-h-14 items-center gap-3 px-5 py-3">
            <IconTile :icon="Users" size="sm" />
            <h4 class="min-w-0 text-sm font-medium text-foreground max-sm:flex-1 sm:mr-3 sm:w-60"><span class="flex items-center gap-1.5">Group overrides <InfoHint label="An override replaces every default quota of the group." name="About group overrides" /></span><span v-if="!draft.group_quotas.length" class="block font-normal type-secondary sm:hidden">None</span></h4>
            <span v-if="!draft.group_quotas.length" class="flex-1 type-secondary max-sm:hidden">None</span>
            <Button size="sm" variant="outline" class="ml-auto" @click="addGroupQuota"><Plus class="h-3.5 w-3.5" /> Add override</Button>
          </div>
          <SettingsFold v-for="(entry, index) in draft.group_quotas" :key="index" class="border-t border-border-subtle" :title="entry.group_id ? groupName(entry.group_id) : `Override ${index + 1}`" :icon="Users" :summary="quotaSummary(entry.quota)" :start-open="addedQuota === index">
            <div class="flex items-center justify-between gap-2 px-5 pt-4">
              <SearchableSelect v-model="entry.group_id" :options="groupOptions" placeholder="Select group" class="max-w-sm flex-1" :aria-label="`Group for quota override ${index + 1}`" />
              <IconButton :label="`Remove quota override ${index + 1}`" class="text-muted-foreground" @click="removeGroupQuota(index)"><Trash2 class="size-4" /></IconButton>
            </div>
            <ComputeQuotaFields v-model="entry.quota" />
          </SettingsFold>
        </section>

        <!-- The foot follows the page while something is unsaved. -->
        <div
          class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-b-xl py-3 pl-5"
          :class="dirty ? 'sticky bottom-0 z-10 bg-card pr-20 shadow-lg lg:pr-12 max-md:bottom-[calc(4.0625rem+max(env(safe-area-inset-bottom),0.5rem))]' : 'pr-5'"
        >
          <div class="min-w-0 flex-1 basis-64 text-[13px] leading-[18px] empty:hidden" role="status">
            <p v-if="saveError" class="text-destructive">{{ saveError }}</p>
            <ul v-else-if="clientErrors.length" class="space-y-0.5 text-destructive">
              <li v-for="error in clientErrors" :key="error">{{ error }}</li>
            </ul>
            <p v-else-if="saveMessage && !dirty" class="text-status-ok">{{ saveMessage }}</p>
            <p v-else-if="dirty" class="flex items-center gap-2 text-muted-foreground">
              <TriangleAlert class="size-4 shrink-0 text-status-warn" aria-hidden="true" /> Saving replaces all compute settings, including links and group quotas.
            </p>
          </div>
          <div class="ml-auto flex items-center gap-2">
            <Button v-if="dirty" variant="outline" size="sm" :disabled="saving" @click="resetConfig">Reset</Button>
            <Button size="sm" :disabled="!dirty || saving || clientErrors.length > 0" @click="saveConfig"><Save class="h-3.5 w-3.5" /> {{ saving ? 'Saving…' : 'Save' }}</Button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.link-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 1rem minmax(0, 1fr);
  align-items: center;
  gap: 0.5rem 0.75rem;
  padding-inline: 1.25rem;
}
@media (width >= 40rem) {
  .link-row { grid-template-columns: minmax(0, 1fr) 1rem minmax(0, 1fr) 17.5rem; }
}
</style>
