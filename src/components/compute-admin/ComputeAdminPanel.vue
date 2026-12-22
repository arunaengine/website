<script setup lang="ts">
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
import { formatBytes, formatClock, formatDateTime, formatDuration, formatNumber, spaced } from '@/lib/utils'
import { Activity, ArrowRight, Clock, Cpu, Gauge, HardDrive, ListTodo, MemoryStick, Network, Plus, Save, ServerCog, Trash2, TriangleAlert, Users } from '@lucide/vue'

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
  { key: 'session_idle_after_ms', label: 'Session idle timeout', info: 'A notebook session ends after this long without a cell run.' },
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
    // The PUT replaces the whole configuration, so settings this page does not show go back as they came.
    const stored = await putComputeConfig({ ...config.value, ...computeConfigBodyFromDraft(draft.value) })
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

function addGroupQuota() {
  if (!draft.value) return
  const selected = new Set(draft.value.group_quotas.map((entry) => entry.group_id))
  const groupId = groupOptions.value.find((option) => !selected.has(option.value))?.value ?? ''
  draft.value.group_quotas.push({ group_id: groupId, quota: emptyQuotaDraft() })
}

function removeGroupQuota(index: number) {
  draft.value?.group_quotas.splice(index, 1)
}

const snapshots = ref<ComputeSnapshotsResponse | null>(null)
const snapshotGroupId = ref('')
const snapshotLoading = ref(false)
const snapshotError = ref<string | null>(null)

async function loadSnapshots() {
  snapshotLoading.value = true
  snapshotError.value = null
  try {
    snapshots.value = await getComputeSnapshots(snapshotGroupId.value || undefined)
  } catch (error) {
    snapshotError.value = computeAdminErrorMessage(error)
  } finally {
    snapshotLoading.value = false
  }
}

function clearSnapshotGroup() {
  snapshotGroupId.value = ''
  void loadSnapshots()
}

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

function groupName(groupId: string): string {
  return groupOptions.value.find((option) => option.value === groupId)?.label ?? groupId
}

function quotaValue(value: number | undefined, kind: 'count' | 'bytes' | 'duration' = 'count'): string {
  if (value == null) return 'No limit'
  if (kind === 'bytes') return formatBytes(value)
  if (kind === 'duration') return formatDuration(value)
  return formatNumber(value)
}

