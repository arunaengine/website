<script setup lang="ts">
// A table the assistant asked to show. Its large view has every column, and the whole table is copied
// or saved as CSV.
import { computed, ref } from 'vue'
import Papa from 'papaparse'
import BucketLink from '@/components/assistant/BucketLink.vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import SaveMenu from '@/components/assistant/cards/SaveMenu.vue'
import TableRows from '@/components/assistant/cards/TableRows.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import { saveBlob } from '@/composables/useKeyedRead'
import { usePageContext } from '@/composables/usePageContext'
import { exactText } from '@/lib/assistant/tableView'
import type { ThingRef } from '@/lib/assistant/thingLinks'
import { fileStem } from '@/lib/charts/picture'
import { formatCount } from '@/lib/formatCount'
import { copyToClipboard } from '@/lib/utils'
import { Table2 } from '@lucide/vue'

const props = withDefaults(defineProps<{
  title: string
  columns: string[]
  rows: unknown[][]
  /** Set when the rows are about stored objects, so file names link. */
  bucket?: string
  /** What each row is about, so its first cell opens that page. */
  links?: Array<ThingRef | null>
}>(), { bucket: undefined, links: undefined })

const frame = ref<InstanceType<typeof CardFrame> | null>(null)

// The bucket the rows are about: the one the tool declared, else the one the
// reader has open. Without one no cell links, so a listing never links some
// of its files and leaves the rest as text.
const { currentPage } = usePageContext()
const bucket = computed(() => props.bucket || currentPage()?.details.bucket || '')
const meta = computed(() => `${formatCount(props.rows.length)} ${props.rows.length === 1 ? 'row' : 'rows'}`)
const csv = computed(() => Papa.unparse([props.columns, ...props.rows.map((row) => row.map(exactText))]))
const choices = [{ label: 'Save as CSV', run: () => saveBlob(new Blob([csv.value], { type: 'text/csv' }), `${fileStem(props.title)}.csv`) }]
</script>

<template>
  <CardFrame ref="frame" :icon="Table2" :title="title" :meta="meta">
    <template #actions><CopyButton :value="csv" label="Copy as CSV" class="size-7!" /></template>
    <p v-if="bucket" class="border-b border-border-subtle px-3 py-1.5 text-xs">
      <BucketLink :bucket="bucket" class="break-all text-primary hover:underline" :title="`Open the bucket ${bucket}`">{{ bucket }}</BucketLink>
    </p>
    <TableRows :columns="columns" :rows="rows" :bucket="bucket" :links="links" @enlarge="frame?.enlarge()" />
    <template #large-actions><SaveMenu :choices="choices" :copy="() => copyToClipboard(csv)" copy-label="Copy as CSV" /></template>
    <template #large><TableRows :columns="columns" :rows="rows" :bucket="bucket" :links="links" large /></template>
  </CardFrame>
</template>
