<script setup lang="ts">
// The Create window of the Desk: the Catalog's Create entries as a window, for a person who wants
// them at hand. Each entry opens its builder as in the Catalog. Cards that do not fit are left out
// and counted, with the Catalog to see them.
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import CreateCards from '../CreateCards.vue'
import { cardsThatFit } from '../elements/fit'
import { useBoxSize } from '../measure'

const creates = ref<number | null>(null)
const area = ref<HTMLElement | null>(null)
const box = useBoxSize(area)
// The least width of a card (12rem) and its height, in px, as CreateCards draws them compact.
const CARD = { width: 192, height: 54 }
const limit = computed(() => (creates.value && box.height.value ? cardsThatFit(box.width.value, box.height.value, CARD, 8, 24, creates.value) : undefined))
const left = computed(() => (creates.value && limit.value !== undefined ? creates.value - limit.value : 0))
</script>

<template>
  <div ref="area" class="h-full min-h-0 p-3">
    <CreateCards compact :limit="limit" @count="(value: number) => (creates = value)" />
    <p v-if="left > 0" class="mt-2 text-xs text-muted-foreground" data-create-more>
      {{ left }} more in the <RouterLink :to="{ name: 'compute', query: { tab: 'catalog' } }" class="text-primary hover:underline">Catalog</RouterLink>.
    </p>
    <p v-if="creates === 0" class="text-sm text-muted-foreground">Nothing to create here. Your role in this group only reads, or its features are off.</p>
  </div>
</template>
