<script setup lang="ts">
// One row of the bucket's checks: the saved count of the whole bucket, how many of
// its current objects carry the bucket's rules.
// Observed only: it counts objects that CARRY the rules, which is not proof that every copy of
// them sits somewhere the rules allow.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import SettingRow from '@/components/storage/SettingRow.vue'
import Button from '@/components/ui/Button.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import Progress from '@/components/ui/Progress.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatCard from '@/components/ui/StatCard.vue'
import { usePagedList } from '@/composables/usePagedList'
import { usePlacementPolicies } from '@/composables/usePlacementPolicies'
import { ApiError } from '@/lib/api'
import { placementPoliciesErrorMessage, runBulkToCompletion } from '@/lib/placementPolicies'
import type { BulkRunProgress, CoverageCountResponse } from '@/lib/placementPolicies'
import { formatDateTime, formatNumber } from '@/lib/utils'
import { ClipboardCheck } from '@lucide/vue'

// `nodeId`: the node whose copies are checked and changed; null for this node.
const props = defineProps<{ bucket: string; canApply: boolean; blockedReason: string | null; nodeId?: string | null }>()

const { getCoverageCount, startCoverageCount, runBucketPlacement } = usePlacementPolicies()

/** How often a running count is read again. */
const POLL_MS = 5000

const count = ref<CoverageCountResponse | null>(null)
const loading = ref(false)
const refusal = ref<string | null>(null)
const loadError = ref<string | null>(null)
let pollTimer: ReturnType<typeof setTimeout> | null = null

const bulkBusy = ref(false)
const bulkProgress = ref<BulkRunProgress | null>(null)
const blockedPage = usePagedList(computed(() => bulkProgress.value?.blocked ?? []))
const bulkError = ref<string | null>(null)
const staleRun = Symbol('stale placement run')
let runGeneration = 0
let disposed = false

const unreached = computed(() => count.value?.unreached ?? [])
const covered = computed(() =>
  count.value ? Math.max(0, count.value.observed - count.value.deleted - count.value.gaps) : null,
)

/** Every file carries the rules, by a finished count that missed no node and still fits the rules. */
const complete = computed(() => Boolean(count.value) && count.value!.status === 'finished' && !count.value!.rules_changed
  && !unreached.value.length && covered.value === count.value!.observed)

/** Where the counted files are; a part without files is left out, and so is "all of them here". */
const parts = computed(() => (count.value && count.value.registered !== count.value.observed
  ? [
      { label: 'Stored here', value: count.value.registered },
      { label: 'Held back here', value: count.value.quarantined },
      { label: 'Not here', value: count.value.absent },
      { label: 'Points elsewhere', value: count.value.reference_only },
      { label: 'Deleted', value: count.value.deleted },
    ].filter((part) => part.value > 0)
  : []))

function stopPolling() {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
}

let sequence = 0
// `start` replaces the saved count with a new one; a bucket never counted starts its first one.
async function load(start = false) {
  const request = ++sequence
  stopPolling()
  loading.value = true
  refusal.value = null
  loadError.value = null
  try {
    const node = props.nodeId ?? null
    let report = start ? await startCoverageCount(props.bucket, node) : await getCoverageCount(props.bucket, node)
    if (request !== sequence) return
    if (report.status === 'missing') report = await startCoverageCount(props.bucket, node)
    if (request !== sequence) return
    count.value = report
    if (report.status !== 'finished' && !disposed) pollTimer = setTimeout(() => void load(), POLL_MS)
  } catch (error) {
    if (request !== sequence) return
    count.value = null
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      refusal.value =
        error.message || 'This node refused to report the coverage of this bucket.'
    } else loadError.value = placementPoliciesErrorMessage(error)
  } finally {
    if (request === sequence) loading.value = false
  }
}

watch(
  () => [props.bucket, props.nodeId],
  () => {
    runGeneration += 1
    bulkBusy.value = false
    bulkProgress.value = null
    bulkError.value = null
    count.value = null
    void load()
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  disposed = true
  runGeneration += 1
  sequence += 1
  stopPolling()
})

