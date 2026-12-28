<script setup lang="ts">
import IconTile from '@/components/ui/IconTile.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import Badge from '@/components/ui/Badge.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Progress from '@/components/ui/Progress.vue'
import ListPager from '@/components/ui/ListPager.vue'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useBuilderBasket, type BuilderRow } from '@/composables/useBuilderBasket'
import { usePagedList } from '@/composables/usePagedList'
import { UPLOAD_FINISHING_MESSAGE } from '@/composables/useUploadQueue'
import { assessQuota, quotaCountedBytes, type QuotaAssessment } from '@/lib/quota'
import { formatBytes } from '@/lib/utils'
import { stateVariant, toneVariant } from '@/lib/stateBadge'
import type { UsageResponse } from '@/lib/api'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { ref, watch } from 'vue'
import { AlertTriangle, FolderInput, ShoppingBasket, Upload, X } from '@lucide/vue'
import { STRATEGY_OPTIONS } from './useConnectorSource'

// A tab that finishes on its own (list import, databases) hides the basket and its Add.
const props = withDefaults(defineProps<{
  open: boolean
  bucket: string
  /** The node holding the bucket; empty for this node. */
  nodeId?: string | null
  prefix: string
  groupId: string | null
  basket: ReturnType<typeof useBuilderBasket>
  existingKeys: ReadonlySet<string>
  basketShown?: boolean
}>(), { nodeId: null, basketShown: true })
const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'staged'): void
}>()

const { getGroupUsage } = useAruna()
const { writesDisabled } = useConnectivity()
const { displayName, localNodeId } = useRealmNodes()
const basket = props.basket
const basketPage = usePagedList(basket.rows)

// A ready/blocked row whose target key is already listed would overwrite it.
function rowOverwrites(row: BuilderRow): boolean {
  if (row.state !== 'ready' && row.state !== 'blocked') return false
  return props.existingKeys.has(row.targetKey.trim())
}

// ── Quota precheck (advisory, never blocks) ─────────────────────────────────
let cachedUsage: { groupId: string; at: number; usage: UsageResponse } | null = null
async function groupUsageFresh(groupId: string): Promise<UsageResponse | null> {
  if (cachedUsage && cachedUsage.groupId === groupId && Date.now() - cachedUsage.at < 30_000) {
    return cachedUsage.usage
  }
  try {
    const usage = await getGroupUsage(groupId)
    cachedUsage = { groupId, at: Date.now(), usage }
    return usage
  } catch {
    return null
  }
}

const precheck = ref<{ totalBytes: number; projected: QuotaAssessment; current: QuotaAssessment } | null>(null)

// Held from the click through the usage read and every batch, so a second click submits nothing.
const submitting = ref(false)
async function exclusive(work: () => Promise<void>) {
  if (submitting.value) return
  submitting.value = true
  try {
    await work()
  } finally {
    submitting.value = false
  }
}

// Counts each opening and closing, so an answer for a dialog closed since starts nothing.
let visit = 0
watch(() => props.open, () => visit++)

async function submitAll() {
  if (!basket.canSubmit.value) return
  const uploadBytes = basket.rows.value
    .filter((row) => row.state === 'ready' && row.sourceKind === 'upload')
    .reduce((sum, row) => sum + (row.size ?? 0), 0)
  if (uploadBytes > 0 && props.groupId) {
    const asked = visit
    const usage = await groupUsageFresh(props.groupId)
    if (asked !== visit) return
    const quota = usage?.quota
    if (usage && quota && quota.quota_bytes != null) {
      const used = quotaCountedBytes(usage)
      const projected = assessQuota(quota, used + uploadBytes)
      if (projected.state === 'over-quota' || projected.state === 'over-ceiling') {
        precheck.value = { totalBytes: uploadBytes, projected, current: assessQuota(quota, used) }
        return
      }
    }
  }
  await runSubmit()
}

async function confirmPrecheckSubmit() {
  precheck.value = null
  await runSubmit()
}

async function runSubmit() {
  await basket.submit()
  emit('staged')
}

// ── Basket table ────────────────────────────────────────────────────────────
const kindLabel: Record<BuilderRow['sourceKind'], string> = {
  internal: 'Internal',
  connector: 'Connector',
  upload: 'Upload',
}
function rowVariant(state: BuilderRow['state']) {
  if (state === 'blocked') return toneVariant('attention')
  if (state === 'submitting') return toneVariant('progress')
  return stateVariant(state)
}
function rowEditable(row: BuilderRow): boolean {
  return row.state === 'ready' || row.state === 'blocked'
}
</script>

