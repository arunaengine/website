<script setup lang="ts">
// Every group of the realm with counts and sizes only, for realm administrators.
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import GroupMark from '@/components/groups/GroupMark.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import QuotaBar from '@/components/ui/QuotaBar.vue'
import DeleteGroupDialog from '@/components/groups/DeleteGroupDialog.vue'
import GroupStatsGrid from '@/components/groups/GroupStatsGrid.vue'
import { computed, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, ChevronRight, Trash2, Users } from '@lucide/vue'
import { refreshContext, sessionEpoch } from '@/composables/aruna/state'
import { getGroupStatistics, listGroupStatistics, type GroupStatistics } from '@/lib/api'
import { quotaCountedBytes } from '@/lib/quota'
import { errorMessage, formatBinary, formatBytes, formatNumber } from '@/lib/utils'

type SortKey = 'display_name' | 'members' | 'admins' | 'buckets' | 'logical_bytes' | 'referenced_bytes' | 'objects' | 'quota' | 'jobs'

const COLUMNS: { key: SortKey; label: string; numeric: boolean }[] = [
  { key: 'display_name', label: 'Group', numeric: false },
  { key: 'members', label: 'Members', numeric: true },
  { key: 'admins', label: 'Admins', numeric: true },
  { key: 'buckets', label: 'Buckets', numeric: true },
  { key: 'logical_bytes', label: 'Stored', numeric: true },
  { key: 'referenced_bytes', label: 'Referenced', numeric: true },
  { key: 'objects', label: 'Files', numeric: true },
  { key: 'quota', label: 'Quota use', numeric: true },
  { key: 'jobs', label: 'Jobs', numeric: true },
]

/** `revision`: the refresh in the page header reads the list again. */
const props = defineProps<{ revision?: number }>()

const groups = ref<GroupStatistics[] | null>(null)
const loadError = ref<string | null>(null)
const sortKey = ref<SortKey>('display_name')
const ascending = ref(true)
// Referenced data is rare, so its column waits until a group has some.
const referenced = computed(() => (groups.value ?? []).some((group) => group.referenced_bytes > 0))
const columns = computed(() => COLUMNS.filter((column) => column.key !== 'referenced_bytes' || referenced.value))
const selected = ref<GroupStatistics | null>(null)
const details = ref<GroupStatistics | null>(null)
const deleteOpen = ref(false)
let generation = 0

async function load() {
  const current = ++generation
  const { epoch, client } = refreshContext()
  loadError.value = null
  try {
    const response = await listGroupStatistics(client)
    if (current === generation && epoch === sessionEpoch.value) groups.value = response.groups
  } catch (err) {
    if (current === generation && epoch === sessionEpoch.value) loadError.value = errorMessage(err)
  }
}

watch(sessionEpoch, () => {
  groups.value = null
  void load()
}, { immediate: true })
watch(() => props.revision, () => void load())

// An unknown quota sorts first, then groups without a limit; a 0 B limit has no room at all.
function quotaUse(group: GroupStatistics): number {
  if (!group.quota) return -2
  const limit = group.quota.quota_bytes
  if (limit === null) return -1
  return limit === 0 ? Infinity : quotaCountedBytes(group) / limit
}

function quotaLabel(group: GroupStatistics): string {
  if (!group.quota) return 'Quota unavailable'
  return group.quota.quota_bytes === null ? 'No limit' : `${formatBytes(0)} limit`
}

/** The quota where no column names it. */
function quotaText(group: GroupStatistics): string {
  const bytes = group.quota?.quota_bytes
  return group.quota ? `Quota: ${bytes ? formatBytes(bytes) : bytes === null ? 'no limit' : formatBytes(0)}` : quotaLabel(group)
}

function sortValue(group: GroupStatistics, key: SortKey): number | string {
  if (key === 'display_name') return group.display_name.toLowerCase()
  if (key === 'buckets') return group.distinct_buckets ?? group.buckets
  if (key === 'quota') return quotaUse(group)
  if (key === 'jobs') return group.running_jobs + (group.recent_jobs ?? 0)
  return group[key]
}

const mostStored = computed(() => Math.max(1, ...(groups.value ?? []).map((group) => group.logical_bytes)))
const rows = computed(() => {
  const list = [...(groups.value ?? [])]
  const key = sortKey.value
  list.sort((a, b) => {
    const [left, right] = [sortValue(a, key), sortValue(b, key)]
    const order = left < right ? -1 : left > right ? 1 : 0
    return ascending.value ? order : -order
  })
  return list
})

function sortBy(key: SortKey) {
  if (sortKey.value === key) ascending.value = !ascending.value
  else {
    sortKey.value = key
    ascending.value = key === 'display_name'
  }
}

function ariaSort(key: SortKey): 'ascending' | 'descending' | 'none' {
  if (sortKey.value !== key) return 'none'
  return ascending.value ? 'ascending' : 'descending'
}

const counted = (count: number, one: string, many: string) => `${formatNumber(count)}\u00a0${count === 1 ? one : many}`

// The details dialog adds the token count, which only the single group route has.
async function open(group: GroupStatistics) {
  selected.value = group
  details.value = group
  const { epoch, client } = refreshContext()
  try {
    const full = await getGroupStatistics(group.group_id, client)
    if (epoch === sessionEpoch.value && selected.value?.group_id === group.group_id) details.value = full
  } catch {
    // The overview figures stay shown.
  }
}

