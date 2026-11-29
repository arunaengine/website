<script setup lang="ts">
// The actions of a workflow that starts by itself in the Workflows list: Pause or Resume as the
// node accepts them, the workflow it holds, and a menu with its events, its runs and Delete.
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import ReviewEntry from '@/components/approvals/ReviewEntry.vue'
import type { Automation } from '@/lib/api/automations'
import type { WorkflowSummary } from '@/lib/api/workflows'
import { endLine, type ReviewEnd } from '@/lib/approvals/rules'
import { hasEvents } from '@/lib/automations/listing'
import { mayDelete, mayPause, mayResume, type Access, type Features } from '@/lib/automations/rights'
import { runLead } from '@/lib/automations/starting'
import { waitingFor } from '@/lib/automations/states'
import { Ellipsis, List, Radio, Trash2 } from '@lucide/vue'

// `changes` false leaves out Review, Pause, Resume and Delete, for a list that only reads the workflow.
const props = withDefaults(defineProps<{ automation: Automation; workflow: WorkflowSummary | null; access: Access; features: Features; busy: boolean; changes?: boolean }>(), { changes: true })
const emit = defineEmits<{ (e: 'pause'): void; (e: 'resume'): void; (e: 'delete'): void; (e: 'reviewed', said: { ok: boolean; text: string } | null): void }>()

const node = computed(() => ({ node: props.automation.host_node }))
const editable = computed(() => props.workflow?.language === 'uwe' && (props.workflow.can_write ?? props.access.write === true))
const events = computed(() => hasEvents(props.automation.spec))
const deletable = computed(() => props.changes && mayDelete(props.automation, props.access))
// Run opens a launch page by the one rule of every page; a row says no why, it leaves Run out.
const run = computed(() => {
  const lead = runLead(props.automation, props.access, props.features, '')
  return lead && lead.kind !== 'why' ? lead.to : null
})
// The line the list shows after a review; it confirms, so it is never shown as an error.
function reviewed(outcome: ReviewEnd) {
  const line = endLine(outcome, props.automation.name)
  emit('reviewed', line && { ok: true, text: line.text })
}
</script>

<template>
  <div class="inline-flex items-center gap-1.5">
    <ReviewEntry v-if="changes && waitingFor(automation)" :automation="automation" :access="access" :features="features" @reviewed="reviewed" />
    <Button v-if="run" variant="outline" size="sm" as-child>
      <RouterLink :to="run">Run</RouterLink>
    </Button>
    <Button v-if="changes && mayPause(automation, access)" variant="outline" size="sm" :disabled="busy" @click="emit('pause')">Pause</Button>
    <Button v-else-if="changes && mayResume(automation, access, features)" variant="outline" size="sm" :disabled="busy" @click="emit('resume')">Resume</Button>
    <Button v-if="workflow" variant="outline" size="sm" as-child>
      <RouterLink :to="{ name: editable ? 'workflow-edit' : 'workflow-detail', params: { workflowId: workflow.workflow_id } }">{{ editable ? 'Edit' : 'View' }}</RouterLink>
    </Button>
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <Button variant="outline" size="icon" class="h-8 w-8" :title="`Actions for ${automation.name}`" :aria-label="`Actions for ${automation.name}`">
          <Ellipsis class="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem as-child>
          <RouterLink :to="{ name: 'compute', query: { tab: 'monitor', workflow: automation.automation_id }, hash: '#monitor-runs' }"><List class="h-3.5 w-3.5" /> Runs</RouterLink>
        </DropdownMenuItem>
        <DropdownMenuItem v-if="events" as-child>
          <RouterLink :to="{ name: 'workflow-events', params: { automationId: automation.automation_id }, query: node }"><Radio class="h-3.5 w-3.5" /> Events</RouterLink>
        </DropdownMenuItem>
        <DropdownMenuItem v-if="deletable" class="text-destructive focus:text-destructive" :disabled="busy" @click="emit('delete')">
          <Trash2 class="h-3.5 w-3.5" /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
</template>
