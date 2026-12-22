<script setup lang="ts">
// The workflows that a submission to the applet starts: the group's workflows with an Applet trigger.
// The host node refuses a list that keeps a link while workflows that start by themselves are off
// there, but it always takes an empty list, so the last link can still be removed (applet_link.rs).
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { useHostedWorkflows } from '@/components/compute/starts/hosted'
import { featureAnswer } from '@/composables/aruna/effectiveFeatures'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { linkAutomations } from '@/lib/api/applets'
import type { Automation } from '@/lib/api/automations'
import { outsideInput } from '@/lib/applets/access'
import { mayLink } from '@/lib/applets/rights'
import { featureText } from '@/lib/automations/refusals'
import { workflowState } from '@/lib/automations/states'
import { formatCount } from '@/lib/formatCount'
import { Link2, Pencil, Trash2, GitBranch } from '@lucide/vue'
import { useWishes } from './wishes'
import { useWorkspace } from './workspace'

const { applet, access, features, record, change } = useWorkspace()
const groupId = computed(() => applet.value.group_id)
const { displayName } = useRealmNodes()
const flows = useHostedWorkflows(groupId)
const ids = computed(() => applet.value.automation_ids ?? [])
const complete = computed(() => flows.loaded.value && !flows.failed.value.length)
const startable = (automation: Automation) => automation.spec.triggers.some((trigger) => trigger.kind === 'applet_submission' && (!trigger.applet_id || trigger.applet_id === applet.value.applet_id))
const candidates = computed(() => flows.items.value.filter(startable))
const linked = computed(() => ids.value.map((id) => ({ id, automation: flows.items.value.find((entry) => entry.automation_id === id) ?? null })))

const off = computed(() => {
  const found = featureAnswer(applet.value.group_id, applet.value.host_node)?.features?.automations
  return found?.state === 'off' ? featureText('automations', found.reason) : null
})
const canChange = computed(() => mayLink(applet.value, access.value, features.value, true) && candidates.value.length > 0)
// With workflows off, only a change that leaves no link is taken: one link alone, or all together.
const removable = (left: string[]) => mayLink(applet.value, access.value, features.value, left.length > 0)
const canRemoveAll = computed(() => ids.value.length > 1 && !canChange.value && removable([]))
const outside = computed(() => outsideInput(applet.value))

const choosing = ref(false)
const chosen = ref<string[]>([])
const chooseError = ref<string | null>(null)
function openChoice() {
  chosen.value = [...ids.value]
  chooseError.value = null
  choosing.value = true
}
function toggle(id: string, on: boolean) {
  chosen.value = on ? [...chosen.value, id] : chosen.value.filter((entry) => entry !== id)
}
const startsWords = (count: number) => (count ? `${formatCount(count)} ${count === 1 ? 'workflow' : 'workflows'}` : 'no workflow')
async function saveChoice() {
  chooseError.value = null
  const next = [...chosen.value]
  const result = await change('links', (client, current) => linkAutomations(current.applet_id, next, current.revision, client), (applied) => `A submission to ${applied.name} starts ${startsWords(next.length)} now.`, 'applet', 'dialog')
  if (result.ok) choosing.value = false
  else chooseError.value = result.text
}

// The workflow the builder wished its form to start, offered in one click until it is linked.
const wishes = useWishes(applet, computed(() => access.value.write === true))
const wishedFlow = computed(() => {
  const id = wishes.value?.automation
  return id && canChange.value && !ids.value.includes(id) ? (candidates.value.find((entry) => entry.automation_id === id) ?? null) : null
})
async function linkWished(flow: Automation) {
  const next = [...ids.value, flow.automation_id]
  await change('links', (client, current) => linkAutomations(current.applet_id, next, current.revision, client), (applied) => `A submission to ${applied.name} starts ${startsWords(next.length)} now.`)
}

const removing = ref<{ ids: string[]; title: string } | null>(null)
const removeError = ref<string | null>(null)
function askRemove(id: string | null) {
  removeError.value = null
  const name = id ? (flows.items.value.find((entry) => entry.automation_id === id)?.name ?? 'the workflow') : null
  removing.value = { ids: id ? ids.value.filter((entry) => entry !== id) : [], title: name ? `Remove the link to ${name}?` : 'Remove all links?' }
}
async function confirmRemove() {
  const left = removing.value?.ids
  if (!left) return
  const result = await change('links', (client, current) => linkAutomations(current.applet_id, left, current.revision, client), (applied) => `A submission to ${applied.name} starts ${startsWords(left.length)} now.`, 'applet', 'dialog')
  if (result.ok) removing.value = null
  else removeError.value = result.text
}
</script>