<template>
  <DetailDialog :open="props.open" :fit="!basket.rows.value.length" @update:open="(v: boolean) => emit('update:open', v)">
    <template #header>
      <DialogTitle :icon="Upload">Add data</DialogTitle>
      <DialogDescription class="mt-0.5"><span class="flex flex-wrap items-baseline gap-x-3"><span class="break-all font-mono text-xs">{{ bucket }}/{{ prefix }}</span><span>Node: {{ displayName(nodeId || localNodeId) }}</span></span></DialogDescription>
    </template>

    <div class="flex min-h-full flex-col gap-5">
      <slot />

      <!-- The basket shows once it holds something. -->
      <section v-if="basketShown && basket.rows.value.length" class="surface flex flex-col overflow-hidden">
        <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-2.5">
          <div class="flex items-center gap-2">
            <IconTile :icon="ShoppingBasket" size="xs" />
            <h3 class="text-sm font-semibold text-foreground">Basket</h3>
            <Badge v-if="basket.summary.value.total" variant="outline" size="count">{{ basket.summary.value.total }}</Badge>
          </div>
          <div class="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span v-if="basket.summary.value.ready">{{ basket.summary.value.ready }} ready</span>
            <span v-if="basket.summary.value.blocked" class="text-status-warn">{{ basket.summary.value.blocked }} blocked</span>
            <span v-if="basket.summary.value.submitting" class="text-primary">{{ basket.summary.value.submitting }} running</span>
            <span v-if="basket.summary.value.done" class="text-status-ok">{{ basket.summary.value.done }} done</span>
            <span v-if="basket.summary.value.error" class="text-destructive">{{ basket.summary.value.error }} failed</span>
            <Button v-if="basket.summary.value.done" variant="ghost" size="sm" @click="basket.clearDone">Clear done</Button>
          </div>
        </header>
        <table class="w-full text-sm">
          <thead class="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th class="px-3 py-1.5 text-left font-semibold">Source</th>
              <th class="px-3 py-1.5 text-left font-semibold">Target key</th>
              <th class="px-3 py-1.5 text-left font-semibold">State</th>
              <th class="px-3 py-1.5"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in basketPage.shown.value" :key="row.id" class="border-t border-border-subtle align-top">
              <td class="px-3 py-2">
                <div class="flex items-center gap-2">
                  <span class="text-xs font-normal text-muted-foreground">{{ kindLabel[row.sourceKind] }}</span>
                  <span v-if="row.isPrefix" class="text-xs font-normal text-muted-foreground">folder</span>
                  <span class="min-w-0 truncate font-mono text-xs" :title="row.source">{{ row.source }}</span>
                </div>
                <Select
                  v-if="row.strategy && rowEditable(row)"
                  :model-value="row.strategy"
                  :options="STRATEGY_OPTIONS"
                  class="mt-1 h-7 w-56 text-xs"
                  :aria-label="`Staging strategy for ${row.source}`"
                  @update:model-value="(value: string) => (row.strategy = value as 'snapshot' | 'reference')"
                />
                <span v-else-if="row.strategy" class="text-xs text-muted-foreground">{{ row.strategy }}</span>
                <span v-else-if="row.size !== null" class="text-xs text-muted-foreground">{{ formatBytes(row.size) }}</span>
              </td>
              <td class="px-3 py-2">
                <Input
                  :model-value="row.targetKey"
                  :disabled="!rowEditable(row)"
                  class="h-8 font-mono text-xs"
                  @update:model-value="(v: string | number) => basket.editKey(row.id, String(v))"
                />
                <p v-if="rowOverwrites(row)" class="mt-1 flex items-center gap-1 text-xs text-status-warn">
                  <AlertTriangle class="h-3 w-3 shrink-0" /> Overwrites existing file
                </p>
              </td>
              <td class="px-3 py-2">
                <div class="flex items-center gap-2">
                  <Badge state :variant="rowVariant(row.state)" size="sm">{{ row.state === 'submitting' ? 'Adding' : row.state.charAt(0).toUpperCase() + row.state.slice(1) }}</Badge>
                  <Progress
                    v-if="row.state === 'submitting'"
                    :value="row.progress"
                    :indeterminate="row.sourceKind !== 'upload' && row.progressTotal == null"
                    :warn="101"
                    :critical="101"
                    class="h-1.5 w-16"
                  />
                </div>
                <Spinner
                  v-if="row.state === 'submitting' && row.finishing"
                  :label="UPLOAD_FINISHING_MESSAGE"
                  show-label
                  class="mt-1 text-xs"
                />
                <p v-if="row.state === 'submitting' && row.phase" class="mt-1 text-xs text-muted-foreground">
                  {{ row.phase }}<template v-if="row.progressTotal != null">,
                    {{ row.progressUnit === 'bytes' ? formatBytes(row.progressCurrent ?? 0) : row.progressCurrent }}
                    / {{ row.progressUnit === 'bytes' ? formatBytes(row.progressTotal) : row.progressTotal }}
                  </template>
                  <span v-if="row.currentPath" class="block truncate font-mono" :title="row.currentPath">{{ row.currentPath }}</span>
                </p>
                <p v-if="row.blockedReason && row.state === 'blocked'" class="mt-1 text-xs text-status-warn">{{ row.blockedReason }}</p>
                <p v-if="row.error" class="mt-1 text-xs text-destructive">{{ row.error }}</p>
              </td>
              <td class="px-3 py-2">
                <div class="flex items-center justify-end gap-1">
                  <Button
                    v-if="row.state === 'error'"
                    variant="ghost"
                    size="sm"
                    class="h-6 px-2"
                    @click="basket.retryRow(row.id)"
                  >Retry</Button>
                  <Button variant="ghost" size="icon-sm" aria-label="Remove" @click="basket.removeRow(row.id)"><X class="size-3.5" /></Button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <ListPager
          v-if="basketPage.paged.value"
          v-model:page="basketPage.page.value"
          v-model:page-size="basketPage.pageSize.value"
          :total="basketPage.total.value"
          class="border-t border-border-subtle"
        />
      </section>

      <!-- Advisory quota precheck (same rules as the old toolbar upload). -->
      <Notice v-if="precheck" tone="warning">
        <p
          v-if="precheck.projected.state === 'over-ceiling'"
          class="text-destructive"
        >
          These uploads add <strong>{{ formatBytes(precheck.totalBytes) }}</strong> to a group already using
          <strong>{{ formatBytes(precheck.current.usedBytes) }}</strong>, past the hard cap of
          <strong>{{ formatBytes(precheck.projected.ceilingBytes ?? 0) }}</strong>; the node rejects writes above it with <code>QuotaExceeded</code>.
        </p>
        <p v-else>
          These uploads add <strong>{{ formatBytes(precheck.totalBytes) }}</strong> to a group already using
          <strong>{{ formatBytes(precheck.current.usedBytes) }}</strong>, past the quota of
          <strong>{{ formatBytes(precheck.projected.quotaBytes ?? 0) }}</strong> into the grace headroom.
        </p>
        <p v-if="precheck.projected.state === 'over-ceiling'" class="mt-1 text-muted-foreground">Approximate usage. Node likely to reject uploads.</p>
        <p v-else class="mt-1 text-muted-foreground">Approximate usage. You can continue.</p>
        <div class="mt-2 flex items-center gap-2">
          <Button size="sm" @click="exclusive(confirmPrecheckSubmit)">Add anyway</Button>
          <Button variant="ghost" size="sm" @click="precheck = null">Cancel</Button>
        </div>
      </Notice>
    </div>

    <template #footer>
      <DialogFooter>
        <!-- Closing cancels only what has not started. -->
        <DialogClose as-child><Button variant="outline">{{ !basketShown || basket.busy.value || basket.summary.value.done ? 'Close' : 'Cancel' }}</Button></DialogClose>
        <Button
          v-if="basketShown"
          :disabled="submitting || !basket.canSubmit.value || writesDisabled"
          :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
          @click="exclusive(submitAll)"
        >
          <Spinner v-if="basket.busy.value" label="Adding" class="text-current" /><Upload v-else class="h-4 w-4" />
          Upload{{ basket.summary.value.ready ? ` (${basket.summary.value.ready})` : '' }}
        </Button>
      </DialogFooter>
    </template>

    <slot name="dialogs" />
  </DetailDialog>
</template>
