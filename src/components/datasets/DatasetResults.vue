<script setup lang="ts">
// Server-backed full-text search (aruna#258): active whenever q is non-empty.
// Datasets stay the primary result set; objects, groups, buckets and users
// render as extra sections like the top-bar quick search.
import { watch } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import GroupMark from '@/components/groups/GroupMark.vue'
import DatasetHits from '@/components/datasets/DatasetHits.vue'
import DatasetObjectResults from '@/components/datasets/DatasetObjectResults.vue'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useTableBuckets } from '@/composables/useTableBuckets'
import { KIND_OPTIONS, type DatasetSearchState } from '@/composables/useDatasetSearch'
import { shortUserId, truncateMiddle } from '@/lib/utils'
import type { BucketSearchHit } from '@/lib/api'
import { AlertTriangle, Table2, UserRound, Users, Package } from '@lucide/vue'

const props = defineProps<{ state: DatasetSearchState }>()
const {
  partial,
  nodesQueried,
  nodesFailed,
  textQuery,
  kindFilter,
  groupMatches,
  bucketResults,
  bucketNodesQueried,
  bucketNodesFailed,
  bucketsSearching,
  bucketsError,
  bucketsPartial,
  peopleResults,
  peopleSearching,
  peopleError,
} = props.state
const { retrySearch, retryPeople, showKind } = props.state

const { realm, currentUser } = useAruna()
const { displayName: nodeDisplayName, isLocalNode } = useRealmNodes()

// A table bucket wears the table icon once its node named it as one; a guest may not ask.
const tableBuckets = useTableBuckets()
watch(bucketResults, (hits) => {
  if (currentUser.value) for (const hit of hits) tableBuckets.ensure(hit.group_id, hit.node_id)
}, { immediate: true })
const bucketIcon = (hit: BucketSearchHit) => (tableBuckets.kindOf(hit.bucket, hit.group_id, hit.node_id) === 'table' ? Table2 : Package)

function bucketHitRoute(hit: BucketSearchHit): RouteLocationRaw {
  return {
    name: 'bucket',
    params: { bucketId: hit.bucket },
    query: isLocalNode(hit.node_id) ? {} : { node: hit.node_id },
  }
}
</script>

