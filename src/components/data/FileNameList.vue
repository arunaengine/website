<script setup lang="ts">
// The names behind a card that stands for several files, ten at a time.
import { toRef } from 'vue'
import ListPager from '@/components/ui/ListPager.vue'
import { usePagedList } from '@/composables/usePagedList'

const props = defineProps<{ names: string[] }>()
const { page, pageSize, total, shown, paged } = usePagedList(toRef(props, 'names'))
</script>

<template>
  <ul class="grid gap-x-6 gap-y-1 text-muted-foreground sm:grid-cols-2">
    <li v-for="name in shown" :key="name" class="min-w-0 [overflow-wrap:anywhere]">{{ name }}</li>
  </ul>
  <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" class="-mx-5" :total="total" />
</template>
