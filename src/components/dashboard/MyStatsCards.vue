<script setup lang="ts">
// The Storage and Files cards of the Overview over every group the caller belongs to. They show the
// group totals the Groups cards show; only an older node without distinct bucket or file counts
// makes them read the buckets themselves, where a part not read makes a figure a lower bound.
import { computed, watch } from 'vue'
import { Files, HardDrive } from '@lucide/vue'
import Notice from '@/components/ui/Notice.vue'
import OverviewCell from '@/components/dashboard/OverviewCell.vue'
import type { Share } from '@/components/ui/ShareBar.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { useAruna } from '@/composables/useAruna'
import { useDatabases } from '@/composables/useDatabases'
import { useMyGroupsUsage } from '@/composables/useMyGroupsUsage'
import { countText } from '@/composables/useBucketCount'
import { useReachableUsage } from '@/composables/useReachableUsage'
import { distinctCount } from '@/lib/distribution'
import { formatCount } from '@/lib/formatCount'
import { groupInitials } from '@/lib/groupInitials'
import { formatBinary } from '@/lib/utils'
import { steppedShares } from './shareSteps'

const props = withDefaults(defineProps<{ refreshRevision?: number }>(), { refreshRevision: 0 })

const { entries, aggregate, membershipKey, load } = useMyGroupsUsage()
const reach = useReachableUsage()
const { myGroups } = useAruna()
const databases = useDatabases()
databases.ensure()

// The group totals, once every group answered with its files and stored bytes.
const totals = computed(() => {
  const total = aggregate.value
  if (total.pending || total.objects == null || total.usedBytes == null) return null
  return {
    objects: total.objects,
    usedBytes: total.usedBytes,
    referencedBytes: total.referencedBytes ?? 0,
    referencedComplete: total.referencedComplete && total.referencedBytes != null,
  }
})
// Without the distinct buckets or the files of every group, the buckets are listed and read.
const needsBuckets = computed(() =>
  !aggregate.value.pending && aggregate.value.groups > 0 && (!totals.value || !aggregate.value.bucketsDistinct))

// A membership change reads what is new; a dashboard refresh reads the buckets again when needed.
watch(membershipKey, () => void load(), { immediate: true })
watch(needsBuckets, (needed) => {
  if (needed) void reach.load()
}, { immediate: true })
watch(() => props.refreshRevision, (next, previous) => {
  if (next > previous && needsBuckets.value) void reach.load(true)
})

const sum = computed(() => reach.total.value)
const loaded = computed(() => Boolean(totals.value) || reach.groups.value.length > 0)
const failed = computed(() => reach.groups.value.filter((group) => group.error).map((group) => group.name))
const missing = computed(() => reach.groups.value.filter((group) => group.missing && !group.error).map((group) => group.name))
const atLeast = computed(() => reach.groups.value.some((group) => group.error || group.missing) || sum.value.partial || sum.value.unread > 0)
const referencedLower = computed(() => atLeast.value || sum.value.referencedUnknown > 0)
const lowerBound = (lower: boolean, text: string) => `${lower ? 'at least ' : ''}${text}`

// The figures of both cards, from the group totals or else from the buckets read one by one.
const figures = computed(() => {
  const total = totals.value
  if (total) {
    const referencedLow = !total.referencedComplete
    return {
      total: lowerBound(referencedLow, formatBinary(total.usedBytes + total.referencedBytes)),
      stored: formatBinary(total.usedBytes),
      referenced: lowerBound(referencedLow, formatBinary(total.referencedBytes)),
      files: formatCount(total.objects),
    }
  }
  return {
    total: lowerBound(referencedLower.value, formatBinary(sum.value.stored + sum.value.referenced)),
    stored: lowerBound(atLeast.value, formatBinary(sum.value.stored)),
    referenced: lowerBound(referencedLower.value, formatBinary(sum.value.referenced)),
    files: lowerBound(atLeast.value, formatCount(sum.value.objects)),
  }
})

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)

// Why a figure is a lower bound or unknown, in short sentences under the cells.
const notes = computed(() => {
  if (totals.value) {
    return totals.value.referencedComplete ? [] : ['An older node counts only its own referenced data.']
  }
  const total = sum.value
  return [
    total.unread ? `The usage of ${total.unread} ${plural(total.unread, 'bucket', 'buckets')} could not be read, so it is not counted.` : '',
    total.referencedUnknown
      ? `${total.referencedUnknown} ${plural(total.referencedUnknown, 'bucket does', 'buckets do')} not report referenced data, so the referenced size is unknown there.`
      : '',
    total.partial ? 'Some buckets are still being counted, so their numbers are lower bounds.' : '',
    total.fromCopy ? `${total.fromCopy} ${plural(total.fromCopy, 'bucket was', 'buckets were')} counted from a copy that may be behind.` : '',
    missing.value.length ? `Buckets of ${missing.value.join(', ')} may be missing: a node did not answer or the list was too long.` : '',
    failed.value.length ? `The buckets of ${failed.value.join(', ')} could not be listed.` : '',
  ].filter(Boolean)
})

