<script setup lang="ts">
// A dataset the assistant asked to show. A run record leads with its state, when
// and where it ran, and what went in and came out; any other dataset with its
// description, size, owner and last change. Unknown facts are left out.
import { computed, defineAsyncComponent, ref } from 'vue'
import { RouterLink } from 'vue-router'
import CardFact from '@/components/assistant/cards/CardFact.vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import ThingLink from '@/components/assistant/ThingLink.vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { datasetCard, inputsText, outputsText, runCard, runSettled, sizeRow } from '@/lib/assistant/crateCard'
import type { DatasetSummary } from '@/lib/assistant/types'
import { folderRoute } from '@/lib/crate/dataIdentity'
import { crateGraph } from '@/lib/dataEntities'
import { stateTone } from '@/lib/stateBadge'
import { stateWord } from '@/lib/terms'
import { formatDate, formatDateTime, relativeTime } from '@/lib/utils'
import { FileJson2, Waypoints, Workflow } from '@lucide/vue'

// The graph carries Vue Flow and dagre; only a card that shows it pays.
const CrateGraph = defineAsyncComponent(() => import('@/components/metadata/CrateGraph.vue'))

const props = defineProps<{ title: string; crate: unknown; documentId?: string; summary?: DatasetSummary }>()

const run = computed(() => runCard(props.crate))
const dataset = computed(() => datasetCard(props.crate))
const target = computed(() => (props.documentId ? { name: 'dataset', params: { id: props.documentId } } : null))

const settled = computed(() => Boolean(run.value && runSettled(run.value)))
const inputs = computed(() => (run.value ? inputsText(run.value) : ''))
const outputs = computed(() => (run.value ? outputsText(run.value) : ''))
const folder = computed(() => {
  const value = run.value?.folder
  return value ? { path: `${value.bucket}/${value.prefix ? `${value.prefix}/` : ''}`, to: folderRoute(value.bucket, value.prefix) } : null
})
const size = computed(() => sizeRow(dataset.value))

// A card that only carries the dataset's id has nothing to draw.
const hasGraph = computed(() => crateGraph(props.crate).length > 0)
const graphShown = ref(false)
</script>

<template>
  <CardFrame :icon="run ? Workflow : FileJson2" :title="title">
    <template #title><ThingLink v-if="target" :to="target" class="hover:text-primary hover:underline">{{ title }}</ThingLink><template v-else>{{ title }}</template></template>
    <template v-if="run?.state || (!run && summary?.public !== undefined)" #actions>
      <StatusPill v-if="run?.state" :state="stateWord(run.state)" :tone="stateTone(run.state)" class="mr-1" />
      <Badge v-else size="sm" variant="secondary" class="mr-1">{{ summary?.public ? 'Public' : 'Group only' }}</Badge>
    </template>

    <template v-if="run">
      <dl class="flex flex-wrap gap-x-7 gap-y-3 px-3 py-3">
        <CardFact v-if="settled && run.finishedAt" label="Finished"><span :title="formatDateTime(run.finishedAt)">{{ relativeTime(run.finishedAt) }}</span></CardFact>
        <CardFact v-else-if="run.startedAt" label="Started"><span :title="formatDateTime(run.startedAt)">{{ relativeTime(run.startedAt) }}</span></CardFact>
        <CardFact v-if="settled && run.duration" label="Took"><span class="tabular-nums">{{ run.duration }}</span></CardFact>
        <CardFact v-if="run.nodeId" :label="settled ? 'Ran on' : 'Runs on'">
          <RouterLink :to="{ name: 'status', query: { node: run.nodeId } }" class="text-primary hover:underline"><NodeLabel :node-id="run.nodeId" /></RouterLink>
        </CardFact>
        <CardFact v-if="run.tool" label="Tool"><span class="break-all">{{ run.tool }}</span></CardFact>
        <CardFact v-if="run.inputFiles" label="Inputs">
          {{ inputs }}
          <span v-if="run.inputDatasets.length" class="mt-1 flex flex-wrap gap-1">
            <template v-for="source in run.inputDatasets" :key="source.id">
              <a v-if="source.link" :href="source.link" target="_blank" rel="noopener noreferrer" class="chip text-primary hover:bg-muted">{{ source.name }}</a>
              <span v-else class="chip">{{ source.name }}</span>
            </template>
          </span>
        </CardFact>
        <CardFact v-if="run.outputFiles" label="Results">
          {{ outputs }}
          <ThingLink v-if="folder" :to="folder.to" class="mt-0.5 block break-all font-mono text-xs text-primary hover:underline">{{ folder.path }}</ThingLink>
        </CardFact>
      </dl>
      <div v-if="run.error" class="px-3 pb-3"><Notice tone="error">{{ run.error }}</Notice></div>
    </template>

    <template v-else-if="dataset.description || size || (summary?.groupName && summary.groupId) || summary?.updatedAt">
      <p v-if="dataset.description" class="line-clamp-3 px-3 pt-3 text-foreground/85">{{ dataset.description }}</p>
      <dl class="flex flex-wrap gap-x-7 gap-y-3 px-3 py-3">
        <CardFact v-if="size" :label="size.label"><span class="tabular-nums">{{ size.value }}</span></CardFact>
        <CardFact v-if="summary?.groupName && summary.groupId" label="Owner">
          <ThingLink :to="{ name: 'group', params: { id: summary.groupId } }" class="text-primary hover:underline">{{ summary.groupName }}</ThingLink>
        </CardFact>
        <CardFact v-if="summary?.updatedAt && formatDate(summary.updatedAt)" label="Updated"><span :title="formatDateTime(summary.updatedAt)">{{ formatDate(summary.updatedAt) }}</span></CardFact>
      </dl>
    </template>

    <CrateGraph v-if="graphShown" :source="crate" mode="view" height="16rem" class="border-t border-border-subtle" />
    <template v-if="hasGraph || target" #footer>
      <Button v-if="hasGraph" variant="ghost" size="sm" :aria-pressed="graphShown" @click="graphShown = !graphShown"><Waypoints class="size-3.5" /> {{ graphShown ? 'Hide graph' : 'Show graph' }}</Button>
      <Button v-if="target" variant="outline" size="sm" as-child><ThingLink :to="target">{{ run ? 'Open the run' : 'Open the dataset' }}</ThingLink></Button>
    </template>
  </CardFrame>
</template>
