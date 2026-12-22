<script setup lang="ts">
// The latest runs the user can see under a section heading: a check for a completed run, a pill for
// any other state, the name as a link, its node and when it started. The tooltip of the name adds the
// tool and how long the run took.
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { ChevronRight, Plus, Wrench } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import IconTile from '@/components/ui/IconTile.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import type { RecentRun } from '@/composables/useRecentRuns'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { isActiveTesState, TES_STATE_META } from '@/lib/tes'
import { formatDuration, relativeTime } from '@/lib/utils'

/** `hideNode`: every run ran on the same node, which the page already names. `local`: only this computer's runs. `count`: a gray word beside the title. */
const props = defineProps<{ runs: RecentRun[]; state: 'idle' | 'loading' | 'ready' | 'failed' | 'off'; hideNode?: boolean; local?: boolean; count?: string }>()
const SHOWN = 5

const { displayName, localNodeId } = useRealmNodes()
const shown = computed(() => props.runs.slice(0, SHOWN))

function took(run: RecentRun): string {
  const log = run.task.logs?.at(-1)
  const start = log?.start_time ? Date.parse(log.start_time) : NaN
  const end = log?.end_time ? Date.parse(log.end_time) : isActiveTesState(run.task.state) ? Date.now() : NaN
  if (!Number.isFinite(start) || !Number.isFinite(end)) return ''
  return `${formatDuration(end - start)}`
}
const where = (run: RecentRun) => run.nodeId ?? localNodeId.value
// The tool is the image name without its registry, path and tag.
function tool(run: RecentRun): string {
  const image = run.task.executors?.[0]?.image ?? ''
  return image.split('/').pop()?.split(/[:@]/)[0] ?? ''
}
const stateLabel = (run: RecentRun) => TES_STATE_META[run.task.state ?? 'UNKNOWN'].label
</script>

<template>
  <section class="flex flex-col" aria-labelledby="recent-runs-heading">
    <SectionHeading id="recent-runs-heading" title="Recent tool runs" :icon="Wrench" :count="count">
      <template #actions>
        <slot name="actions">
          <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-runs' }">All runs</RouterLink></Button>
        </slot>
      </template>
    </SectionHeading>
    <div class="surface flex flex-1 flex-col overflow-hidden">
      <p v-if="state === 'loading' || state === 'idle'" class="px-5 py-4 text-xs text-muted-foreground">Loading…</p>
      <p v-else-if="state === 'failed'" class="px-5 py-4 text-xs text-muted-foreground">Your runs could not be read right now.</p>
      <EmptyState v-else-if="!shown.length" compact bare :icon="Wrench" :title="local ? 'No local tool runs' : 'No tool runs'" />
      <ul v-else class="divide-y divide-border-subtle">
        <li v-for="run in shown" :key="run.task.id" class="relative flex items-center gap-3 px-5 py-3 hover:bg-muted/40">
          <IconTile :icon="Wrench" size="sm" />
          <div class="min-w-0 flex-1">
            <RouterLink
              v-if="run.task.id"
              :to="{ name: 'task', params: { taskId: run.task.id } }"
              class="line-clamp-2 break-words text-sm font-medium text-foreground after:absolute after:inset-0 after:content-[''] hover:underline"
              :title="[run.task.name || 'Untitled run', tool(run), took(run)].filter(Boolean).join(', ')"
            >{{ run.task.name || 'Untitled run' }}</RouterLink>
            <p class="flex flex-wrap gap-x-4 tabular-nums type-secondary">
              <span v-if="!hideNode && where(run)">Node: <RouterLink :to="{ name: 'node', params: { nodeId: where(run)! } }" class="relative z-10 hover:underline">{{ displayName(where(run)) }}</RouterLink></span>
              <span v-else-if="tool(run)">Tool: {{ tool(run) }}</span>
              <span v-if="run.task.creation_time">Started {{ relativeTime(run.task.creation_time) }}</span>
            </p>
          </div>
          <StatusPill v-if="run.task.state === 'COMPLETE'" :state="stateLabel(run)" tone="done" />
          <StatusPill v-else :state="stateLabel(run)" />
          <!-- On a phone the state stands at the edge, so the names keep their room. -->
          <ChevronRight v-if="run.task.id" class="size-4 shrink-0 text-muted-foreground max-sm:hidden" aria-hidden="true" />
        </li>
        <li v-if="state === 'ready' && !local && shown.length < SHOWN">
          <RouterLink :to="{ name: 'compute', query: { tab: 'catalog' } }" class="flex items-center gap-3 px-5 py-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground">
            <IconTile :icon="Plus" size="sm" /> New run
          </RouterLink>
        </li>
      </ul>
    </div>
  </section>
</template>
