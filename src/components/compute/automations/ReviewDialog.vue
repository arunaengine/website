<script setup lang="ts">
// The review of a workflow whose start or change waits for approval, by the one pattern of review
// dialogs: facts, what changes, and Reject and Approve for a person the node lets decide. A person
// who may only look gets "Changes to <name>" and Close. It reads the node's diff on the host node.
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { useStartNames } from '@/components/compute/starts/names'
import { automationRefusal, changeAutomation, getAutomationDiff, type Automation, type AutomationDiff } from '@/lib/api/automations'
import { refusalText } from '@/lib/automations/refusals'
import { mayApprove, mayReject, type Access, type Features } from '@/lib/automations/rights'
import { waitingFor } from '@/lib/automations/states'
import type { Names } from '@/lib/automations/words'
import { formatDateTime } from '@/lib/utils'
import ChangeList from './ChangeList.vue'
import type { ReviewOutcome } from './parts'
import { ClipboardCheck, GitCompare } from '@lucide/vue'

const props = defineProps<{
  open: boolean
  automation: Automation
  access: Access
  features: Features
  groupName: string
  names?: Names
}>()
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  /** After each outcome; with `meantime` nothing waits any more, and no dialog stays open. */
  (e: 'decided', outcome: ReviewOutcome, automation: Automation | null): void
}>()

const { sessionEpoch } = useAruna()
// The workflows its steps run, named by their own names where a caller gave none.
const known = useStartNames()
const shownNames = computed<Names>(() => ({ ...props.names, workflow: (id: string) => props.names?.workflow?.(id) || known.names.workflow?.(id) }))
const diff = ref<AutomationDiff | null>(null)
const reading = ref(false)
const readError = ref<string | null>(null)
const busy = ref<'approve' | 'reject' | null>(null)
const error = ref<string | null>(null)
// Decided elsewhere while this review was open: it stays open and says so, with Close alone.
const stale = ref(false)
let generation = 0

const approve = computed(() => mayApprove(props.automation, props.access, props.features))
const reject = computed(() => mayReject(props.automation, props.access))
const decides = computed(() => approve.value || reject.value)
const title = computed(() => `${decides.value && !stale.value ? 'Review' : 'Changes to'} ${props.automation.name}`)
const startsItself = computed(() => [...props.automation.spec.triggers, ...(props.automation.pending?.spec.triggers ?? [])].some((trigger) => trigger.kind !== 'manual'))
const why = computed(() => `${startsItself.value ? 'It starts by itself, so a group admin approves it before it runs. ' : ''}It runs under its own account, with the rights below.${
  decides.value ? ' Reject keeps it as it was. The node keeps no note with a rejection yet.' : ' A group admin of this group decides.'}`)
const asker = computed(() => {
  const id = props.automation.pending?.requested_by
  return id ? props.names?.person?.(id) || id : 'Not stated'
})
const askedAt = computed(() => (props.automation.pending?.requested_at ? formatDateTime(props.automation.pending.requested_at) : 'Not stated'))

async function read() {
  const id = ++generation
  const epoch = sessionEpoch.value
  const subject = props.automation
  diff.value = null
  readError.value = null
  error.value = null
  stale.value = false
  if (!waitingFor(subject)) {
    emit('decided', 'meantime', subject)
    emit('update:open', false)
    return
  }
  reading.value = true
  const runs = [...subject.spec.stages, ...(subject.pending?.spec.stages ?? [])].flatMap((stage) => (stage.kind === 'run' ? [stage.workflow_id] : []))
  void known.want([], runs)
  try {
    const answer = await getAutomationDiff(subject.automation_id, await nodeClientReady(subject.host_node || null, epoch))
    if (id !== generation || epoch !== sessionEpoch.value) return
    diff.value = answer
  } catch (cause) {
    if (id !== generation) return
    const refused = automationRefusal(cause)
    readError.value = refused ? refusalText(refused, 'workflow') : 'The changes could not be read. Try again in a moment.'
  } finally {
    if (id === generation) reading.value = false
  }
}
// The list learns of a request decided meanwhile only on Close, so the dialog is not taken away first.
function close() {
  if (stale.value) emit('decided', 'stale', null)
  emit('update:open', false)
}
watch(() => props.open, (open) => {
  if (open) void read()
  else generation++
}, { immediate: true })

async function decide(action: 'approve' | 'reject') {
  if (busy.value) return
  const epoch = sessionEpoch.value
  busy.value = action
  error.value = null
  try {
    const answer = await changeAutomation(props.automation.automation_id, action, props.automation.revision, await nodeClientReady(props.automation.host_node || null, epoch))
    if (epoch !== sessionEpoch.value) return
    emit('decided', action, answer)
    emit('update:open', false)
  } catch (cause) {
    const refused = automationRefusal(cause)
    if (refused?.kind === 'stale') {
      stale.value = true
      return
    }
    // A decision without an answer is not sent again by itself.
    error.value = refused ? refusalText(refused, 'workflow') : 'The node did not answer, so the decision is not confirmed. Close and look at the workflow again.'
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => (value ? emit('update:open', true) : close())">
    <DialogContent class="max-w-3xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><ClipboardCheck class="size-4 shrink-0" aria-hidden="true" />{{ title }}</DialogTitle>
        <DialogDescription>{{ why }}</DialogDescription>
      </DialogHeader>
      <dl class="grid gap-3 text-sm sm:grid-cols-4">
        <div><dt class="text-xs text-muted-foreground">Kind</dt><dd>{{ automation.approved_by ? 'Change to a workflow' : 'Workflow' }}</dd></div>
        <div><dt class="text-xs text-muted-foreground">Asked by</dt><dd>{{ asker }}</dd></div>
        <div><dt class="text-xs text-muted-foreground">Asked on</dt><dd>{{ askedAt }}</dd></div>
        <div><dt class="text-xs text-muted-foreground">Group</dt><dd>{{ groupName || 'Not stated' }}</dd></div>
      </dl>
      <section class="space-y-2">
        <h3 class="flex items-center gap-2 text-sm font-semibold text-foreground"><GitCompare class="size-4" aria-hidden="true" />What changes</h3>
        <p v-if="reading" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner class="size-3.5" /> Reading the changes</p>
        <Notice v-else-if="readError" tone="error">{{ readError }}</Notice>
        <ChangeList v-else-if="diff" :diff="diff" :automation="automation" :names="shownNames" />
      </section>
      <Notice v-if="stale" tone="warning" title="This request was decided in the meantime" data-review-stale>Nothing changed. Close this to see where it stands now.</Notice>
      <Notice v-if="error" tone="error" data-review-error>{{ error }}</Notice>
      <DialogFooter>
        <template v-if="decides && !stale">
          <Button variant="outline" @click="close">Cancel</Button>
          <Button v-if="reject" variant="outline" :disabled="busy !== null" @click="decide('reject')"><Spinner v-if="busy === 'reject'" class="size-3.5" /> Reject</Button>
          <Button v-if="approve" :disabled="busy !== null || !diff" @click="decide('approve')"><Spinner v-if="busy === 'approve'" class="size-3.5" /> Approve</Button>
        </template>
        <Button v-else variant="outline" @click="close">Close</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
