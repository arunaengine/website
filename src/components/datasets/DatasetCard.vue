<script setup lang="ts">
// One dataset as a card: type tile, title, type pill and run outcome, star, description and facts.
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

const props = defineProps<{
  doc: MetadataDoc
  score?: number
  favourite?: boolean
  busy?: boolean
}>()
const emit = defineEmits<{ (e: 'toggle-favourite', id: string): void }>()

const { currentUser, myGroups } = useAruna()
const groupName = computed(() => myGroups.value.find((group) => group.id === props.doc.realmId)?.name ?? '')
const type = computed(() => crateTypeOf(props.doc))
const summary = computed(() => firstSentence(props.doc.description))
</script>

<template>
  <div class="surface surface-link relative flex h-full min-w-0 flex-col gap-3 p-4 sm:p-5">
    <div class="flex items-start gap-3">
      <DatasetTile :doc="doc" size="lg" />
      <RouterLink
        :to="{ name: 'dataset', params: { id: doc.ulid } }"
        class="line-clamp-3 min-w-0 flex-1 text-sm font-medium text-foreground after:absolute after:inset-0 after:content-[''] hover:underline"
      >{{ doc.title }}</RouterLink>
      <div class="relative z-10 flex shrink-0 items-start gap-2">
        <span v-if="type !== 'dataset'" class="pt-1.5"><CrateTypeBadge list :type="type" :crate="doc.roCrate" /></span>
        <FavouriteStar v-if="currentUser" :favourite="Boolean(favourite)" :busy="busy" @toggle="emit('toggle-favourite', doc.ulid)" />
      </div>
    </div>
    <p v-if="summary" class="text-[13px] leading-[18px] text-muted-foreground">{{ summary }}</p>
    <span v-if="score !== undefined" class="w-fit text-xs font-normal text-muted-foreground">Score {{ score.toFixed(2) }}</span>
    <div class="mt-auto"><DatasetFactGrid :doc="doc" :group="groupName" /></div>
  </div>
</template>