// Nodes that reported in the same minute share one line above the table.
const observedTogether = computed(() => {
  const times = new Set((snapshots.value?.nodes ?? []).map((node) => formatDateTime(node.observed_at_ms)))
  if (times.size !== 1) return ''
  const at = snapshots.value!.nodes[0]!.observed_at_ms
  // A report of today needs no date.
  return new Date(at).toDateString() === new Date().toDateString() ? formatClock(at) : [...times][0]!
})
const groupFacts = computed(() => {
  const group = snapshots.value?.group
  if (!group) return []
  const { demand, quota } = group
  return [
    { label: 'Runs', icon: ListTodo, value: formatNumber(demand.count), limit: quotaValue(quota.max_jobs) },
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
  <div v-if="!bootstrapped" class="w-full space-y-3 px-4 py-6 sm:px-6">
    <Skeleton class="h-24" />
    <Skeleton class="h-40" />
  </div>

  <div v-else class="w-full min-w-0 space-y-8 px-4 py-6 sm:px-6">
    <template v-if="loading && !draft">
      <Skeleton class="h-44" />
      <Skeleton class="h-64" />
    </template>
    <EmptyState v-else-if="unsupported" :icon="Cpu" title="Compute configuration is unavailable" description="This node may lack the realm configuration.">
      <Button @click="loadConfig">Try again</Button>
    </EmptyState>
    <ErrorPanel v-else-if="loadError" :message="loadError" @retry="loadConfig" />

    <template v-else-if="draft">
      <section id="compute-links" class="scroll-mt-24">
        <SectionHeading title="Bandwidth links" :icon="Network" :level="3" info="Bandwidth is directional. Set each direction separately.">
          <template #actions>
            <Button size="sm" variant="outline" @click="addLink"><Plus class="h-3.5 w-3.5" /> Add link</Button>
          </template>
        </SectionHeading>
        <div class="surface">
          <ul class="divide-y divide-border-subtle" aria-label="Bandwidth links">
            <li v-if="draft.links.length" class="link-row py-2.5 type-label max-sm:hidden!" aria-hidden="true"><span>From</span><span /><span>To</span><span>Bandwidth</span></li>
            <li v-for="(link, index) in draft.links" :key="index" class="link-row py-2.5">
              <Input v-model="link.from" list="compute-locations" placeholder="From" :aria-label="`From location for link ${index + 1}`" />
              <ArrowRight class="size-4 text-muted-foreground" aria-hidden="true" />
              <Input v-model="link.to" list="compute-locations" placeholder="To" :aria-label="`To location for link ${index + 1}`" />
              <span class="flex min-w-0 items-center gap-2 max-sm:col-span-3">
                <AmountField v-model="link.bandwidth" class="flex-1" :units="bandwidthUnitOptions" :label="`Bandwidth for link ${index + 1}`" />
                <IconButton :label="`Remove link ${index + 1}`" class="text-muted-foreground" @click="removeLink(index)"><Trash2 class="size-4" /></IconButton>
              </span>
            </li>
            <li class="link-row py-2.5">
              <span class="text-sm font-medium text-foreground max-sm:col-span-3 sm:col-span-3">Default bandwidth</span>
              <AmountField v-model="draft.pessimistic_bandwidth" class="max-sm:col-span-3 sm:mr-10" :units="bandwidthUnitOptions" label="Default bandwidth" />
            </li>
          </ul>
          <datalist id="compute-locations">
            <option v-for="location in knownLocations" :key="location" :value="location" />
          </datalist>
        </div>
      </section>

      <section id="compute-timing" class="scroll-mt-24">
        <SectionHeading title="Timing" :icon="Clock" :level="3" />
        <div class="surface divide-y divide-border-subtle">
          <div v-for="timing in TIMINGS" :key="timing.key" class="flex items-center justify-between gap-x-6 gap-y-2 px-5 py-3 max-sm:flex-wrap">
            <span class="flex items-center gap-1.5 text-sm font-medium text-foreground">{{ timing.label }} <InfoHint :label="timing.info" :name="`About ${timing.label}`" /></span>
            <AmountField v-model="draft[timing.key]" class="w-48" :units="DURATION_UNITS" :label="timing.label" />
          </div>
        </div>
      </section>

      <section id="compute-quotas" class="scroll-mt-24">
        <SectionHeading title="Compute quotas" :icon="Gauge" :level="3" info="For groups without an override. A blank field means no limit." />
        <ComputeQuotaFields v-model="draft.default_group_quota" class="surface" />
      </section>

      <section id="compute-overrides" class="scroll-mt-24">
        <SectionHeading title="Group overrides" :icon="Users" :level="3" info="An override replaces all default quotas of its group. A blank field means no limit.">
          <template #actions>
            <Button size="sm" variant="outline" @click="addGroupQuota"><Plus class="h-3.5 w-3.5" /> Add override</Button>
          </template>
        </SectionHeading>
        <div v-if="draft.group_quotas.length" class="space-y-4">
          <div v-for="(entry, index) in draft.group_quotas" :key="index" class="surface divide-y divide-border-subtle">
            <div class="flex items-center justify-between gap-2 px-5 py-3">
              <SearchableSelect v-model="entry.group_id" :options="groupOptions" placeholder="Select group" class="max-w-sm flex-1" :aria-label="`Group for quota override ${index + 1}`" />
              <IconButton :label="`Remove quota override ${index + 1}`" class="text-muted-foreground" @click="removeGroupQuota(index)"><Trash2 class="size-4" /></IconButton>
            </div>
            <ComputeQuotaFields v-model="entry.quota" />
          </div>
        </div>
        <EmptyState v-else compact :icon="Users" title="No group overrides" />
      </section>

      <!-- One bar for links, timing and quotas: it follows the page while something is unsaved. -->
      <div
        class="surface flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-3 pl-5"
        :class="dirty ? 'sticky bottom-4 z-10 pr-20 shadow-lg max-md:bottom-[calc(4.0625rem+max(env(safe-area-inset-bottom),0.5rem))]' : 'pr-5'"
      >
        <div class="min-w-0 flex-1 basis-64 text-[13px] leading-[18px]" role="status">
          <p v-if="saveError" class="text-destructive">{{ saveError }}</p>
          <ul v-else-if="clientErrors.length" class="space-y-0.5 text-destructive">
            <li v-for="error in clientErrors" :key="error">{{ error }}</li>
          </ul>
          <p v-else-if="saveMessage && !dirty" class="text-status-ok">{{ saveMessage }}</p>
          <p v-else class="flex items-center gap-2 text-muted-foreground">
            <TriangleAlert class="size-4 shrink-0 text-status-warn" aria-hidden="true" /> Saving replaces all compute settings, including links and group quotas.
          </p>
        </div>
        <div class="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" :disabled="!dirty || saving" @click="resetConfig">Reset</Button>
          <Button size="sm" :disabled="!dirty || saving || clientErrors.length > 0" @click="saveConfig"><Save class="h-3.5 w-3.5" /> {{ saving ? 'Saving…' : 'Save' }}</Button>
        </div>
      </div>
    </template>

    <section id="compute-snapshots" class="scroll-mt-24">
      <SectionHeading title="Reserved on nodes" :icon="Activity" :level="3" :count="observedTogether ? `Observed ${observedTogether}` : undefined" info="Approximate: each node reports on its own schedule." />
      <ErrorPanel v-if="snapshotError" :message="snapshotError" @retry="loadSnapshots" />
      <template v-else-if="snapshots">
        <div class="surface divide-y divide-border-subtle">
          <table v-if="snapshots.nodes.length" class="data-table data-table-tall data-table-stack [&_:is(th,td):first-child]:pl-5 [&_:is(th,td):last-child]:pr-5 max-sm:[&_td]:pl-5!">
            <caption class="sr-only">Compute reserved on the nodes</caption>
            <thead>
              <tr>
                <th>Node</th>
                <th class="num">Runs</th>
                <th class="num">CPU cores</th>
                <th class="num">RAM</th>
                <th class="num">Disk</th>
                <th>Demand</th>
                <th v-if="!observedTogether">Observed</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="node in snapshots.nodes" :key="node.node_id">
                <td class="font-medium [&_span]:text-sm"><NodeLabel :node-id="node.node_id" /></td>
                <td data-label="Runs" class="num">{{ formatNumber(node.reserved.count) }}</td>
                <td data-label="CPU cores" class="num">{{ formatNumber(node.reserved.cpu_cores) }}</td>
                <td data-label="RAM" class="num">{{ formatBytes(node.reserved.ram_bytes) }}</td>
                <td data-label="Disk" class="num">{{ formatBytes(node.reserved.disk_bytes) }}</td>
                <td data-label="Demand" class="whitespace-nowrap">
                  {{ formatNumber(node.demand_groups) }}{{ node.demand_groups === 1 ? ' group' : ' groups' }}
                  <Badge v-if="node.demand_truncated" variant="warn" class="ml-1">List cut</Badge>
                </td>
                <td v-if="!observedTogether" data-label="Observed" class="whitespace-nowrap text-muted-foreground">{{ formatDateTime(node.observed_at_ms) }}</td>
                <td data-label="State">
                  <div class="flex flex-wrap gap-1">
                    <Badge state v-if="node.compute_draining" variant="warn">Draining</Badge>
                    <Badge state v-else variant="success">Accepting runs</Badge>
                    <Badge state v-if="node.leaving" variant="destructive">Leaving</Badge>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
          <EmptyState v-else compact bare :icon="Activity" title="No node reports yet" />

          <div class="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
            <span class="flex-1 text-sm font-medium text-foreground">Demand of one group</span>
            <div class="flex min-w-0 items-center gap-2 max-sm:w-full">
              <SearchableSelect v-model="snapshotGroupId" :options="groupOptions" placeholder="Select group" class="w-56 max-sm:flex-1" aria-label="Group demand lookup" />
              <Button variant="outline" size="sm" :disabled="snapshotLoading || !snapshotGroupId" @click="loadSnapshots">Look up</Button>
              <Button v-if="snapshots.group" variant="ghost" size="sm" :disabled="snapshotLoading" @click="clearSnapshotGroup">Clear</Button>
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

    <section id="compute-drain" class="scroll-mt-24">
      <SectionHeading title="New runs on this node" :icon="ServerCog" :level="3" />
      <label class="surface flex items-center gap-3 px-5 py-4">
        <IconTile :icon="ServerCog" size="sm" />
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium text-foreground">{{ snapshots?.operator_draining ? 'Draining' : 'Accept new runs' }}</span>
          <span v-if="drainError" class="block text-[13px] leading-[18px] text-destructive">{{ drainError }}</span>
          <span v-else-if="drainMessage" class="block text-[13px] leading-[18px] text-status-ok">{{ drainMessage }}</span>
          <span v-else class="block type-secondary">Current and queued work continues either way</span>
        </span>
        <!-- On while the node accepts work, as the node table above says. -->
        <Switch :checked="Boolean(snapshots) && !snapshots?.operator_draining" :disabled="drainBusy || !snapshots" aria-label="Accept new compute work on this node" @update:checked="(accepting: boolean) => setDrain(!accepting)" />
      </label>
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