<template>
  <section data-applet-links>
    <SectionHeading title="Starts these workflows" :icon="GitBranch">
      <template v-if="canChange || canRemoveAll" #actions>
        <Button v-if="canChange" variant="outline" size="sm" data-applet-links-change @click="openChoice"><Pencil class="h-3.5 w-3.5" /> Change</Button>
        <Button v-else variant="outline" size="sm" @click="askRemove(null)"><Trash2 class="h-3.5 w-3.5" /> Remove all</Button>
      </template>
    </SectionHeading>
    <div class="surface space-y-3 p-5">
      <p v-if="off" class="text-xs text-foreground" data-applet-links-off>
        {{ off }} So {{ displayName(applet.host_node) }}, the node that hosts this applet, takes no link to {{ ids.length ? 'another workflow' : 'a workflow' }}.<template v-if="ids.length > 1 && access.write"> Links can only be removed all together meanwhile.</template>
      </p>
      <Notice v-if="flows.failed.value.length" tone="warning" class="flex flex-wrap items-center gap-2">
        <span class="flex-1">Workflows on {{ flows.failed.value.map((node) => node.name).join(', ') }} could not be read. Their names and states are not known.</span>
        <Button variant="outline" size="sm" :disabled="flows.loading.value" @click="flows.reload">Retry</Button>
      </Notice>
      <div v-if="wishedFlow" class="flex flex-wrap items-center gap-3 rounded-md bg-muted/60 px-3 py-2" data-applet-link-wish>
        <p class="min-w-0 flex-1 text-sm text-foreground">When the applet was made, its form was set to start {{ wishedFlow.name }}.</p>
        <Button variant="outline" size="sm" :disabled="record.acting.value === 'links'" @click="linkWished(wishedFlow)"><Link2 class="h-3.5 w-3.5" /> Link {{ wishedFlow.name }}</Button>
      </div>
      <ul v-if="linked.length" class="divide-y divide-border-subtle">
        <li v-for="entry in linked" :key="entry.id" class="flex flex-wrap items-center gap-3 py-2" data-applet-link>
          <div class="min-w-0 flex-1">
            <template v-if="entry.automation">
              <RouterLink v-if="access.write" :to="{ name: 'automation-edit', params: { automationId: entry.id } }" class="font-medium text-foreground hover:underline">{{ entry.automation.name }}</RouterLink>
              <span v-else class="font-medium text-foreground">{{ entry.automation.name }}</span>
              <p v-if="outside && !entry.automation.spec.scope.allow_outside_input" class="text-xs text-muted-foreground">It takes no input from outside the group, so submissions from guests and visitors without a group role are skipped.</p>
            </template>
            <span v-else class="text-muted-foreground">{{ complete ? 'A deleted workflow' : 'A workflow that could not be read' }}</span>
          </div>
          <StatusPill v-if="entry.automation" :state="workflowState(entry.automation).label" :tone="workflowState(entry.automation).tone" />
          <Button v-if="removable(ids.filter((id) => id !== entry.id))" variant="ghost" size="sm" :aria-label="`Remove the link to ${entry.automation?.name ?? 'this workflow'}`" @click="askRemove(entry.id)"><Trash2 class="h-3.5 w-3.5" /> Remove</Button>
        </li>
      </ul>
      <p v-else-if="flows.loaded.value" class="text-xs text-muted-foreground">
        {{ candidates.length ? 'No workflow starts from this applet.' : 'No workflow of the group has an Applet trigger yet. Add one in a workflow that starts by itself.' }}
      </p>
      <p v-else class="text-xs text-muted-foreground">Reading the workflows of the group.</p>
      <p v-if="linked.length" class="text-xs text-muted-foreground">A submission starts each of them, also when its Applet trigger names no applet.</p>
    </div>

    <Dialog :open="choosing" @update:open="(open: boolean) => (choosing = open)">
      <DialogContent class="max-w-2xl">
        <DialogHeader>
          <DialogTitle :icon="GitBranch">Starts these workflows</DialogTitle>
          <DialogDescription>A submission to {{ applet.name }} starts each chosen workflow. These are the workflows of the group with an Applet trigger.</DialogDescription>
        </DialogHeader>
        <div class="grid gap-1.5">
          <label v-for="entry in candidates" :key="entry.automation_id" class="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md border border-input px-3 py-2 text-sm hover:bg-muted/50">
            <input type="checkbox" class="accent-primary" :checked="chosen.includes(entry.automation_id)" :data-applet-link-choice="entry.name" @change="toggle(entry.automation_id, ($event.target as HTMLInputElement).checked)" />
            <span class="min-w-0 flex-1 font-medium text-foreground">{{ entry.name }}</span>
            <StatusPill :state="workflowState(entry).label" :tone="workflowState(entry).tone" />
          </label>
        </div>
        <Notice v-if="chooseError" tone="error" data-applet-links-error>{{ chooseError }}</Notice>
        <DialogFooter>
          <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
          <Button :disabled="record.acting.value === 'links'" data-applet-links-save @click="saveChoice"><Spinner v-if="record.acting.value === 'links'" label="Saving" class="text-current" /> Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <ConfirmDialog
      :open="Boolean(removing)"
      :title="removing?.title ?? 'Remove the link?'"
      description="Submissions to the applet no longer start it. The workflow itself stays."
      confirm-label="Remove"
      :busy="record.acting.value === 'links'"
      :error="removeError"
      @update:open="(open: boolean) => { if (!open) removing = null }"
      @confirm="confirmRemove"
    />
  </section>
</template>
