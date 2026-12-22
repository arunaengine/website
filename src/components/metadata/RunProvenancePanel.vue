<script setup lang="ts">
// How a run record was made: its error, the tool, the place and the person, and the technical rest.
// The files it read and wrote stand in the dataset's Files section.
import TechnicalDetails from '@/components/ui/TechnicalDetails.vue'
import FactTile from '@/components/ui/FactTile.vue'
import { computed, watch, type Component } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import DetailList, { type Detail } from '@/components/ui/DetailList.vue'
import ExternalLink from '@/components/ui/ExternalLink.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import { useAruna } from '@/composables/useAruna'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { featureEnabled } from '@/lib/config'
import { isArunaUserId } from '@/lib/identifiers'
import type { RunCrateModel } from '@/lib/runCrate'
import { formatDateTime, formatResourceGb, isHttpUrl, shortUserId, truncateMiddle } from '@/lib/utils'
import { Cpu, ExternalLink as ExternalLinkIcon, MapPin, Terminal, UserRound, Wrench } from '@lucide/vue'

// `documentId`: the record's id, named with its API address; `published`: when the record was made.
const props = defineProps<{ run: RunCrateModel; documentId?: string; published?: string }>()

const { apiBaseUrl } = useAruna()
const userDir = useUserDirectory()
const tesEnabled = computed(() => featureEnabled('tes'))
const { shown } = usePortalFeatures()
const { displayName, isLocalNode } = useRealmNodes()

// The agent Person carries a `{ulid}@{realm}` identifier; resolve it to a
// display name through the shared user directory, short id as the fallback.
watch(
  () => props.run.agent?.identifier,
  (id) => {
    if (id) void userDir.resolveUsers([id])
  },
  { immediate: true },
)