// Group totals count a bucket stored on several nodes once per node; the listed buckets correct that.
const buckets = computed(() => {
  const total = aggregate.value.buckets
  if (total == null) return null
  const counted = aggregate.value.bucketsDistinct
    ? { count: total, exact: true }
    : distinctCount(total, reach.copies.value, reach.total.value.buckets, reach.listedAll.value)
  return { value: countText(counted, formatCount), word: plural(counted.exact ? counted.count : 2, 'bucket', 'buckets') }
})
// The groups by the bytes that the figure counts, stored and referenced, biggest first. A bar needs
// every group's figure, and groups of one name stay apart by their ID.
const parts = computed(() => (!totals.value ? [] : steppedShares(entries.value.map((entry) => {
  const bytes = (entry.usedBytes ?? 0) + (entry.referencedBytes ?? 0)
  return { id: entry.groupId, label: entry.name, value: bytes, text: formatBinary(bytes) }
}))))
const several = (list: Share[]) => (list.filter((share) => share.value).length < 2 ? [] : list.filter((share) => share.value))
const shares = computed(() => several(parts.value))
const fileShares = computed(() => several(parts.value.map((share) => {
  const objects = entries.value.find((entry) => entry.groupId === share.id)?.objects ?? 0
  return { ...share, value: objects, text: formatCount(objects) }
})))
// Three groups are named under a bar; of more, the first two and how many others there are.
const named = <T extends Share>(parts: T[]): T[] => parts.slice(0, parts.length > 3 ? 2 : 3)
const rest = (parts: Share[]) => parts.slice(named(parts).length)
const restNames = (parts: Share[]) => rest(parts).map((share) => `${share.label}: ${share.text}`).join(', ')
// The part of a group in percent, for a card too narrow for the sizes.
const percent = (parts: Share[], share: Share) => `${Math.round((100 * share.value) / parts.reduce((sum, part) => sum + part.value, 0))}%`
const onlyStored = computed(() => figures.value.referenced === formatBinary(0))
// The databases of my groups, once the realm's database list was read.
const databaseText = computed(() => {
  if (databases.state.value !== 'ready') return null
  const mine = new Set(myGroups.value.map((group) => group.id))
  const count = databases.rows.value.filter((row) => mine.has(row.ownerGroup)).length
  return { value: lowerBound(!databases.complete.value, formatCount(count)), word: plural(count, 'database', 'databases') }
})
</script>

<template>
  <!-- Cards of the Overview grid; the notes run below its row. -->
  <div class="contents">
    <template v-if="!loaded">
      <Skeleton class="h-[132px] rounded-xl" />
      <Skeleton class="h-[132px] rounded-xl" />
    </template>
    <template v-else>
      <OverviewCell class="@container" label="Storage" :icon="HardDrive" :parts="shares" :to="{ name: 'buckets' }" info="Stored data counts against quotas. Referenced data stays at its source.">
        <template #value>{{ figures.total }}</template>
        <!-- Without referenced data the total is the stored data, so one figure says it. -->
        <!-- On a phone every figure of the row keeps a line for its unit, so the bars stand level. -->
        <template #unit><span v-if="!onlyStored" class="max-sm:block max-sm:min-w-24">total</span><span v-else class="block min-w-24 sm:hidden">in {{ aggregate.groups }} {{ plural(aggregate.groups, 'group', 'groups') }}</span></template>
        <template v-if="!onlyStored">
          <span><b>{{ figures.stored }}</b> stored</span>
          <span><b>{{ figures.referenced }}</b> referenced</span>
        </template>
        <!-- The initials of the group cards below name the parts of the bar, in its order; a narrow
             card shows percent and leaves the sizes to the tooltip. -->
        <template v-else-if="shares.length">
          <span v-for="share in named(shares)" :key="share.id" class="max-sm:w-full" :title="`${share.label}: ${share.text}`"><span class="font-medium text-foreground" aria-hidden="true">{{ groupInitials(share.label) }}</span><span class="sr-only">{{ share.label }}</span><span class="@[19rem]:hidden" aria-hidden="true">{{ percent(shares, share) }}</span><span class="sr-only @[19rem]:not-sr-only">{{ share.text }}</span></span>
          <span v-if="rest(shares).length" :title="restNames(shares)">{{ rest(shares).length }} more</span>
        </template>
      </OverviewCell>
      <OverviewCell class="@container" label="Files" :icon="Files" :parts="fileShares" :to="{ name: 'buckets' }">
        <template #value>{{ figures.files }}</template>
        <!-- With several groups the buckets stand beside the number, so the line can name the parts of the bar. -->
        <template v-if="buckets && fileShares.length" #unit>in {{ buckets.value }} {{ buckets.word }}</template>
        <template v-if="fileShares.length">
          <span v-for="share in named(fileShares)" :key="share.id" class="max-sm:w-full" :title="`${share.label}: ${share.text}`"><span class="font-medium text-foreground" aria-hidden="true">{{ groupInitials(share.label) }}</span><span class="sr-only">{{ share.label }}</span><span>{{ share.text }}</span></span>
          <span v-if="rest(fileShares).length" :title="restNames(fileShares)">{{ rest(fileShares).length }} more</span>
        </template>
        <span v-else-if="buckets"><b>{{ buckets.value }}</b> {{ buckets.word }}</span>
        <span v-if="databaseText && databaseText.value !== '0'"><b>{{ databaseText.value }}</b> {{ databaseText.word }}</span>
      </OverviewCell>
    </template>

    <div v-if="loaded && (notes.length || aggregate.failed.length)" class="order-last col-span-full space-y-2">
      <ul v-if="notes.length" class="space-y-1 text-xs text-muted-foreground">
        <li v-for="note in notes" :key="note">{{ note }}</li>
      </ul>
      <Notice v-if="aggregate.failed.length" tone="warning">
        Totals stay unknown while the storage of {{ aggregate.failed.join(', ') }} cannot be read.
      </Notice>
    </div>
  </div>
</template>
