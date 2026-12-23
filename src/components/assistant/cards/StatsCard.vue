<script setup lang="ts">
// Numbers the assistant asked to show: one large figure, or several beside each other, with the scope
// they were counted in.
import { computed } from 'vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import { Gauge } from '@lucide/vue'

const props = defineProps<{ title: string; scope?: string; items: Array<{ label: string; value: string; hint?: string }> }>()

const single = computed(() => (props.items.length === 1 ? props.items[0]! : null))
// A lone value whose label only repeats the title needs no label of its own.
const singleLabel = computed(() =>
  single.value && single.value.label.trim().toLowerCase() !== props.title.trim().toLowerCase() ? single.value.label : '')
// A name or a date is no figure and stands smaller, so a long one keeps to its place.
const FIGURE = /^[-+<>~]?\s*[\d.,]+[\s\u00a0]?[^\s\u00a0]{0,8}$/
const size = (value: string) => (value.length <= 16 && FIGURE.test(value.trim()) ? 'text-[22px] leading-7' : value.length <= 14 ? 'text-lg leading-7' : 'text-[15px] leading-6')
const columns = computed(() => (props.items.length === 3 && props.items.every((item) => item.value.length <= 10) ? 'grid-cols-3' : props.items.length > 3 ? 'grid-cols-2 @lg:grid-cols-4' : 'grid-cols-2'))
</script>

<template>
  <CardFrame :icon="Gauge" :title="title" :meta="scope">
    <div v-if="single" class="px-3 py-3">
      <p v-if="singleLabel" class="type-label mb-1">{{ singleLabel }}</p>
      <p class="font-display text-[28px] font-semibold leading-8 text-foreground [overflow-wrap:anywhere]" data-figure>{{ single.value }}</p>
      <p v-if="single.hint" class="mt-1 text-muted-foreground">{{ single.hint }}</p>
    </div>
    <dl v-else class="grid gap-x-4 gap-y-4 px-3 py-3" :class="columns">
      <div v-for="item in items" :key="item.label" class="min-w-0">
        <dt class="type-label">{{ item.label }}</dt>
        <dd class="mt-0.5 font-display font-semibold text-foreground [overflow-wrap:anywhere]" :class="size(item.value)" data-figure>{{ item.value }}</dd>
        <dd v-if="item.hint" class="text-xs text-muted-foreground">{{ item.hint }}</dd>
      </div>
    </dl>
  </CardFrame>
</template>
