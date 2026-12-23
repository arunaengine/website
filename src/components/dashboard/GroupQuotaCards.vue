<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useMediaQuery } from '@vueuse/core'
import { ArrowRight, ChevronRight } from '@lucide/vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import ListPager from '@/components/ui/ListPager.vue'
import GroupStorage from '@/components/dashboard/GroupStorage.vue'
import GroupMark from '@/components/groups/GroupMark.vue'
import { useMyGroupsUsage, entryState, QUOTA_SEVERITY, type GroupUsageEntry } from '@/composables/useMyGroupsUsage'
import { countText } from '@/composables/useBucketCount'
import { useAruna } from '@/composables/useAruna'
import { useReachableUsage } from '@/composables/useReachableUsage'
import type { ViewMode } from '@/composables/useViewMode'
import { distinctCount } from '@/lib/distribution'
import { formatCount } from '@/lib/formatCount'
import { QUOTA_STATE_BADGES } from '@/lib/quota'
import { formatBinary } from '@/lib/utils'

const { entries, membershipKey, refresh, retry } = useMyGroupsUsage()
const reach = useReachableUsage()
// Members and your roles, as the group list reports them.
const { myGroups } = useAruna()
const memberships = computed(() => new Map(myGroups.value.map((group) => [group.id, group])))
/** `view`: cards or table, as the heading's toggle holds it; `members` adds members and your roles. */
const props = withDefaults(defineProps<{ refreshRevision: number; view?: ViewMode; members?: boolean }>(), { view: 'cards', members: false })
const router = useRouter()
const phone = useMediaQuery('(max-width: 639.98px)')
const groupPage = (entry: GroupUsageEntry) => ({ name: 'group', params: { id: entry.groupId } })
const createGroup = { name: 'groups', query: { create: 'group' } }

// Only states that need attention get a badge; an unlimited group shows only what it stores.
function badgeFor(entry: GroupUsageEntry) {
  const state = entryState(entry)
  return state === 'unlimited' ? null : QUOTA_STATE_BADGES[state]
}

// A group's total counts a distributed bucket once per node unless the node says otherwise.
function bucketCount(entry: GroupUsageEntry): { text: string; count: number } {
  if (entry.buckets == null) return { text: 'Unknown', count: 2 }
  if (entry.bucketsDistinct || entry.buckets <= 1) return { text: formatCount(entry.buckets), count: entry.buckets }
  const listed = reach.groups.value.find((group) => group.groupId === entry.groupId)
  const whole = Boolean(listed && !listed.error && !listed.missing)
  const counted = distinctCount(entry.buckets, listed?.copies ?? 0, listed?.buckets ?? 0, whole)
  return { text: countText(counted, formatCount), count: counted.exact ? counted.count : 2 }
}

function counts(entry: GroupUsageEntry) {
  const known = (value: number | null | undefined) => (value == null ? 'Unknown' : formatCount(value))
  const word = (value: number | null | undefined, one: string, many: string) => (value === 1 ? one : many)
  const buckets = bucketCount(entry)
  // `short` stands under the number on a card, `label` follows it in a sentence.
  return [
    { key: 'objects', value: known(entry.objects), label: word(entry.objects, 'file', 'files'), short: word(entry.objects, 'File', 'Files') },
    { key: 'buckets', value: buckets.text, label: word(buckets.count, 'bucket', 'buckets'), short: word(buckets.count, 'Bucket', 'Buckets') },
    { key: 'datasets', value: known(entry.datasetCount), label: word(entry.datasetCount, 'dataset', 'datasets'), short: word(entry.datasetCount, 'Dataset', 'Datasets') },
    { key: 'runs', value: known(entry.processRunCount), label: word(entry.processRunCount, 'run record', 'run records'), short: word(entry.processRunCount, 'Run record', 'Run records') },
  ]
}

/** Only stored data and no quota: one figure in the corner of the card says it all. */
const plain = (entry: GroupUsageEntry) => entry.quota?.quota_bytes == null && !entry.referencedBytes
// The role is worth a word only when it is not the same in every group.
const rolesDiffer = computed(() => new Set(myGroups.value.map((group) => [...(group.tags ?? [])].sort().join())).size > 1)

