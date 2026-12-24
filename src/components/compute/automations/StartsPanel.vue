<script setup lang="ts">
// Under the canvas of a workflow that starts by itself: its limits in one sentence per group, with
// Change, and what it may do, filled from its triggers and steps.
import { computed } from 'vue'
import Button from '@/components/ui/Button.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import type { AutomationScope, EffectiveLimits } from '@/lib/api/automations'
import { shownPaths } from '@/lib/automations/changes'
import { LIMIT_GROUPS, limitSentences, readySetName } from '@/lib/automations/limits'
import type { Plan } from '@/lib/automations/plan'
import { AUDIENCE_WORDS, withLimitConditions } from '@/lib/automations/words'
import { truncateMiddle } from '@/lib/utils'
import { Gauge, Pencil, ShieldCheck } from '@lucide/vue'

const props = defineProps<{
  plan: Plan
  /** The scope the next save writes. */
  scope: Pick<AutomationScope, 'read' | 'write' | 'workflows' | 'audiences' | 'allow_outside_input'>
  effective: EffectiveLimits | null
  editable: boolean
  workflowName: (id: string) => string | null
  /** The workflow's own tools as a line, when it has tools; they lead the list of what it runs. */
  ownLine: string | null
  ownWorkflow: string | null
}>()
const emit = defineEmits<{ (e: 'change'): void }>()

const own = computed(() => ({
  per_hour: props.plan.starts.some((item) => item.kind === 'starts' && item.per === 'hour'),
  per_day: props.plan.starts.some((item) => item.kind === 'starts' && item.per === 'day'),
  max_active_firings: props.plan.starts.some((item) => item.kind === 'one_at_a_time'),
}))
const sentences = computed(() => limitSentences(withLimitConditions(props.plan.limits, props.plan.starts), own.value, props.effective))
// A scope path reads as bucket and folder; the realm, group and node parts say nothing new here.
const place = (path: string) => path.split('/').slice(6).join('/').replace(/\*\*$/, '') || path
const runs = computed(() => [...(props.ownLine ? [props.ownLine] : []), ...props.scope.workflows.filter((pin) => pin.workflow_id !== props.ownWorkflow).map((pin) => `${props.workflowName(pin.workflow_id) ?? truncateMiddle(pin.workflow_id, 8, 4)}, version ${pin.version}`)])
</script>

<template>
  <div class="grid gap-3 lg:grid-cols-2" data-starts-panel>
    <section>
      <SectionHeading title="Limits" :icon="Gauge">
        <template v-if="editable" #actions><Button variant="outline" size="sm" @click="emit('change')"><Pencil class="size-3.5" /> Change</Button></template>
      </SectionHeading>
      <dl class="surface space-y-3 p-4 text-sm">
        <div>
          <dt class="text-xs text-muted-foreground">Ready set</dt>
          <dd>{{ readySetName(withLimitConditions(plan.limits, plan.starts)) }}</dd>
        </div>
        <div v-for="group in LIMIT_GROUPS" :key="group.key">
          <dt class="text-xs text-muted-foreground">{{ group.title }}</dt>
          <dd>{{ sentences[group.key] }}</dd>
        </div>
      </dl>
    </section>
    <section>
      <SectionHeading title="What it may do" :icon="ShieldCheck" />
      <dl class="surface grid gap-3 p-4 text-sm sm:grid-cols-2">
        <div>
          <dt class="text-xs text-muted-foreground">Reads</dt>
          <dd v-if="scope.read.length"><span v-for="path in scope.read" :key="path" class="block font-mono text-xs" :title="path">{{ truncateMiddle(place(path), 24, 16) }}</span></dd>
          <dd v-else>Nothing</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">Writes</dt>
          <dd v-if="scope.write.length"><span v-for="path in shownPaths(scope.write)" :key="path" class="block font-mono text-xs" :title="path">{{ truncateMiddle(place(path), 24, 16) }}</span></dd>
          <dd v-else>Nothing</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">Runs workflows</dt>
          <dd v-if="runs.length"><span v-for="line in runs" :key="line" class="block">{{ line }}</span></dd>
          <dd v-else>Nothing</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">Notifies</dt>
          <dd>{{ scope.audiences.length ? scope.audiences.map((audience) => AUDIENCE_WORDS[audience]).join(', ') : 'Nobody' }}</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">Guest submissions</dt>
          <dd>{{ scope.allow_outside_input ? 'Taken' : 'Not taken' }}</dd>
        </div>
      </dl>
    </section>
  </div>
</template>
