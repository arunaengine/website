<script setup lang="ts">
// The S3 buckets a bucket keeps its files in: when the next one opens, what each holds and which
// one takes new files. Shown for a bucket with S3 buckets of its own, to group admins.
import { computed, ref, watch } from 'vue'
import BucketLimitsDialog from '@/components/storage/BucketLimitsDialog.vue'
import SettingRow from '@/components/storage/SettingRow.vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import Progress from '@/components/ui/Progress.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import { useAruna } from '@/composables/useAruna'
import { ApiError, getBucketOverflow, type BucketOverflowResponse } from '@/lib/api'
import { filledShare, limitsText } from '@/lib/bucketLimits'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { errorMessage, formatBinary, formatNumber, relativeTime } from '@/lib/utils'
import { Gauge, Package } from '@lucide/vue'

const props = defineProps<{ bucket: string; groupId: string; nodeId: string | null }>()

const { nodeClientReady, sessionEpoch } = useAruna()
const { writesDisabled } = useConnectivity()
const info = ref<BucketOverflowResponse | null>(null)
const failed = ref<string | null>(null)
const editing = ref(false)
const page = ref(1)
const pageSize = ref(10)

// Only the answer for the bucket and node still shown is kept.
let runs = 0
async function load() {
  const run = ++runs
  failed.value = null
  try {
    const answer = await getBucketOverflow(props.bucket, await nodeClientReady(props.nodeId))
    if (run === runs) info.value = answer
  } catch (error) {
    if (run !== runs) return
    info.value = null
    // An older node, a table bucket and a person who may not read them have no such section.
    const none = error instanceof ApiError && [401, 403, 404, 405, 409, 501].includes(error.status)
    failed.value = none ? null : errorMessage(error)
  }
}
watch(
  () => [props.bucket, props.nodeId, sessionEpoch.value],
  () => {
    info.value = null
    editing.value = false
    page.value = 1
    void load()
  },
  { immediate: true },
)

const limits = computed(() => info.value?.limits ?? null)
// The one that takes new files first, then the newest; the node lists the oldest first.
const stores = computed(() => [...(info.value?.provider_buckets ?? [])].reverse().sort((left, right) => Number(right.open) - Number(left.open)))
const shown = computed(() => stores.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const open = computed(() => stores.value.find((entry) => entry.open) ?? null)
const counted = computed(() => stores.value.some((entry) => entry.objects != null || entry.bytes != null))
const visible = computed(() => stores.value.length > 1 || Boolean(limits.value) || (stores.value.length === 1 && !info.value?.blocked))
const percent = (share: number) => (share >= 1 ? 100 : Math.floor(share * 100))

function saved(answer: BucketOverflowResponse | null) {
  if (answer) {
    runs++
    info.value = answer
  } else void load()
}
</script>

<template>
  <section v-if="visible || failed" data-testid="bucket-stores">
    <SectionHeading title="S3 buckets" :icon="Package" :count="visible ? formatNumber(stores.length) : undefined" />
    <ErrorPanel v-if="failed" :message="failed" @retry="load" />
    <div v-else class="surface">
      <SettingRow label="Limit of each" :icon="Gauge" class="border-b border-border-subtle">
        <span :class="limits ? 'text-foreground' : ''">{{ limits ? `About ${limitsText(limits)}` : 'No limit' }}</span>
        <span class="basis-full text-xs leading-[18px]">{{ info?.blocked ?? (limits ? 'When one is full, Aruna opens another with the next number in its name, and new files go there. Stored files stay where they are.' : 'All new files go into one S3 bucket. With a limit, Aruna opens another one when it is full.') }}</span>
        <template v-if="!info?.blocked || limits" #action>
          <Button variant="outline" size="sm" :disabled="writesDisabled" :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined" @click="editing = true">{{ limits ? 'Change limit' : 'Set limit' }}</Button>
        </template>
      </SettingRow>
      <Notice v-if="info?.failure" tone="warning" title="The next S3 bucket could not be opened" class="mx-5 my-4">
        {{ info.failure.reason.replaceAll('`', '') }}
        <span class="block">Last try {{ relativeTime(new Date(info.failure.at_ms).toISOString()) }}. Aruna tries again<template v-if="open">; new files go to <span class="font-mono text-xs">{{ open.bucket }}</span> meanwhile</template>.</span>
      </Notice>
      <table class="data-table data-table-stack [&_:is(th,td):first-child]:pl-5 [&_:is(th,td):last-child]:pr-5 max-sm:[&_td]:px-5!">
        <thead>
          <tr>
            <th>S3 bucket</th>
            <template v-if="counted"><th class="num">Files</th><th class="num">Size</th></template>
            <th v-if="limits" class="w-44">Filled</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in shown" :key="entry.import_id" data-testid="store-row">
            <td>
              <span class="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span class="break-all font-mono text-xs">{{ entry.bucket }}</span>
                <Badge v-if="entry.open" size="sm">New files</Badge>
              </span>
            </td>
            <template v-if="counted">
              <td data-label="Files" class="num">{{ entry.objects == null ? 'Unknown' : formatNumber(entry.objects) }}</td>
              <td data-label="Size" class="num">{{ entry.bytes == null ? 'Unknown' : formatBinary(entry.bytes) }}</td>
            </template>
            <td v-if="limits" data-label="Filled">
              <span v-if="filledShare(limits, entry) !== null" class="flex items-center gap-2.5">
                <Progress class="min-w-0 flex-1" :value="percent(filledShare(limits, entry)!)" :label="`${entry.bucket} filled`" />
                <span class="w-10 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{{ percent(filledShare(limits, entry)!) }}%</span>
              </span>
              <template v-else>Unknown</template>
            </td>
          </tr>
        </tbody>
      </table>
      <ListPager v-if="stores.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="stores.length" class="border-t border-border-subtle" />
    </div>
    <BucketLimitsDialog v-if="info && editing" v-model:open="editing" :bucket="props.bucket" :group-id="props.groupId" :node-id="props.nodeId" :info="info" @saved="saved" />
  </section>
</template>
