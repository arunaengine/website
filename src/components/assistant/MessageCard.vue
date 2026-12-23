<script setup lang="ts">
// The card a render tool asked the answer to show, by its kind.
import ActionsCard from '@/components/assistant/cards/ActionsCard.vue'
import ArtifactCard from '@/components/assistant/cards/ArtifactCard.vue'
import ChartCard from '@/components/assistant/cards/ChartCard.vue'
import CodeCard from '@/components/assistant/cards/CodeCard.vue'
import CrateCard from '@/components/assistant/cards/CrateCard.vue'
import DiffCard from '@/components/assistant/cards/DiffCard.vue'
import JobCard from '@/components/assistant/cards/JobCard.vue'
import ListCard from '@/components/assistant/cards/ListCard.vue'
import ObjectCard from '@/components/assistant/cards/ObjectCard.vue'
import StatsCard from '@/components/assistant/cards/StatsCard.vue'
import TableCard from '@/components/assistant/cards/TableCard.vue'
import TimelineCard from '@/components/assistant/cards/TimelineCard.vue'
import TreeCard from '@/components/assistant/cards/TreeCard.vue'
import type { RenderView } from '@/lib/assistant/types'

defineProps<{ view: RenderView }>()
</script>

<template>
  <ListCard v-if="view.kind === 'list'" :view="view" />
  <TableCard v-else-if="view.kind === 'table'" v-bind="view" />
  <ChartCard v-else-if="view.kind === 'chart'" v-bind="view" />
  <StatsCard v-else-if="view.kind === 'stats'" v-bind="view" />
  <CrateCard v-else-if="view.kind === 'crate'" :title="view.title" :crate="view.crate" :document-id="view.documentId" :summary="view.summary" />
  <ArtifactCard v-else-if="view.kind === 'artifact'" :title="view.title" :caption="view.caption" :artifact="view.artifact" />
  <JobCard v-else-if="view.kind === 'job'" :view="view" />
  <ObjectCard v-else-if="view.kind === 'object'" :view="view" />
  <TreeCard v-else-if="view.kind === 'tree'" :view="view" />
  <TimelineCard v-else-if="view.kind === 'timeline'" :view="view" />
  <CodeCard v-else-if="view.kind === 'code'" :view="view" />
  <DiffCard v-else-if="view.kind === 'diff'" :view="view" />
  <ActionsCard v-else-if="view.kind === 'actions'" :view="view" />
</template>
