<script setup lang="ts">
// One dataset as a list row: its title with a type other than a plain dataset and the outcome of a
// run, the first sentence of its description, and its facts in the columns of the list, or as a
// gray line below.
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import CrateTypeBadge from '@/components/datasets/CrateTypeBadge.vue'
import DatasetFactGrid from '@/components/datasets/DatasetFactGrid.vue'
import DatasetTile from '@/components/datasets/DatasetTile.vue'
import FavouriteStar from '@/components/datasets/FavouriteStar.vue'
import { useAruna } from '@/composables/useAruna'
import { crateTypeOf } from '@/lib/crateType'
import { firstSentence } from '@/lib/datasetFacts'
import type { MetadataDoc } from '@/data/types'

const props = defineProps<{ doc: MetadataDoc; favourite?: boolean; busy?: boolean; /** The list has a column for sizes. */ size?: boolean }>()
const emit = defineEmits<{ (e: 'toggle-favourite', id: string): void }>()

const { currentUser, myGroups } = useAruna()
const groupName = computed(() => myGroups.value.find((group) => group.id === props.doc.realmId)?.name ?? '')
const type = computed(() => crateTypeOf(props.doc))
const summary = computed(() => firstSentence(props.doc.description))
</script>

<template>
  <li class="relative col-span-full grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-5 py-3 transition-colors hover:bg-muted/40 lg:grid-cols-subgrid lg:gap-x-4">
    <DatasetTile :doc="doc" class="max-lg:row-span-3 lg:self-center" />
    <div class="min-w-0 self-center">
      <!-- On a phone the mark of a run follows the last word of its title. -->
      <p class="flex flex-wrap items-center gap-x-3 gap-y-0.5 max-sm:block">
        <RouterLink
          :to="{ name: 'dataset', params: { id: doc.ulid } }"
          class="text-sm font-medium text-foreground after:absolute after:inset-0 after:content-[''] hover:underline"
        >{{ doc.title }}</RouterLink>
        <span v-if="type !== 'dataset'" class="relative z-10 inline-flex max-sm:ml-2 max-sm:align-[-0.2em]"><CrateTypeBadge list :type="type" :crate="doc.roCrate" /></span>
      </p>
      <p v-if="summary" class="mt-0.5 text-[13px] leading-[18px] text-muted-foreground max-sm:hidden">{{ summary }}</p>
    </div>
    <DatasetFactGrid :doc="doc" :group="groupName" columns :size="size" class="max-lg:col-start-2 max-lg:row-start-2" />
    <div class="relative z-10 -my-1.5 flex h-8 items-center max-lg:col-start-3 max-lg:row-start-1 lg:self-center">
      <FavouriteStar v-if="currentUser" :favourite="Boolean(favourite)" :busy="busy" @toggle="emit('toggle-favourite', doc.ulid)" />
    </div>
  </li>
</template>
