<script setup lang="ts">
// The folders and files of a listing. A folder opens in place; a long listing turns page by page.
import { computed, ref, watch } from 'vue'
import ObjectLink from '@/components/assistant/ObjectLink.vue'
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import ListPager from '@/components/ui/ListPager.vue'
import { openAtFirst, treeRows } from '@/lib/assistant/treeRows'
import type { TreeEntry } from '@/lib/assistant/types'
import { formatCount } from '@/lib/formatCount'
import { formatBytes } from '@/lib/utils'
import { ChevronRight } from '@lucide/vue'

const props = defineProps<{ entries: TreeEntry[]; bucket?: string; large?: boolean }>()

/** The rows open at first, and the rows of one page. */
const FIRST = 14
const PAGE = 25

const open = ref<Set<string>>(new Set())
const page = ref(1)
const pageSize = ref(PAGE)
watch(() => props.entries, (entries) => {
  open.value = openAtFirst(entries, props.large ? PAGE : FIRST)
  page.value = 1
}, { immediate: true })
const rows = computed(() => treeRows(props.entries, open.value))
const shown = computed(() => rows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
watch(() => rows.value.length, (count) => { if ((page.value - 1) * pageSize.value >= count) page.value = 1 })

function toggle(path: string) {
  const next = new Set(open.value)
  if (!next.delete(path)) next.add(path)
  open.value = next
}
</script>

<template>
  <ul class="py-1" data-tree>
    <li v-for="row in shown" :key="row.path" class="flex min-h-8 items-center gap-2 pr-3 hover:bg-muted/40" :style="{ paddingLeft: `${0.5 + row.depth * 1.25}rem` }">
      <button v-if="row.folder" type="button" class="flex min-w-0 flex-1 items-center gap-1.5 self-stretch rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" :aria-expanded="open.has(row.path)" @click="toggle(row.path)">
        <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none" :class="open.has(row.path) ? 'rotate-90' : ''" aria-hidden="true" />
        <ObjectIcon :name="row.name" folder class="size-4" />
        <span class="min-w-0 truncate font-medium text-foreground" :title="row.path">{{ row.name }}</span>
        <span v-if="row.files" class="ml-auto shrink-0 pl-2 text-xs tabular-nums text-muted-foreground">{{ formatCount(row.files) }} {{ row.files === 1 ? 'file' : 'files' }}</span>
      </button>
      <template v-else>
        <ObjectIcon :name="row.name" class="ml-5 size-4" />
        <ObjectLink v-if="bucket" :bucket="bucket" :object-key="row.path" :name="row.name" :size="row.size" class="min-w-0 flex-1 truncate text-primary hover:underline" :title="`${bucket}/${row.path}`">{{ row.name }}</ObjectLink>
        <span v-else class="min-w-0 flex-1 truncate text-foreground" :title="row.path">{{ row.name }}</span>
      </template>
      <span v-if="row.size !== undefined" class="w-[4.5rem] shrink-0 whitespace-nowrap text-right tabular-nums text-muted-foreground">{{ formatBytes(row.size) }}</span>
    </li>
  </ul>
  <ListPager v-if="rows.length > PAGE" v-model:page="page" v-model:page-size="pageSize" :total="rows.length" :compact="!large" raised class="border-t border-border-subtle px-3!" />
</template>