function onDeleted() {
  selected.value = null
  void load()
}
</script>

<template>
  <section aria-label="Groups">
    <ErrorPanel v-if="loadError" :message="loadError" @retry="load" />
    <Skeleton v-else-if="groups === null" class="h-40" />
    <div v-else class="surface overflow-x-auto">
      <table class="data-table data-table-tall">
        <thead class="max-sm:hidden">
          <tr>
            <th
              v-for="column in columns"
              :key="column.key"
              scope="col"
              class="first:pl-5! last:pr-5!"
              :class="column.key === 'logical_bytes' ? 'text-right xl:text-left' : column.numeric ? 'text-right' : 'text-left'"
              :aria-sort="ariaSort(column.key)"
            >
              <button type="button" class="inline-flex items-center gap-1 hover:text-foreground" @click="sortBy(column.key)">
                {{ column.label }}
                <ArrowUp v-if="sortKey === column.key && ascending" class="h-3 w-3" aria-hidden="true" />
                <ArrowDown v-else-if="sortKey === column.key" class="h-3 w-3" aria-hidden="true" />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="group in rows" :key="group.group_id" class="relative">
            <td class="pl-5! font-medium text-foreground">
              <span class="flex items-center gap-3">
                <GroupMark :id="group.group_id" :name="group.display_name" size="sm" />
                <span class="min-w-0 flex-1">
                  <button type="button" class="text-left hover:underline sm:whitespace-nowrap max-sm:after:absolute max-sm:after:inset-0" @click="open(group)">{{ group.display_name }}</button>
                  <!-- A phone names the facts that matter; the dialog of the row holds the rest. -->
                  <span class="grid grid-cols-2 gap-x-3 font-normal type-secondary sm:hidden [&>span]:whitespace-nowrap"><span>{{ counted(group.members, 'member', 'members') }}</span><span>{{ counted(group.distinct_buckets ?? group.buckets, 'bucket', 'buckets') }}</span><span>{{ formatBinary(group.logical_bytes) }} stored</span><span>{{ quotaText(group) }}</span><span v-if="group.running_jobs">{{ counted(group.running_jobs, 'job', 'jobs') }} running</span></span>
                  <span v-if="group.logical_bytes" class="mt-1.5 block max-w-32 sm:hidden" aria-hidden="true"><span class="bar-cut block h-1.5 min-w-1.5 bg-mark-royal" :style="{ width: `${(100 * group.logical_bytes) / mostStored}%` }" /></span>
                </span>
                <ChevronRight class="size-4 shrink-0 text-muted-foreground sm:hidden" aria-hidden="true" />
              </span>
            </td>
            <td class="num last:pr-5! max-sm:hidden">{{ formatNumber(group.members) }}</td>
            <td class="num last:pr-5! max-sm:hidden">{{ formatNumber(group.admins) }}</td>
            <td class="num last:pr-5! max-sm:hidden">{{ formatNumber(group.distinct_buckets ?? group.buckets) }}</td>
            <td class="num last:pr-5! max-sm:hidden">
              <span class="flex items-center justify-end gap-3 xl:justify-between"><span class="w-20 max-xl:hidden" aria-hidden="true"><span v-if="group.logical_bytes" class="bar-cut block h-1.5 min-w-1.5 bg-mark-royal" :style="{ width: `${(100 * group.logical_bytes) / mostStored}%` }" /></span><span class="min-w-16">{{ formatBinary(group.logical_bytes) }}</span></span>
            </td>
            <td v-if="referenced" class="num last:pr-5! max-sm:hidden">{{ formatBinary(group.referenced_bytes) }}</td>
            <td class="num last:pr-5! max-sm:hidden">{{ formatNumber(group.objects) }}</td>
            <td class="text-[13px] max-sm:hidden sm:min-w-32">
              <QuotaBar v-if="group.quota?.quota_bytes" compact :show-labels="false" :used="quotaCountedBytes(group)" :quota="group.quota.quota_bytes" :warn="group.quota.warning" />
              <span v-else class="block text-muted-foreground sm:text-right">{{ quotaLabel(group) }}</span>
            </td>
            <td class="num last:pr-5! max-sm:hidden">{{ formatNumber(group.running_jobs) }}</td>
          </tr>
          <tr v-if="!rows.length">
            <td :colspan="columns.length" class="p-0!"><EmptyState compact bare :icon="Users" title="No groups" /></td>
          </tr>
        </tbody>
      </table>
    </div>

    <DetailDialog :open="selected !== null" fit @update:open="(open) => { if (!open) selected = null }">
      <template #header>
        <DialogTitle class="flex items-center gap-3"><GroupMark v-if="details" :id="details.group_id" :name="details.display_name" /> {{ details?.display_name }}</DialogTitle>
        <DialogDescription class="mt-1 font-mono text-xs text-muted-foreground">{{ details?.group_id }}</DialogDescription>
      </template>
      <template #actions>
        <Button variant="outline" size="sm" class="text-destructive hover:text-destructive" @click="deleteOpen = true"><Trash2 class="h-3.5 w-3.5" /> Delete group</Button>
      </template>
      <GroupStatsGrid v-if="details" :stats="details" />
    </DetailDialog>

    <DeleteGroupDialog
      v-if="selected"
      v-model:open="deleteOpen"
      :group-id="selected.group_id"
      :confirm-name="selected.display_name"
      @deleted="onDeleted"
    />
  </section>
</template>
