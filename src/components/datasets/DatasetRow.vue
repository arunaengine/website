<script setup lang="ts">
// One dataset as a list row: its title, one line of description and its facts with its group; a type
// other than a plain dataset is named on the right, with the outcome of a run.
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import CrateTypeBadge from '@/components/datasets/CrateTypeBadge.vue'
import DatasetFactGrid from '@/components/datasets/DatasetFactGrid.vue'
import DatasetTile from '@/components/datasets/DatasetTile.vue'
import FavouriteStar from '@/components/datasets/FavouriteStar.vue'
import { useAruna } from '@/composables/useAruna'
import { crateTypeOf } from '@/lib/crateType'
import type { MetadataDoc } from '@/data/types'

const props = defineProps<{ doc: MetadataDoc; favourite?: boolean; busy?: boolean }>()
const emit = defineEmits<{ (e: 'toggle-favourite', id: string): void }>()

const { currentUser, myGroups } = useAruna()
const groupName = computed(() => myGroups.value.find((group) => group.id === props.doc.realmId)?.name ?? '')
const type = computed(() => crateTypeOf(props.doc))
</script>

<template>
  <!-- The facts take the whole width below the title, so they line up in every row. -->
  <li class="relative grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-3 transition-colors hover:bg-muted/40">
    <DatasetTile :doc="doc" class="row-span-3" />
    <RouterLink
      :to="{ name: 'dataset', params: { id: doc.ulid } }"
      class="block text-sm font-medium text-foreground after:absolute after:inset-0 after:content-[''] hover:underline"
    >{{ doc.title }}</RouterLink>
    <div class="relative z-10 -my-1.5 flex h-8 shrink-0 items-center gap-1.5">
      <!-- A phone keeps the outcome and leaves the type to the dataset's own page. -->
      <span v-if="type !== 'dataset'" class="max-sm:hidden"><CrateTypeBadge :type="type" part="type" /></span>
      <CrateTypeBadge v-if="type !== 'dataset'" :type="type" :crate="doc.roCrate" part="state" />
      <FavouriteStar v-if="currentUser" :favourite="Boolean(favourite)" :busy="busy" @toggle="emit('toggle-favourite', doc.ulid)" />
    </div>
    <p v-if="doc.description" class="col-span-2 col-start-2 line-clamp-1 text-[13px] leading-[18px] text-muted-foreground max-sm:hidden">{{ doc.description }}</p>
    <DatasetFactGrid :doc="doc" :group="groupName" class="col-span-2 col-start-2" />
  </li>
</template>
