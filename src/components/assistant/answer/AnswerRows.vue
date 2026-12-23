<script setup lang="ts">
// The items of a list that each start with a link to a thing or with a bold name, as quiet rows with
// lines between them. A list of bold names stands as two columns, name and text.
import { computed, ref } from 'vue'
import AnswerBlocks from '@/components/assistant/answer/AnswerBlocks.vue'
import AnswerLink from '@/components/assistant/answer/AnswerLink.vue'
import InlineText from '@/components/assistant/answer/InlineText'
import ThingRow from '@/components/assistant/cards/ThingRow.vue'
import ListPager from '@/components/ui/ListPager.vue'
import { wordsOf, type Row } from '@/lib/assistant/answer'

const props = defineProps<{ rows: Row[] }>()

const PAGE = 10

const page = ref(1)
const pageSize = ref(PAGE)
const shown = computed(() => props.rows.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const linked = computed(() => props.rows.some((row) => row.link))
/** The last part of a path tells what a file holds. */
const nameOf = (row: Row) => row.link?.key.split('/').pop() || wordsOf(row.name)
</script>

<template>
  <div class="@container">
    <ul v-if="linked" class="divide-y divide-border-subtle border-y border-border-subtle" data-answer-rows>
      <template v-for="(row, index) in shown" :key="index">
        <ThingRow v-if="row.link?.thing" :kind="row.link.thing.kind" :name="nameOf(row)" :state="row.state">
          <AnswerLink :link="row.link" bare><InlineText :tokens="row.name" /></AnswerLink>
          <template v-if="row.text.length || row.more.length" #facts><InlineText :tokens="row.text" /><AnswerBlocks v-if="row.more.length" :blocks="row.more" /></template>
        </ThingRow>
        <li v-else class="py-2"><p class="font-medium text-foreground"><InlineText :tokens="row.name" /></p><p class="text-muted-foreground"><InlineText :tokens="row.text" /></p><AnswerBlocks v-if="row.more.length" :blocks="row.more" /></li>
      </template>
    </ul>
    <ul v-else class="grid grid-cols-[fit-content(38%)_minmax(0,1fr)] gap-x-4 divide-y divide-border-subtle border-y border-border-subtle" data-answer-rows>
      <li v-for="(row, index) in shown" :key="index" class="col-span-2 grid grid-cols-subgrid py-2">
        <p class="font-medium text-foreground"><InlineText :tokens="row.name" /></p>
        <!-- A list that is all the row says needs no marks of its own beside the name. -->
        <div class="min-w-0 text-foreground/80" :class="row.text.length ? '' : '[&_.answer-list]:list-none [&_.answer-list]:pl-0 [&_.answer-list>li]:pl-0'"><p v-if="row.text.length"><InlineText :tokens="row.text" /></p><AnswerBlocks v-if="row.more.length" :blocks="row.more" /></div>
      </li>
    </ul>
    <ListPager v-if="rows.length > PAGE" v-model:page="page" v-model:page-size="pageSize" :total="rows.length" compact raised class="px-0!" />
  </div>
</template>