const agentLabel = computed(() => {
  const a = props.run.agent
  if (!a) return ''
  if (a.identifier) return userDir.cachedUser(a.identifier)?.name || a.name || shortUserId(a.identifier)
  return a.name || a.id.replace(/^#agent-/, '')
})

// Where "Run by" points: an Aruna `{ulid}@{realm}` id resolves to the
// in-portal user profile (same form AuthorChips links); an http(s) identifier
// (e.g. an ORCID URL) opens externally; otherwise the name stays plain text.
const agentLink = computed(() => {
  const id = props.run.agent?.identifier
  if (isArunaUserId(id)) return { kind: 'user' as const, id }
  if (isHttpUrl(id)) return { kind: 'external' as const, href: id }
  return { kind: 'plain' as const }
})

const instrumentLabel = computed(() => props.run.instrument?.name || props.run.instrument?.identifier || '')
const containerLabel = computed(() => {
  const container = props.run.container
  if (!container) return ''
  if (container.reference) return container.reference
  const repository = [container.registry, container.name].filter(Boolean).join('/')
  if (container.sha256) return `${repository || 'container'}@sha256:${container.sha256}`
  return container.tag ? `${repository}:${container.tag}` : repository
})

// What ran, one row per fact the crate gives; nothing is filled in.
const ranItems = computed(() => {
  const run = props.run
  const items: Detail[] = []
  const tool = [instrumentLabel.value, run.instrument?.version && !run.instrument.version.startsWith('sha256:') ? run.instrument.version : '']
    .filter(Boolean)
    .join(' ')
  if (tool) items.push({ key: 'tool', label: 'Tool', value: tool })
  if (run.site) items.push({ key: 'where', label: 'Where', value: run.site.nodeId ?? '' })
  if (containerLabel.value) items.push({ key: 'image', label: 'Image', value: containerLabel.value, mono: true })
  const memory = Number(run.ramBytes)
  const resources = [run.cpuCores ? `${run.cpuCores}\u00a0CPU` : '', Number.isFinite(memory) && memory > 0 ? `${formatResourceGb(memory / 1e9)} memory` : '']
    .filter(Boolean)
    .join(', ')
  if (resources) items.push({ key: 'resources', label: 'Resources', value: resources })
  if (agentLabel.value) items.push({ key: 'agent', label: 'Started by', value: agentLabel.value })
  if (props.published) items.push({ key: 'published', label: 'Recorded', value: formatDateTime(props.published) })
  if (run.workspaceBucket) items.push({ key: 'workspace', label: 'Workspace', value: run.workspaceBucket, mono: true })
  if (props.documentId) {
    items.push({ key: 'record', label: 'Record ID', value: props.documentId, mono: true })
    items.push({ key: 'api', label: 'API', value: `${apiBaseUrl.value.replace(/\/+$/, '')}/metadata/${props.documentId}`, mono: true })
  }
  return items
})
const FACT_ICONS: Record<string, Component> = { tool: Wrench, where: MapPin, agent: UserRound, resources: Cpu }
const mainFacts = computed(() => ranItems.value.filter((item) => item.key && item.key in FACT_ICONS))
const technical = computed(() => ranItems.value.filter((item) => !item.key || !(item.key in FACT_ICONS)))
// Long digests and ids read shortened in the middle; the copy button and hover keep them whole.
const shortDigest = (value: string) => value.replace(/sha256:([0-9a-f]{64})/i, (_, hex: string) => `sha256:${hex.slice(0, 4)}…${hex.slice(-5)}`)
const executor = (kind: string) => kind.charAt(0).toUpperCase() + kind.slice(1)
const startedAt = computed(() => {
  const ms = props.run.startTime ? Date.parse(props.run.startTime) : NaN
  return Number.isFinite(ms) ? formatDateTime(ms) : props.run.startTime ?? ''
})

</script>

<template>
  <div class="space-y-6" aria-label="Run record">
    <Notice v-if="run.error" tone="error">{{ run.error }}</Notice>
    <section aria-labelledby="run-ran-heading">
      <SectionHeading id="run-ran-heading" title="Run details" :icon="Terminal">
        <template v-if="run.workflowRunId && shown('workflows')" #actions>
          <Button variant="outline" size="sm" as-child>
            <RouterLink :to="{ name: 'workflow-run', params: { runId: run.workflowRunId }, query: run.coordinator && !isLocalNode(run.coordinator) ? { node: run.coordinator } : {} }"><ExternalLinkIcon class="h-4 w-4" /> View workflow run</RouterLink>
          </Button>
        </template>
        <template v-else-if="tesEnabled && run.runId && shown('compute')" #actions>
          <Button variant="outline" size="sm" as-child>
            <RouterLink :to="{ name: 'task', params: { taskId: run.runId } }"><ExternalLinkIcon class="h-4 w-4" /> Open run</RouterLink>
          </Button>
        </template>
      </SectionHeading>
      <div class="surface overflow-hidden">
        <dl v-if="mainFacts.length" class="grid gap-x-4 gap-y-5 p-5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]">
          <FactTile v-for="item in mainFacts" :key="item.key" :icon="FACT_ICONS[item.key!]!" :label="item.label">
            <template v-if="item.key === 'tool'">
            <ExternalLink v-if="run.instrument?.identifier && isHttpUrl(run.instrument.identifier)" :href="run.instrument.identifier" :label="item.value" />
            <template v-else>{{ item.value }}</template>
            </template>
            <template v-else-if="item.key === 'where'">
            <RouterLink v-if="run.site?.nodeId" :to="{ name: 'node', params: { nodeId: run.site.nodeId } }" class="text-primary hover:underline">{{ displayName(run.site.nodeId) }}</RouterLink>
            <span v-if="run.site?.kind" class="block text-xs font-normal text-muted-foreground">{{ executor(run.site.kind) }}</span>
            <span v-if="run.site?.reason" class="block text-xs font-normal text-muted-foreground">{{ run.site.reason }}</span>
            </template>
            <template v-else-if="item.key === 'agent'">
            <span :title="run.agent?.identifier || run.agent?.id">
              <RouterLink v-if="agentLink.kind === 'user'" class="text-primary hover:underline" :to="{ name: 'user', params: { id: agentLink.id } }">{{ agentLabel }}</RouterLink>
              <ExternalLink v-else-if="agentLink.kind === 'external'" :href="agentLink.href" :label="agentLabel" />
              <template v-else>{{ agentLabel }}</template>
            </span>
            <span v-if="startedAt" class="block text-xs font-normal tabular-nums text-muted-foreground">{{ startedAt }}</span>
            </template>
            <template v-else>{{ item.value }}</template>
          </FactTile>
        </dl>
        <p v-else-if="!ranItems.length && !run.command" class="p-5 text-xs text-muted-foreground">No details of the run were recorded.</p>
        <TechnicalDetails v-if="technical.length || run.command">
        <DetailList :items="technical">
          <template #image="{ item }">
            <a v-if="run.container?.url" :href="run.container.url" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-primary hover:underline">{{ item.value }} <ExternalLinkIcon class="h-3 w-3 shrink-0" /></a>
            <span v-else class="inline-flex max-w-full items-center gap-1" :title="item.value"><span class="sm:hidden">{{ truncateMiddle(shortDigest(item.value), 16, 14) }}</span><span class="truncate max-sm:hidden">{{ shortDigest(item.value) }}</span><CopyButton :value="item.value" label="Copy the image" /></span>
          </template>
          <template #workspace="{ item }">
            <RouterLink class="text-primary hover:underline" :to="{ name: 'bucket', params: { bucketId: item.value } }">{{ item.value }}</RouterLink>
          </template>
          <template #record="{ item }">
            <span class="inline-flex max-w-full items-center gap-1"><span class="truncate" :title="item.value">{{ truncateMiddle(item.value, 8, 6) }}</span><CopyButton :value="item.value" label="Copy the record id" /></span>
          </template>
          <template #api="{ item }">
            <span class="inline-flex max-w-full items-center gap-1"><span class="sm:hidden" :title="item.value">{{ truncateMiddle(item.value, 16, 14) }}</span><span class="truncate max-sm:hidden" :title="item.value">{{ item.value.replace(documentId ?? '', truncateMiddle(documentId ?? '', 8, 6)) }}</span><CopyButton :value="item.value" label="Copy the API address" /></span>
          </template>
        </DetailList>
        <div v-if="run.command">
          <p class="type-label">Command</p>
          <div class="relative mt-1 whitespace-pre-wrap break-words rounded-md bg-muted px-3 py-2.5 pr-11 font-mono text-[12.5px] leading-5 text-foreground">{{ run.command }}<CopyButton :value="run.command" label="Copy the command" class="absolute right-1.5 top-1.5" /></div>
        </div>
        </TechnicalDetails>
        <div class="px-5 pb-5 empty:hidden"><slot /></div>
      </div>
    </section>
  </div>
</template>
