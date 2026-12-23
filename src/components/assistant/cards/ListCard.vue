<script setup lang="ts">
// Things of the portal as rows, each a link to its page. The model names only the kind, the id and the
// facts; the link, the icon and the words of times, states and figures are the portal's own.
import { computed, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import ThingRow from '@/components/assistant/cards/ThingRow.vue'
import ObjectLink from '@/components/assistant/ObjectLink.vue'
import ThingLink from '@/components/assistant/ThingLink.vue'
import ListPager from '@/components/ui/ListPager.vue'
import { factText } from '@/lib/assistant/listFacts'
import { isState } from '@/lib/assistant/tableView'
import { placeOf, thingRoute } from '@/lib/assistant/thingLinks'
import { countOf, sharedKind, THING_ICONS } from '@/lib/assistant/thingLooks'
import type { ListItem, ListView } from '@/lib/assistant/types'
import { unitOf, valueText } from '@/lib/charts/units'
import { List } from '@lucide/vue'

const props = defineProps<{ view: ListView }>()

const PAGE = 10

const box = ref<HTMLElement | null>(null)
const { width } = useElementSize(box)
const page = ref(1)
const pageSize = ref(PAGE)
watch(() => props.view.items, () => (page.value = 1))

const kinds = computed(() => props.view.items.map((item) => item.kind))
const shared = computed(() => sharedKind(kinds.value))
const unit = computed(() => unitOf(props.view.unit))
/** What a list counts mostly, for a single one: "1 file". */
const SINGLE = /^(file|folder|dataset|bucket|run|job|member|sample|read|row)s$/
const figureOf = (value: ListItem['value']) => (typeof value === 'number' ? valueText(value, value === 1 ? unit.value.replace(SINGLE, '$1') : unit.value) : value)
const rows = computed(() => props.view.items.map((item) => {
  // Only a word the portal knows as a state wears a pill; any other one is a fact like the rest.
  const state = item.state && isState(item.state) ? item.state : undefined
  const facts = [item.state && !state ? item.state : '', ...item.facts].filter(Boolean).map(factText)
  return { ...item, state, facts, figure: figureOf(item.value), to: thingRoute(item.kind, item.id), file: item.kind === 'file' ? placeOf(item.id ?? '') : null }
}))
const shown = computed(() => rows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
</script>

<template>
  <CardFrame :icon="shared ? THING_ICONS[shared] : List" :title="view.title" :meta="countOf(kinds)" data-list-card>
    <ul ref="box" class="divide-y divide-border-subtle">
      <template v-for="(row, index) in shown" :key="`${page}-${index}`">
        <li v-if="row.section && row.section !== shown[index - 1]?.section" class="bg-muted/50 px-3 py-1.5 type-label" data-section>{{ row.section }}</li>
        <ThingRow :kind="row.kind" :name="row.name" :state="row.state" :figure="row.figure" class="px-3" :class="row.to ? 'hover:bg-muted/40' : ''">
          <!-- The whole row opens the page, as in the lists of the portal. -->
          <ObjectLink v-if="row.file" :bucket="row.file.bucket" :object-key="row.file.path" class="after:absolute after:inset-0 after:content-[''] hover:underline">{{ row.name }}</ObjectLink>
          <ThingLink v-else-if="row.to" :to="row.to" class="after:absolute after:inset-0 after:content-[''] hover:underline">{{ row.name }}</ThingLink>
          <template v-else>{{ row.name }}</template>
          <template v-if="row.facts.length" #facts><span class="flex flex-wrap gap-x-4"><span v-for="(fact, at) in row.facts" :key="at" class="tabular-nums" :title="fact.exact">{{ fact.text }}</span></span></template>
        </ThingRow>
      </template>
    </ul>
    <ListPager v-if="rows.length > PAGE" v-model:page="page" v-model:page-size="pageSize" :total="rows.length" :compact="width < 560" raised class="border-t border-border-subtle px-3!" />
  </CardFrame>
</template>
