<script setup lang="ts">
// One dataset as a list row: its title, one line of description and its facts; a type other than
// a plain dataset is named on the right, with the outcome of a run.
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
  <li class="relative flex items-start gap-3 px-4 py-3 transition-colors hover:bg-muted/40">
    <DatasetTile :doc="doc" />
    <div class="min-w-0 flex-1 space-y-1">
      <RouterLink
        :to="{ name: 'dataset', params: { id: doc.ulid } }"
        class="block text-sm font-medium text-foreground after:absolute after:inset-0 after:content-[''] hover:underline"
      >{{ doc.title }}</RouterLink>
      <p v-if="doc.description" class="line-clamp-1 text-[13px] leading-[18px] text-muted-foreground max-sm:hidden">{{ doc.description }}</p>
      <DatasetFactGrid :doc="doc" />
    </div>
    <span v-if="groupName" class="hidden h-8 max-w-52 shrink-0 items-center truncate text-[13px] text-muted-foreground lg:flex" title="The group this dataset belongs to">{{ groupName }}</span>
    <div class="relative z-10 flex h-8 shrink-0 items-center gap-1.5">
      <!-- A phone keeps the outcome and leaves the type to the dataset's own page. -->
      <span v-if="type !== 'dataset'" class="max-sm:hidden"><CrateTypeBadge :type="type" part="type" /></span>
      <CrateTypeBadge v-if="type !== 'dataset'" :type="type" :crate="doc.roCrate" part="state" />
      <FavouriteStar v-if="currentUser" :favourite="Boolean(favourite)" :busy="busy" @toggle="emit('toggle-favourite', doc.ulid)" />
    </div>
  </li>
</template>
