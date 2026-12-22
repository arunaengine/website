<script setup lang="ts">
// Rows a query worker answered, one column per result column with its type; more than 10 rows
// page with the Data-style pager. Values show as the node sent them, nested ones as JSON.
import { computed, ref, watch } from 'vue'
import ListPager from '@/components/ui/ListPager.vue'
import type { QueryColumn, SqlRow } from '@/lib/api/tables'

const props = defineProps<{ columns: QueryColumn[]; rows: SqlRow[]; label: string }>()

const page = ref(1)
const pageSize = ref(10)
watch(() => props.rows, () => (page.value = 1))
const shown = computed(() => props.rows.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

function cell(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}
</script>

<template>
  <div class="min-w-0 rounded-md border border-border">
    <div class="overflow-x-auto">
      <table class="w-full text-left text-xs" :aria-label="label">
        <thead class="border-b border-border-subtle bg-muted/40 text-muted-foreground">
          <tr>
            <th v-for="column in columns" :key="column.name" scope="col" class="whitespace-nowrap px-3 py-2 font-medium">
              <span class="text-foreground">{{ column.name }}</span>
              <span class="ml-1.5 font-mono font-normal">{{ column.data_type }}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, index) in shown" :key="index" class="border-b border-border-subtle last:border-0">
            <td
              v-for="column in columns"
              :key="column.name"
              class="max-w-xs truncate whitespace-nowrap px-3 py-1.5 font-mono tabular-nums"
              :class="row[column.name] === null || row[column.name] === undefined ? 'text-muted-foreground' : 'text-foreground'"
              :title="cell(row[column.name])"
            >{{ cell(row[column.name]) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <ListPager v-if="rows.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="rows.length" class="border-t border-border-subtle" />
  </div>
</template>
