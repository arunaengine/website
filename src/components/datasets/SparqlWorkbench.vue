<script setup lang="ts">
// SPARQL workbench: the realm graph, or one dataset's graph when the route
// fixes a scope. Distributed modes never merge graphs from other datasets.
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import { sparqlCoverageStatus, useAruna } from '@/composables/useAruna'
import { SPARQL_MODE_LABELS, type SparqlWorkbenchState } from '@/composables/useSparqlWorkbench'
import { usePagedList } from '@/composables/usePagedList'
import { spaced } from '@/lib/utils'
import { asyncChunkError } from '@/lib/chunk-recovery'
import { ChevronDown, Download, Play, Table2 } from '@lucide/vue'
import { computed, defineAsyncComponent } from 'vue'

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

// CodeMirror lands on its own chunk, read only when someone writes a query.
const QueryEditor = defineAsyncComponent({ loader: () => import('@/components/compute/ScriptEditor.vue'), onError: asyncChunkError })

// Each one keeps to one pattern, so it runs in every mode.
const SCHEMA = 'http://schema.org/'
const EXAMPLES = [
  { label: 'All statements', query: 'SELECT DISTINCT ?s ?p ?o\nWHERE { ?s ?p ?o }\nLIMIT 25' },
  { label: 'Names', query: `SELECT DISTINCT ?item ?name\nWHERE { ?item <${SCHEMA}name> ?name }\nLIMIT 25` },
  { label: 'Licenses in use', query: `SELECT DISTINCT ?item ?license\nWHERE { ?item <${SCHEMA}license> ?license }\nLIMIT 25` },
  { label: 'People', query: `SELECT DISTINCT ?person\nWHERE { ?person a <${SCHEMA}Person> }\nLIMIT 25` },
  { label: 'Tools that made a run', query: `SELECT DISTINCT ?run ?tool\nWHERE { ?run <${SCHEMA}instrument> ?tool }\nLIMIT 25` },
]

const { realm } = useAruna()
const sparqlModeLabels = SPARQL_MODE_LABELS
const { page, pageSize, shown, total, paged } = usePagedList(computed(() => sparqlResult.value?.rows ?? []))
const sparqlModeOptions = Object.entries(SPARQL_MODE_LABELS).map(([value, label]) => ({ value, label }))
</script>

<template>
  <section class="surface overflow-hidden" aria-label="Query">
    <div class="flex flex-wrap items-center gap-2 border-b border-border-subtle px-5 py-2.5">
      <Select
        v-model="sparqlMode"
        :options="sparqlModeOptions"
        aria-label="SPARQL execution mode"
        class="h-8 w-auto text-xs"
      />
      <InfoHint v-if="!documentScope && sparqlMode === 'distributed-strict'" name="About this mode" label="Asks every node and fails when one does not answer. Takes ASK or SELECT DISTINCT with one pattern, or two that share a variable." />
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="outline" size="sm">Examples <ChevronDown class="size-3.5" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" class="w-56">
          <DropdownMenuItem v-for="example in EXAMPLES" :key="example.label" @click="sparql = example.query">{{ example.label }}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button size="sm" class="ml-auto" :disabled="running" @click="runQuery"><Play class="h-3.5 w-3.5" /> {{ running ? 'Running…' : 'Run query' }}</Button>
    </div>
    <div v-if="documentScope" class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-subtle px-5 py-2.5 text-xs">
      <span class="text-muted-foreground">Fixed dataset scope</span>
      <span class="break-all font-mono text-foreground">{{ documentScope }}</span>
      <InfoHint name="About the scope" label="A 404 means absent or not readable. A 503 can mean the graph is still being prepared, so retry." />
    </div>
    <div role="group" aria-label="SPARQL query" class="[&>div]:rounded-none! [&>div]:border-0! [&>div]:shadow-none!">
      <Suspense>
        <QueryEditor v-model="sparql" language="sparql" />
        <template #fallback>
          <div class="grid h-40 place-items-center bg-field text-xs text-muted-foreground">Loading editor…</div>
        </template>
      </Suspense>
    </div>
    <div v-if="sparqlError && !sparqlFailure" class="border-t border-border-subtle px-5 py-3 text-xs text-destructive">{{ sparqlError }}</div>
  </section>

  <EmptyState v-if="!sparqlResult && !sparqlFailure" compact :icon="Table2" title="No results yet" />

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