// Ready entries first: what needs attention, then the largest, as the bars above count them; then loading; then errors.
const RANK: Record<GroupUsageEntry['status'], number> = { ready: 0, loading: 1, error: 2 }
function sortedEntries() {
  return [...entries.value].sort((a, b) => {
    if (a.status !== b.status) return RANK[a.status] - RANK[b.status]
    if (a.status === 'ready') {
      const severity = QUOTA_SEVERITY[entryState(a)] - QUOTA_SEVERITY[entryState(b)]
      const size = (b.usedBytes ?? 0) - (a.usedBytes ?? 0)
      if (severity || size) return severity || size
    }
    return a.name.localeCompare(b.name)
  })
}

// A long membership list shows one page of groups at a time.
const page = ref(1)
const pageSize = ref(10)
const shownEntries = computed(() => sortedEntries().slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
watch(() => entries.value.length, () => (page.value = Math.min(page.value, Math.max(1, Math.ceil(entries.value.length / pageSize.value)))))

// This section owns the freshness of the shared usage: mounting the dashboard
// reloads it, and the personal tiles join the same round.
watch(membershipKey, () => void refresh(), { immediate: true })

watch(() => props.refreshRevision, (revision, previousRevision) => {
  if (revision > previousRevision) void refresh()
})
</script>

<template>
  <div class="@container space-y-3.5">
    <ErrorPanel
      v-if="entries.length && entries.filter((e) => e.status === 'error').length * 2 > entries.length"
      message="Could not load storage for most of your groups."
      @retry="refresh"
    />

    <!-- Cards of equal height; the dashboard of a phone keeps the short rows, so recent work comes sooner. -->
    <div v-if="view === 'cards' && !(phone && !members)" class="grid gap-4 @xl:grid-cols-2 @5xl:grid-cols-3">
      <!-- The name's link covers the card, so the whole card opens the group. -->
      <div v-for="entry in shownEntries" :key="entry.groupId" class="surface surface-link group/card relative flex h-full flex-col p-4 sm:p-5">
        <div class="flex items-center gap-3">
          <GroupMark :id="entry.groupId" :name="entry.name" />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2.5">
              <RouterLink :to="groupPage(entry)" class="block min-w-0 flex-1 truncate type-card-title after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none">
                {{ entry.name }}
              </RouterLink>
              <Badge v-if="entry.status === 'ready' && badgeFor(entry)" :variant="badgeFor(entry)!.variant" class="shrink-0">
                {{ badgeFor(entry)!.label }}
              </Badge>
            </div>
            <p v-if="members && memberships.get(entry.groupId)" class="flex flex-wrap items-center gap-x-4 type-secondary">
              <span v-if="memberships.get(entry.groupId)!.memberCount !== undefined" class="tabular-nums">
                {{ memberships.get(entry.groupId)!.memberCount }} {{ memberships.get(entry.groupId)!.memberCount === 1 ? 'member' : 'members' }}
              </span>
              <span v-if="rolesDiffer && memberships.get(entry.groupId)!.tags?.length">Your role <span class="inline-block text-foreground first-letter:uppercase">{{ memberships.get(entry.groupId)!.tags!.join(', ') }}</span></span>
            </p>
          </div>
          <dl v-if="entry.status === 'ready' && plain(entry)" class="flex shrink-0 flex-col-reverse items-end">
            <dt class="type-secondary">Storage</dt>
            <dd class="font-display text-lg font-semibold leading-6 text-foreground">{{ formatBinary(entry.usedBytes ?? 0) }}</dd>
          </dl>
          <ArrowRight class="size-4 shrink-0 text-muted-foreground transition-transform group-hover/card:translate-x-0.5 group-hover/card:text-primary" aria-hidden="true" />
        </div>
        <Skeleton v-if="entry.status === 'loading'" class="mt-3 h-16" />
        <div v-else-if="entry.status === 'error'" class="mt-3">
          <p class="text-xs text-destructive">{{ entry.error }}</p>
          <Button variant="ghost" size="sm" class="relative z-10 mt-1 h-6 px-2 text-xs" @click="retry(entry)">Retry</Button>
        </div>
        <template v-else>
          <GroupStorage v-if="!plain(entry)" class="relative z-10 mt-4" :class="entry.quota?.quota_bytes == null ? 'pointer-events-none' : ''" :entry="entry" />
          <dl class="mt-4 grid grid-cols-4 gap-2 border-t border-border-subtle pt-3">
            <div v-for="count in counts(entry)" :key="count.key" class="flex min-w-0 flex-col-reverse">
              <dt class="truncate text-xs text-muted-foreground" :title="count.label">{{ count.short }}</dt>
              <dd class="font-display text-base font-semibold leading-6 tabular-nums" :class="count.value === '0' ? 'text-muted-foreground' : ''">{{ count.value }}</dd>
            </div>
          </dl>
        </template>
      </div>
    </div>

    <template v-else>
      <!-- Phones: one row per group, its counts below its name in columns that line up from group to group. -->
      <div class="surface overflow-hidden sm:hidden">
        <RouterLink
          v-for="entry in shownEntries"
          :key="entry.groupId"
          :to="groupPage(entry)"
          class="flex items-center gap-3 border-b border-border-subtle px-5 py-3 hover:bg-muted/40"
        >
          <GroupMark :id="entry.groupId" :name="entry.name" size="sm" class="self-start" />
          <span class="min-w-0 flex-1">
            <span class="flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-medium text-foreground">{{ entry.name }}<span v-if="entry.status === 'ready' && plain(entry)" class="font-normal"><span class="mr-1.5 text-xs text-muted-foreground">Storage</span>{{ formatBinary(entry.usedBytes ?? 0) }}</span></span>
            <Skeleton v-if="entry.status === 'loading'" class="mt-1 h-4 w-40" />
            <span v-else-if="entry.status === 'error'" class="block text-xs text-destructive">{{ entry.error }}</span>
            <template v-else>
              <GroupStorage v-if="!plain(entry)" compact class="mt-0.5" :entry="entry" />
              <span class="mt-1.5 grid grid-cols-[1fr_1fr_1fr_4.25rem] gap-x-2 tabular-nums"><span v-for="count in counts(entry)" :key="count.key" class="whitespace-nowrap"><span class="block text-sm leading-5" :class="count.value === '0' ? 'text-muted-foreground' : 'text-foreground'">{{ count.value }}</span> <span class="block text-xs text-muted-foreground">{{ count.short }}</span></span></span>
            </template>
          </span>
          <ChevronRight class="h-4 w-4 shrink-0 text-muted-foreground" />
        </RouterLink>
      </div>

      <div class="surface hidden overflow-x-auto sm:block">
        <table class="data-table data-table-tall">
          <thead>
            <tr>
              <th class="px-5">Group</th>
              <th v-if="members" class="px-4">Role</th>
              <th v-if="members" class="num px-4">Members</th>
              <th class="px-4">Storage</th>
              <th class="num px-4">Files</th>
              <th class="num px-4">Buckets</th>
              <th class="num px-4">Datasets</th>
              <th class="num px-4">Run records</th>
              <th class="w-10"><span class="sr-only">Open</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in shownEntries" :key="entry.groupId" class="cursor-pointer" @click="router.push(groupPage(entry))">
              <td class="px-5">
                <span class="flex items-center gap-3">
                  <GroupMark :id="entry.groupId" :name="entry.name" size="sm" />
                  <RouterLink :to="groupPage(entry)" class="font-medium text-foreground hover:text-primary hover:underline" @click.stop>
                    {{ entry.name }}
                  </RouterLink>
                  <Badge v-if="entry.status === 'ready' && badgeFor(entry)" :variant="badgeFor(entry)!.variant" class="shrink-0">
                    {{ badgeFor(entry)!.label }}
                  </Badge>
                </span>
              </td>
              <td v-if="members" class="px-4 text-[13px]">{{ (memberships.get(entry.groupId)?.tags ?? []).join(', ') }}</td>
              <td v-if="members" class="num px-4">{{ memberships.get(entry.groupId)?.memberCount ?? 'Unknown' }}</td>
              <td v-if="entry.status === 'loading'" colspan="5" class="px-4"><Skeleton class="h-6" /></td>
              <td v-else-if="entry.status === 'error'" colspan="5" class="px-4">
                <span class="text-destructive">{{ entry.error }}</span>
                <Button variant="ghost" size="sm" class="ml-2 h-6 px-2 text-xs" @click.stop="retry(entry)">Retry</Button>
              </td>
              <template v-else>
                <td class="px-4"><GroupStorage compact :entry="entry" /></td>
                <td v-for="count in counts(entry)" :key="count.key" class="num px-4">{{ count.value }}</td>
              </template>
              <td class="pr-4 text-right text-muted-foreground"><ChevronRight class="ml-auto h-4 w-4" /></td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
    <ListPager v-if="entries.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="entries.length" />
  </div>
</template>
