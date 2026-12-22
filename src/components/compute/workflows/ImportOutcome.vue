<script setup lang="ts">
// The end of a workflow import or of a new version: what was stored, with its problems, or an
// import the node did not confirm, which is never sent again by itself.
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DetailList from '@/components/ui/DetailList.vue'
import ExternalLink from '@/components/ui/ExternalLink.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import type { WorkflowDiagnostic } from '@/lib/api/workflows'
import { formatCount } from '@/lib/formatCount'
import { truncateMiddle } from '@/lib/utils'
import { Workflow, GitBranch } from '@lucide/vue'

export interface ImportDone {
  workflowId: string
  /** The number of a new version; null for a new workflow. */
  version: string | null
  name: string
  language: string
  from: string
  link: string | null
  visibility: string
  steps: number | null
  problems: WorkflowDiagnostic[]
}

const props = defineProps<{ done: ImportDone | null; lost: { name: string; workflowId: string | null } | null; groupName: string }>()
const emit = defineEmits<{ (e: 'again'): void }>()

const backToList = { name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-workflows' }
const where = (entry: WorkflowDiagnostic) => [entry.file, entry.line ? `line ${entry.line}` : ''].filter(Boolean).join(', ')
const details = computed(() => {
  const result = props.done
  if (!result) return []
  if (result.version) return [{ key: 'from', label: 'From', value: result.from }, ...(result.steps === null ? [] : [{ label: 'Steps found', value: formatCount(result.steps) }])]
  return [
    { key: 'id', label: 'Workflow ID', value: result.workflowId, mono: true },
    { label: 'Language', value: result.language },
    { key: 'from', label: 'From', value: result.from },
    { label: 'Visible to', value: result.visibility === 'public' ? 'Everyone in the realm' : 'Group members' },
    ...(result.steps === null ? [] : [{ label: 'Steps found', value: formatCount(result.steps) }]),
  ]
})
</script>

<template>
  <section v-if="lost" class="space-y-3">
    <SectionHeading title="Import not confirmed" :icon="GitBranch" />
    <div class="surface space-y-4 p-5">
      <Notice tone="warning">
        <template v-if="lost.workflowId">The node did not confirm the new version of {{ lost.name }}. It may be stored, or not. The import is not sent again by itself. Look at the versions of {{ lost.name }} before you import it again.</template>
        <template v-else>The node did not confirm the import of {{ lost.name }}. It may be stored, or not. The import is not sent again by itself. Look for {{ lost.name }} in the Workflows list before you import it again.</template>
      </Notice>
      <div class="flex flex-wrap gap-2">
        <Button v-if="lost.workflowId" size="sm" as-child><RouterLink :to="{ name: 'workflow-detail', params: { workflowId: lost.workflowId } }">Look at the versions</RouterLink></Button>
        <Button v-else size="sm" as-child><RouterLink :to="backToList">Look in the Workflows list</RouterLink></Button>
        <Button variant="outline" size="sm" @click="emit('again')">Import another</Button>
      </div>
    </div>
  </section>

  <section v-else-if="done" class="space-y-3" data-imported>
    <SectionHeading title="Imported" :icon="GitBranch" />
    <div class="surface space-y-4 p-5">
      <Notice v-if="!done.problems.length && done.version" tone="success">Version {{ done.version }} of {{ done.name }} is imported. Workflows that run an earlier version keep it until someone moves them.</Notice>
      <Notice v-else-if="!done.problems.length" tone="success">{{ done.name }} is imported. It is version 1 among the workflows of {{ groupName }}.</Notice>
      <template v-else>
        <Notice tone="warning" title="Imported with problems">The node found these problems in the saved version.</Notice>
        <ul class="space-y-1 text-xs">
          <li v-for="(entry, index) in done.problems" :key="index" :class="entry.severity === 'error' ? 'text-destructive' : 'text-muted-foreground'">
            {{ entry.message }}<span v-if="where(entry)" class="text-muted-foreground"> ({{ where(entry) }})</span>
          </li>
        </ul>
      </template>
      <DetailList :items="details">
        <template #id="{ item }"><span :title="item.value">{{ truncateMiddle(item.value) }}</span></template>
        <template #from="{ item }">
          <ExternalLink v-if="done.link" :href="done.link" :label="item.value" :show-icon="false" />
          <template v-else>{{ item.value }}</template>
        </template>
      </DetailList>
      <div class="flex flex-wrap gap-2">
        <Button size="sm" as-child><RouterLink :to="{ name: 'workflow-launch', params: { workflowId: done.workflowId }, query: done.version ? { version: done.version } : {} }">Run it</RouterLink></Button>
        <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'workflow-detail', params: { workflowId: done.workflowId } }">View workflow</RouterLink></Button>
        <Button variant="outline" size="sm" as-child><RouterLink :to="backToList">Back to Workflows</RouterLink></Button>
        <Button v-if="!done.version" variant="outline" size="sm" @click="emit('again')">Import another</Button>
      </div>
    </div>
  </section>
</template>
