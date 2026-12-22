<script setup lang="ts">
// The saved count of the whole bucket: how many of its current objects carry the bucket's rules.
// Observed only: it counts objects that CARRY the rules, which is not proof that every copy of
// them sits somewhere the rules allow.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Notice from '@/components/ui/Notice.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatCard from '@/components/ui/StatCard.vue'
import { usePlacementPolicies } from '@/composables/usePlacementPolicies'
import { ApiError } from '@/lib/api'
import { placementPoliciesErrorMessage, runBulkToCompletion } from '@/lib/placementPolicies'
import type { BulkRunProgress, CoverageCountResponse } from '@/lib/placementPolicies'
import { formatDateTime, formatNumber } from '@/lib/utils'
import { Activity, ClipboardCheck } from '@lucide/vue'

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
const bulkError = ref<string | null>(null)
const staleRun = Symbol('stale placement run')
let runGeneration = 0
let disposed = false

const unreached = computed(() => count.value?.unreached ?? [])
const covered = computed(() =>
  count.value ? Math.max(0, count.value.observed - count.value.deleted - count.value.gaps) : null,
)

/** Where the counted files are; a part without files is left out. */
const parts = computed(() => (count.value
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
  <section class="surface">
    <header class="flex items-center gap-2 border-b border-border-subtle px-5 py-4">
      <ClipboardCheck class="size-4 text-primary" />
      <h2 class="font-display text-sm font-semibold text-aruna-navy">Coverage of the bucket</h2>
    </header>

    <div class="space-y-4 px-5 py-4">
      <p class="text-xs text-muted-foreground">
        Counted once over the whole bucket and saved.
        Covered means a file carries the rules, not that every copy of it sits in an allowed place.
        <DocsLink icon topic="where-data-lives" section="Placement policies" class="ml-0.5" />
      </p>

      <RefusalNote v-if="refusal" :message="refusal" />
      <ErrorPanel v-else-if="loadError" :message="loadError" @retry="() => load()" />
      <div v-else-if="loading && !count" class="space-y-2">
        <Skeleton class="h-16" />
        <Skeleton class="h-32" />
      </div>

      <template v-else-if="count">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p v-if="count.status === 'finished'" class="text-xs text-muted-foreground">
            Counted {{ count.finished_at_ms ? formatDateTime(count.finished_at_ms) : '' }}
          </p>
          <p v-else class="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner label="Counting" /> Counting, numbers so far
          </p>
          <Button v-if="count.status === 'finished'" variant="outline" size="sm" :disabled="loading" @click="load(true)">
            Count again
          </Button>
        </div>
        <Notice v-if="count.rules_changed" tone="warning">The bucket rules changed after this count.</Notice>
        <Notice v-if="unreached.length" tone="warning">
          {{ unreached.length === 1 ? 'A node that writes' : `${unreached.length} nodes that write` }} part of this bucket did not
          answer, so its files are missing from these numbers.
        </Notice>

        <dl class="flex flex-wrap gap-x-10 gap-y-3 text-sm [&_dt]:text-xs [&_dt]:text-muted-foreground">
          <div><dt>Files carrying the rules</dt><dd class="tabular-nums">{{ formatNumber(covered ?? 0) }} of {{ formatNumber(count.observed) }}</dd></div>
          <div v-for="part in parts" :key="part.label"><dt>{{ part.label }}</dt><dd class="tabular-nums">{{ formatNumber(part.value) }}</dd></div>
        </dl>

        <div class="space-y-2 border-t border-border-subtle pt-4">
          <p class="text-xs text-muted-foreground">
            Applying attaches the bucket's rules to files written before; it copies nothing.
          </p>
          <div v-if="bulkProgress" class="space-y-2">
            <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Looked at" :value="formatNumber(bulkProgress.observed)" />
              <StatCard label="Already carried them" :value="formatNumber(bulkProgress.covered)" />
              <StatCard label="Newly carrying them" :value="formatNumber(bulkProgress.minted)" />
              <StatCard label="Refused" :value="formatNumber(bulkProgress.blocked.length)" />
            </div>
            <Notice v-if="bulkProgress.message" tone="warning">{{ bulkProgress.message }}</Notice>
            <div v-if="bulkProgress.blocked.length" class="overflow-x-auto rounded-md border border-border">
              <table class="data-table-stack w-full text-left text-xs sm:min-w-[480px]">
                <thead class="border-b border-border-subtle bg-muted/40 text-muted-foreground">
                  <tr>
                    <th class="px-3 py-2 font-medium">Refused file</th>
                    <th class="px-3 py-2 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-border-subtle">
                  <tr v-for="gap in bulkProgress.blocked" :key="`${gap.key}:${gap.reason}`">
                    <td class="px-3 py-2 font-mono">{{ gap.key }}</td>
                    <td data-label="Reason" class="px-3 py-2">{{ gap.reason }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          <RefusalNote v-if="bulkError" :message="bulkError" />
          <div class="flex flex-wrap items-center gap-2">
            <Button variant="outline" :disabled="bulkBusy || !props.canApply" @click="applyToExisting">
              <Activity class="size-3.5" />
              {{ bulkBusy ? 'Applying…' : bulkProgress ? 'Apply again' : 'Apply to existing files' }}
            </Button>
            <Badge v-if="!props.canApply && props.blockedReason" variant="outline">
              {{ props.blockedReason }}
            </Badge>
          </div>
        </div>
      </template>
    </div>
  </section>
</template>
