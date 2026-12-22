<script setup lang="ts">
// The datasets as table rows with the same columns for every type: name, type with the outcome of a
// run, group, license, makers, size when any row has one, and the last change. A value the summary
// lacks says that it is not given.
import { computed, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import CrateTypeBadge from '@/components/datasets/CrateTypeBadge.vue'
import DatasetTile from '@/components/datasets/DatasetTile.vue'
import FavouriteStar from '@/components/datasets/FavouriteStar.vue'
import { useAruna } from '@/composables/useAruna'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { crateTypeOf } from '@/lib/crateType'
import { datasetFacts, makersOf, missingFact } from '@/lib/datasetFacts'
import type { MetadataDoc } from '@/data/types'

const props = defineProps<{
  docs: MetadataDoc[]
  canFavourite: boolean
  isFavourite: (id: string) => boolean
  busy: ReadonlySet<string>
}>()
const emit = defineEmits<{ (e: 'toggle-favourite', id: string): void }>()

const router = useRouter()
const { myGroups } = useAruna()
// A group the caller cannot name, such as every group for a visitor, is no raw id under By.
const groupName = (id: string) => myGroups.value.find((group) => group.id === id)?.name ?? ''
const userDir = useUserDirectory()
watch(() => props.docs.flatMap((doc) => makersOf(doc).flatMap((person) => person.userId ?? [])), (ids) => {
  if (ids.length) void userDir.resolveUsers(ids)
}, { immediate: true })
const personName = (id: string) => userDir.cachedUser(id)?.name ?? ''
const rows = computed(() =>
  props.docs.map((doc) => {
    const type = crateTypeOf(doc)
    const facts = Object.fromEntries(datasetFacts(doc, { group: groupName, person: personName }).map((fact) => [fact.label, fact]))
    return { doc, type, facts }
  }),
)
const showSize = computed(() => rows.value.some((row) => row.facts.Size?.value))
</script>

<template>
  <div class="surface overflow-x-auto">
    <table class="data-table data-table-stack sm:[&_:is(th,td):first-child]:pl-5 sm:[&_:is(th,td):last-child]:pr-5">
      <thead>
        <tr>
          <th>Name</th>
          <th>Type</th>
          <th>Group</th>
          <th>License</th>
          <th>By</th>
          <th v-if="showSize" class="num">Size</th>
          <th>Updated</th>
          <th v-if="canFavourite" class="px-2 py-2"><span class="sr-only">Favorite</span></th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.doc.ulid"
          class="cursor-pointer"
          @click="router.push({ name: 'dataset', params: { id: row.doc.ulid } })"
        >
          <td class="py-2 max-sm:row-start-1! max-sm:pr-12!">
            <span class="flex items-center gap-4">
              <DatasetTile :doc="row.doc" />
              <RouterLink :to="{ name: 'dataset', params: { id: row.doc.ulid } }" class="font-medium hover:underline" @click.stop>{{ row.doc.title }}</RouterLink>
            </span>
          </td>
          <td data-label="Type" class="whitespace-nowrap py-2"><CrateTypeBadge table :type="row.type" :crate="row.doc.roCrate" class="align-middle" /></td>
          <td data-label="Group" class="max-w-[12rem] truncate whitespace-nowrap py-2 text-muted-foreground">{{ groupName(row.doc.realmId) || missingFact('Group') }}</td>
          <td data-label="License" class="max-w-[12rem] truncate whitespace-nowrap py-2 text-muted-foreground" :title="row.doc.license">{{ row.facts.License?.value || missingFact('License') }}</td>
          <td data-label="By" class="max-w-[12rem] truncate whitespace-nowrap py-2 text-muted-foreground" :title="row.facts.By?.value">{{ row.facts.By?.value || missingFact('By') }}</td>
          <td data-label="Size" v-if="showSize" class="whitespace-nowrap py-2 text-right tabular-nums text-muted-foreground">{{ row.facts.Size?.value || missingFact('Size') }}</td>
          <td data-label="Updated" class="whitespace-nowrap py-2 tabular-nums text-muted-foreground" :title="row.doc.updatedAt">{{ row.facts.Updated?.value || missingFact('Updated') }}</td>
          <td v-if="canFavourite" class="px-2 py-2 max-sm:row-start-1! max-sm:self-start! max-sm:text-right" @click.stop>
            <FavouriteStar :favourite="isFavourite(row.doc.ulid)" :busy="busy.has(row.doc.ulid)" @toggle="emit('toggle-favourite', row.doc.ulid)" />
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