async function applyToExisting() {
  if (bulkBusy.value || !props.canApply) return
  const bucket = props.bucket
  const node = props.nodeId ?? null
  const generation = ++runGeneration
  const current = () => generation === runGeneration && !disposed && props.bucket === bucket && (props.nodeId ?? null) === node
  bulkBusy.value = true
  bulkError.value = null
  bulkProgress.value = null
  try {
    const progress = await runBulkToCompletion(
      (request) => {
        if (!current()) throw staleRun
        return runBucketPlacement(bucket, request, node)
      },
      (progress) => {
        if (current()) bulkProgress.value = { ...progress }
      },
    )
    if (!current()) return
    bulkProgress.value = progress
    void load(true)
  } catch (error) {
    if (error === staleRun || !current()) return
    bulkError.value = placementPoliciesErrorMessage(error, 'bulk')
  } finally {
    if (generation === runGeneration) bulkBusy.value = false
  }
}
</script>

<template>
  <div class="space-y-4 px-5 py-4" data-check="coverage">
    <SettingRow label="Files with rules" :icon="ClipboardCheck" class="!p-0">
      <template #hint><InfoHint name="About files with rules" label="Counts files with rules, not where their copies are. Applying rules copies no files." /></template>
      <template v-if="count">
        <span class="tabular-nums text-foreground">{{ formatNumber(covered ?? 0) }} of {{ formatNumber(count.observed) }}</span>
        <Progress v-if="count.observed" :value="covered ?? 0" :max="count.observed" label="Files with rules" class="w-24" :bar-class="complete ? 'bg-mark-ok' : undefined" />
        <span v-for="part in parts" :key="part.label"><b class="font-medium text-foreground">{{ formatNumber(part.value) }}</b> {{ part.label.toLowerCase() }}</span>
        <span v-if="count.status !== 'finished'" class="inline-flex items-center gap-1.5"><Spinner label="Counting" /> Counting (partial)</span>
      </template>
      <Skeleton v-else-if="loading" class="h-3.5 w-56" />
      <template v-if="count" #action>
        <Button v-if="count.status === 'finished'" variant="outline" size="sm" :disabled="loading" :title="count.finished_at_ms ? `Counted ${formatDateTime(count.finished_at_ms)}` : undefined" @click="load(true)">Recount</Button>
        <Button v-if="props.canApply" variant="outline" size="sm" :disabled="bulkBusy" @click="applyToExisting">
          {{ bulkBusy ? 'Applying…' : bulkProgress ? 'Apply again' : 'Apply rules' }}
        </Button>
      </template>
    </SettingRow>
    <RefusalNote v-if="refusal" :message="refusal" />
    <ErrorPanel v-else-if="loadError" :message="loadError" @retry="() => load()" />
    <template v-else-if="count">
      <p v-if="!props.canApply && props.blockedReason" class="text-xs text-muted-foreground">{{ props.blockedReason }}</p>
      <Notice v-if="count.rules_changed" tone="warning">Rules changed since count</Notice>
      <Notice v-if="unreached.length" tone="warning">
        {{ unreached.length === 1 ? 'A node that writes' : `${unreached.length} nodes that write` }} part of this bucket did not
        answer, so its files are missing from these numbers.
      </Notice>
      <template v-if="bulkProgress">
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Looked at" :value="formatNumber(bulkProgress.observed)" />
          <StatCard label="Already carried them" :value="formatNumber(bulkProgress.covered)" />
          <StatCard label="Newly carrying them" :value="formatNumber(bulkProgress.minted)" />
          <StatCard label="Refused" :value="formatNumber(bulkProgress.blocked.length)" />
        </div>
        <Notice v-if="bulkProgress.message" tone="warning">{{ bulkProgress.message }}</Notice>
        <table v-if="bulkProgress.blocked.length" class="data-table-stack w-full text-left text-xs">
          <thead class="border-b border-border-subtle text-muted-foreground">
            <tr>
              <th class="py-2 pr-3 font-medium">Refused file</th>
              <th class="px-3 py-2 font-medium">Reason</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border-subtle">
            <tr v-for="gap in blockedPage.shown.value" :key="`${gap.key}:${gap.reason}`">
              <td class="break-all py-2 pr-3 font-mono">{{ gap.key }}</td>
              <td data-label="Reason" class="px-3 py-2">{{ gap.reason }}</td>
            </tr>
          </tbody>
        </table>
        <ListPager v-if="blockedPage.paged.value" v-model:page="blockedPage.page.value" v-model:page-size="blockedPage.pageSize.value" :total="blockedPage.total.value" class="-mx-5" />
      </template>
      <RefusalNote v-if="bulkError" :message="bulkError" />
    </template>
  </div>
</template>