<template>
  <!-- Partial-result banner: served today via nodes_queried/nodes_failed, so it is
       NOT gated behind the cursor flag. Shows even when zero hits came back. -->
  <Notice v-if="partial" tone="warning" class="flex flex-wrap items-center gap-2 px-4 py-2.5" :icon="false">
    <AlertTriangle class="h-4 w-4" />
    <span>Partial results, {{ nodesQueried - nodesFailed }} of {{ nodesQueried }} nodes answered; matches on failed nodes are missing.</span>
    <Button variant="outline" size="sm" class="ml-auto" @click="retrySearch">Retry</Button>
  </Notice>

  <!-- Entity-kind chips: metadata stays the primary result set; groups and
       people render as extra sections like the top-bar quick search. -->
  <div v-if="textQuery && currentUser" class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Result types">
    <button
      v-for="kind in KIND_OPTIONS"
      :key="kind.id"
      type="button"
      :class="[
        'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
        kindFilter === kind.id
          ? 'border-chosen-edge bg-chosen text-foreground'
          : 'border-border text-muted-foreground hover:text-foreground',
      ]"
      @click="kindFilter = kind.id"
    >
      {{ kind.label }}
    </button>
  </div>

  <DatasetObjectResults v-if="showKind('objects')" :state="state" />

  <section v-if="showKind('groups') && groupMatches.length">
    <SectionHeading title="Groups" :icon="Users" :count="String(groupMatches.length)" />
    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <RouterLink
        v-for="group in groupMatches"
        :key="group.id"
        :to="{ name: 'group', params: { id: group.id } }"
        class="surface surface-link flex items-start gap-3 p-4"
      >
        <GroupMark :id="group.id" :name="group.name" size="sm" />
        <span class="min-w-0">
          <span class="block text-sm font-medium text-foreground">{{ group.name }}</span>
          <span v-if="group.description" class="line-clamp-2 text-[13px] leading-[18px] text-muted-foreground">{{ group.description }}</span>
        </span>
      </RouterLink>
    </div>
  </section>

  <section v-if="showKind('buckets') && (bucketResults.length || bucketsSearching || bucketsError || bucketsPartial)" :aria-busy="bucketsSearching">
    <SectionHeading title="Buckets" :icon="Package" :count="bucketsSearching ? undefined : String(bucketResults.length)">
      <template #actions>
        <Spinner v-if="bucketsSearching" show-label label="Searching…" />
        <span v-else-if="bucketsPartial" role="status" class="flex items-center gap-1 text-xs text-status-warn">
          <AlertTriangle class="h-3.5 w-3.5" />
          {{ bucketNodesQueried - bucketNodesFailed }} of {{ bucketNodesQueried }} nodes answered
        </span>
      </template>
    </SectionHeading>
    <p v-if="bucketsError" class="mb-3 text-xs text-destructive">{{ bucketsError }}</p>
    <p v-else-if="bucketsPartial && !bucketsSearching && !bucketResults.length" class="text-xs text-muted-foreground">No bucket matched on the nodes that answered.</p>
    <div class="flex flex-wrap gap-2 transition-opacity" :class="bucketsSearching && bucketResults.length ? 'opacity-40' : ''">
      <RouterLink
        v-for="hit in bucketResults"
        :key="hit.arn"
        :to="bucketHitRoute(hit)"
        class="surface surface-link inline-flex items-center gap-2 px-3 py-2 text-sm"
      >
        <component :is="bucketIcon(hit)" class="h-3.5 w-3.5 text-tone-neutral" aria-hidden="true" />
        <span class="font-mono text-xs font-medium text-foreground">{{ hit.bucket }}</span>
        <Badge :variant="isLocalNode(hit.node_id) ? 'accent' : 'outline'" size="sm" :title="hit.node_id">
          {{ isLocalNode(hit.node_id) ? 'this node' : nodeDisplayName(hit.node_id) }}
        </Badge>
        <span class="text-xs text-muted-foreground" :title="hit.group_id">
          Group: {{ hit.group_name || truncateMiddle(hit.group_id) }}
        </span>
      </RouterLink>
    </div>
  </section>

  <section v-if="showKind('people') && (peopleResults.length || peopleSearching || peopleError)" :aria-busy="peopleSearching">
    <SectionHeading title="Users" :icon="UserRound" :count="peopleSearching || peopleError ? undefined : String(peopleResults.length)">
      <template #actions><Spinner v-if="peopleSearching" show-label label="Searching…" /></template>
    </SectionHeading>
    <Notice v-if="peopleError && !peopleSearching" tone="error" class="mb-3 flex flex-wrap items-center gap-2">
      <span>{{ peopleError }}</span>
      <Button variant="outline" size="sm" class="ml-auto" @click="retryPeople">Retry</Button>
    </Notice>
    <div class="flex flex-wrap gap-2 transition-opacity" :class="peopleSearching && peopleResults.length ? 'opacity-40' : ''">
      <RouterLink
        v-for="hit in peopleResults"
        :key="hit.user_id"
        :to="{ name: 'user', params: { id: hit.user_id } }"
        class="surface surface-link inline-flex items-center gap-2 px-3 py-2 text-sm"
      >
        <UserRound class="h-3.5 w-3.5 text-tone-neutral" />
        <span class="font-medium text-foreground">{{ hit.name }}</span>
        <span class="font-mono text-xs text-muted-foreground" :title="hit.user_id">{{ shortUserId(hit.user_id) }}</span>
      </RouterLink>
    </div>
  </section>

  <!-- A query shorter than two characters searches no bucket and no user, so it gets a hint instead of an answer. -->
  <EmptyState
    v-if="textQuery && kindFilter === 'buckets' && !bucketsSearching && !bucketResults.length && !bucketsError && !bucketsPartial && (textQuery.length > 1 || !currentUser)"
    title="No matching buckets"
    :description="currentUser ? undefined : 'Sign in to search for buckets.'"
  />
  <EmptyState
    v-else-if="textQuery && kindFilter === 'groups' && !groupMatches.length"
    title="No matching groups"
    :description="`No loaded group in ${realm.shortName} matched “${textQuery}”.`"
  />
  <EmptyState
    v-else-if="textQuery && kindFilter === 'people' && !peopleSearching && !peopleResults.length && !peopleError && (textQuery.length > 1 || !currentUser)"
    title="No matching users"
    :description="currentUser ? undefined : 'Sign in to search for users.'"
  />
  <p v-else-if="kindFilter === 'buckets' && currentUser && textQuery.length === 1" class="text-sm text-muted-foreground">Bucket search needs at least 2 characters</p>
  <p v-else-if="kindFilter === 'people' && currentUser && textQuery.length === 1" class="text-sm text-muted-foreground">User search needs at least 2 characters</p>

  <DatasetHits v-if="showKind('datasets')" :state="state" />
</template>
