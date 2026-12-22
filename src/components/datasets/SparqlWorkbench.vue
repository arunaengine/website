<script setup lang="ts">
// SPARQL workbench: the realm graph, or one dataset's graph when the route
// fixes a scope. Distributed modes never merge graphs from other datasets.
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import { sparqlCoverageStatus, useAruna } from '@/composables/useAruna'
import { SPARQL_MODE_LABELS, type SparqlWorkbenchState } from '@/composables/useSparqlWorkbench'
import { usePagedList } from '@/composables/usePagedList'
import { spaced } from '@/lib/utils'
import { Download, Play } from '@lucide/vue'
import { computed } from 'vue'

const props = defineProps<{ state: SparqlWorkbenchState }>()
const {
  documentScope,
  sparql,
  sparqlMode,
  sparqlResult,
  sparqlError,
  sparqlFailure,
  sparqlFailureResult,
  sparqlFailureMode,
  running,
} = props.state
const { runQuery, downloadSparqlResult } = props.state

const { realm } = useAruna()
const sparqlModeLabels = SPARQL_MODE_LABELS
const { page, pageSize, shown, total, paged } = usePagedList(computed(() => sparqlResult.value?.rows ?? []))
const sparqlModeOptions = Object.entries(SPARQL_MODE_LABELS).map(([value, label]) => ({ value, label }))
</script>

<template>
  <section class="surface" aria-label="Query">
    <div class="p-4">
      <div v-if="documentScope" class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span class="text-muted-foreground">Fixed dataset scope</span>
        <span class="break-all font-mono text-foreground">{{ documentScope }}</span>
        <InfoHint name="About the scope" label="A 404 means absent or not readable. A 503 can mean the graph is still being prepared, so retry." />
      </div>
      <textarea v-model="sparql" rows="14" aria-label="SPARQL query" class="block w-full rounded-md border border-input bg-field p-3 font-mono text-[12.5px] leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      <div v-if="sparqlError && !sparqlFailure" class="mt-3 text-xs text-destructive">{{ sparqlError }}</div>
    </div>
    <div class="flex flex-wrap items-center gap-3 border-t border-border-subtle px-4 py-3">
      <Select
        v-model="sparqlMode"
        :options="sparqlModeOptions"
        aria-label="SPARQL execution mode"
        class="h-8 w-auto text-xs"
      />
      <p v-if="!documentScope && sparqlMode === 'distributed-strict'" class="text-xs text-muted-foreground">One pattern, ASK or SELECT DISTINCT</p>
      <Button size="sm" class="ml-auto" :disabled="running" @click="runQuery"><Play class="h-3.5 w-3.5" /> {{ running ? 'Running…' : 'Run query' }}</Button>
    </div>
  </section>

  <section v-if="sparqlFailure" class="surface overflow-hidden">
    <header class="flex flex-wrap items-center gap-2 border-b border-border-subtle bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground">
      <Badge variant="destructive" size="sm">Unavailable</Badge>
      <span v-if="sparqlFailureMode">Mode: {{ sparqlModeLabels[sparqlFailureMode] }}</span>
      <span v-if="documentScope" class="font-mono">Fixed dataset scope: {{ documentScope }}</span>
      <Button variant="outline" size="sm" class="ml-auto" :disabled="running" @click="runQuery">Retry</Button>
    </header>
    <div class="space-y-1.5 px-4 py-3 text-xs text-muted-foreground">
      <p>{{ sparqlError }}</p>
      <p v-if="sparqlFailureResult?.nodesFailed">{{ sparqlFailureResult.nodesFailed }} of {{ sparqlFailureResult.nodesQueried }} node partitions failed.</p>
      <p v-if="sparqlFailureResult?.failedPartitions.length" class="break-all">Failed partitions: {{ sparqlFailureResult.failedPartitions.join(', ') }}</p>
    </div>
  </section>

  <section v-if="sparqlResult" class="surface overflow-hidden">
    <header class="flex flex-wrap items-center gap-2 border-b border-border-subtle bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground">
      <Badge
        :variant="sparqlCoverageStatus(sparqlResult) === 'Complete' ? 'success' : sparqlCoverageStatus(sparqlResult) === 'Partial' ? 'warn' : 'destructive'"
        size="sm"
      >
        {{ sparqlCoverageStatus(sparqlResult) }}
      </Badge>
      <span class="tabular-nums">{{ spaced([`${sparqlResult.totalRows} rows`, `${sparqlResult.tookMs}\u00a0ms`]) }}</span>
      <span>Mode: {{ sparqlModeLabels[sparqlResult.mode] }}</span>
      <span class="font-mono">scope: {{ documentScope ? `Dataset ${documentScope}` : realm.shortName }}</span>
      <div class="ml-auto flex items-center gap-2">
        <Button v-if="!sparqlResult.complete" variant="outline" size="sm" :disabled="running" @click="runQuery">Retry</Button>
        <Button variant="outline" size="sm" @click="downloadSparqlResult">
          <Download class="h-3.5 w-3.5" /> {{ sparqlResult.complete ? 'Export JSON' : 'Export with manifest' }}
        </Button>
      </div>
    </header>
    <Notice
      v-if="!sparqlResult.complete"
      tone="warning"
      class="space-y-1 rounded-none border-0 border-b px-4 py-2 text-xs"
    >
      <p>{{ sparqlResult.nodesFailed }} of {{ sparqlResult.nodesQueried }} node partitions failed.</p>
      <p v-if="sparqlResult.failedPartitions.length" class="break-all">Failed partitions: {{ sparqlResult.failedPartitions.join(', ') }}</p>
    </Notice>
    <div class="overflow-x-auto scrollbar-thin">
      <table class="w-full text-sm">
        <thead class="border-b border-border-subtle text-xs text-muted-foreground">
          <tr><th v-for="column in sparqlResult.columns" :key="column" class="px-3 py-2 text-left font-semibold">{{ column }}</th></tr>
        </thead>
        <tbody>
          <tr v-for="(row, index) in shown" :key="index" class="border-t border-border-subtle">
            <td v-for="column in sparqlResult.columns" :key="column" class="px-3 py-2 font-mono text-[11.5px] text-foreground/80">{{ row[column] }}</td>
          </tr>
          <tr v-if="!sparqlResult.rows.length"><td :colspan="Math.max(1, sparqlResult.columns.length)" class="px-3 py-6 text-center text-xs text-muted-foreground">No rows returned.</td></tr>
        </tbody>
      </table>
    </div>
    <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" :total="total" class="border-t border-border-subtle" />
  </section>
</template>
