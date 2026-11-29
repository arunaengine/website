<script setup lang="ts">
// The review of an applet version that waits for approval, in the pattern of every review: four
// facts, what changes, then Cancel, Reject (Withdraw for the person who asked) and Approve as DECIDES
// allows. It reads the applet again on its host node when it opens and again before each decision.
import { computed, ref, shallowRef, watch } from 'vue'
import { ClipboardCheck, Eye, GitCompare } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useStartNames } from '@/components/compute/starts/names'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { appletRefusal, approveVersion, changeApplet, getApplet, getAppletSettings, getVersionDiff, type Applet, type AppletSettings, type VersionDiff } from '@/lib/api/applets'
import { DECIDES, type ReviewEnd } from '@/lib/approvals/rules'
import { diffSections, requestSections } from '@/lib/applets/changes'
import { approveLine, ownRequest, reviewWhy, samePending } from '@/lib/applets/deciding'
import { appletFailure } from '@/lib/applets/outcome'
import { noPreviewWhy, previewAddress, previewedVersion } from '@/lib/applets/preview'
import { refusalText } from '@/lib/applets/refusals'
import { reviewWarnings } from '@/lib/applets/review'
import { mayPreview } from '@/lib/applets/rights'
import { formatDateTime, truncateMiddle } from '@/lib/utils'
import { useAppletAccess } from '../access'
import ChangeList from './ChangeList.vue'

const props = defineProps<{ open: boolean; applet: Applet; groupName: string }>()
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  /** After a decision, or `meantime` when nothing waits any more; `decided` without an answer reads again. */
  (e: 'decided', outcome: ReviewEnd, applet: Applet | null): void
}>()

const { userInfo } = useAruna()
const rights = useAppletAccess()
const { names, want } = useStartNames()
const subject = shallowRef<Applet | null>(null)
const diff = shallowRef<VersionDiff | null>(null)
const reading = ref(false)
const readError = ref<string | null>(null)
const busy = ref<'approve' | 'reject' | null>(null)
const error = ref<string | null>(null)
const stale = ref(false)
const unconfirmed = ref(false)
let generation = 0

const shown = computed(() => subject.value ?? props.applet)
const access = computed(() => rights.access(shown.value.group_id))
const features = computed(() => rights.features(shown.value.group_id, shown.value.host_node))
const decision = computed(() => (subject.value && !stale.value ? DECIDES.applet(subject.value, access.value, features.value) : { approve: false, reject: false }))
const decides = computed(() => decision.value.approve || decision.value.reject)
const own = computed(() => ownRequest(shown.value, userInfo.value?.user.user_id ?? null))
const title = computed(() => `${decides.value ? 'Review' : 'Changes to'} ${shown.value.name}`)
const why = computed(() => reviewWhy(shown.value, decision.value, own.value, props.groupName))
const missing = computed(() => approveLine(shown.value, access.value, features.value, decision.value, props.groupName))
const person = (id: string) => names.person?.(id) || truncateMiddle(id, 8, 4)
const pending = computed(() => shown.value.pending)
const sections = computed(() => (diff.value ? diffSections(diff.value, names) : access.value.write === true ? [] : requestSections(shown.value, names)))
const warnings = computed(() => (diff.value ? reviewWarnings(diff.value) : []))

// The reviewer sees what they approve where the host's preview shows that very version.
const settings = shallowRef<AppletSettings | null>(null)
const previewer = computed(() => Boolean(pending.value) && mayPreview(shown.value, userInfo.value?.user.user_id ?? null, access.value, settings.value))
const previewHere = computed(() => previewer.value && pending.value?.version === previewedVersion(shown.value))
const previewWhy = computed(() => (previewer.value && !previewHere.value ? noPreviewWhy(shown.value, pending.value!.version) : null))

async function read() {
  const id = ++generation
  const epoch = sessionEpoch.value
  const asked = props.applet
  subject.value = null
  diff.value = null
  settings.value = null
  readError.value = null
  error.value = null
  stale.value = false
  unconfirmed.value = false
  reading.value = true
  const current = () => id === generation && epoch === sessionEpoch.value
  try {
    const client = await nodeClientReady(asked.host_node, epoch)
    const found = await getApplet(asked.applet_id, client)
    if (!current()) return
    if (!found.pending) {
      emit('decided', 'meantime', found)
      emit('update:open', false)
      return
    }
    subject.value = found
    void getAppletSettings(found.group_id, client).then((answer) => void (current() && (settings.value = answer)), () => undefined)
    void want([found.pending.requested_by], [found.pending.grants.start?.kind === 'workflow' ? found.pending.grants.start.workflow_id : null])
    // The node shows files and packages only to a member who writes; others read the request itself.
    if (rights.access(found.group_id).write !== true) return
    const answer = await getVersionDiff(found.applet_id, found.pending.version, client)
    if (current()) diff.value = answer
  } catch (cause) {
    if (!current()) return
    const refused = appletRefusal(cause)
    if (refused?.kind === 'not_found' && !subject.value) {
      emit('decided', 'meantime', null)
      emit('update:open', false)
      return
    }
    readError.value = refused ? refusalText(refused, 'version') : 'The node that hosts this applet did not answer. What changes is not known right now.'
  } finally {
    if (id === generation) reading.value = false
  }
}
watch(() => props.open, (open) => {
  if (open) void read()
  else generation++
}, { immediate: true })

async function decide(kind: 'approve' | 'reject') {
  const seen = subject.value
  if (!seen?.pending || busy.value) return
  const epoch = sessionEpoch.value
  busy.value = kind
  error.value = null
  try {
    const client = await nodeClientReady(seen.host_node, epoch)
    // Decided, withdrawn or changed elsewhere since it was read: nothing is sent.
    const now = await getApplet(seen.applet_id, client)
    if (epoch !== sessionEpoch.value) return
    if (!samePending(seen.pending, now.pending)) {
      stale.value = true
      return
    }
    const answer = kind === 'approve' ? await approveVersion(now.applet_id, now.pending!.version, now.revision, client) : await changeApplet(now.applet_id, 'reject', now.revision, client)
    if (epoch !== sessionEpoch.value) return
    emit('decided', kind === 'reject' && own.value ? 'withdraw' : kind, answer)
    emit('update:open', false)
  } catch (cause) {
    if (epoch !== sessionEpoch.value) return
    const refused = appletFailure(cause, 'version')
    const kindOf = appletRefusal(cause)?.kind
    if (kindOf === 'stale' || (kindOf === 'conflict' && /nothing waits/.test(appletRefusal(cause)!.detail))) stale.value = true
    else if (refused.unconfirmed) unconfirmed.value = true
    else error.value = refused.text
  } finally {
    busy.value = null
  }
}

// Closing a review whose request no longer waits as it was lets the caller read what waits now.
function close(value: boolean) {
  if (!value && stale.value) emit('decided', 'meantime', null)
  emit('update:open', value)
}

function readAgain() {
  emit('decided', 'decided', null)
  emit('update:open', false)
}
</script>

<template>
  <Dialog :open="open" @update:open="close">
    <DialogContent class="max-w-3xl" data-applet-review>
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><ClipboardCheck class="size-4 shrink-0" aria-hidden="true" />{{ title }}</DialogTitle>
        <DialogDescription>{{ why }}</DialogDescription>
      </DialogHeader>
      <Notice v-if="stale" tone="warning" title="This request was decided or changed in the meantime" data-review-stale>Nothing was sent. Close this to see what waits now.</Notice>
      <Notice v-if="unconfirmed" tone="warning" title="Not confirmed" data-review-unconfirmed>The node did not confirm the decision. Nothing is sent again by itself. Read it again to see where it stands.</Notice>
      <dl v-if="pending" class="grid gap-3 text-sm sm:grid-cols-4">
        <div><dt class="text-xs text-muted-foreground">Kind</dt><dd>Applet version</dd></div>
        <div><dt class="text-xs text-muted-foreground">Asked by</dt><dd>{{ person(pending.requested_by) }}</dd></div>
        <div><dt class="text-xs text-muted-foreground">Asked on</dt><dd>{{ formatDateTime(pending.requested_at) }}</dd></div>
        <div><dt class="text-xs text-muted-foreground">Group</dt><dd>{{ groupName || 'Not stated' }}</dd></div>
      </dl>
      <section class="space-y-2">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="flex flex-1 items-center gap-2 text-sm font-semibold text-foreground"><GitCompare class="size-4" aria-hidden="true" />What changes</h3>
          <Button v-if="previewHere" variant="outline" size="sm" as-child>
            <a :href="previewAddress(shown)" target="_blank" rel="noopener noreferrer" :aria-label="`Preview version ${pending?.version} in a new tab`" data-review-preview><Eye class="h-3.5 w-3.5" /> Preview</a>
          </Button>
        </div>
        <p v-if="previewWhy" class="text-xs text-muted-foreground" data-review-no-preview>{{ previewWhy }}</p>
        <p v-if="reading" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner class="size-3.5" /> Reading the changes</p>
        <Notice v-else-if="readError" tone="error">{{ readError }}</Notice>
        <ChangeList v-else-if="sections.length" :sections="sections" :warnings="warnings" :note="diff ? undefined : 'File and package changes show to members who may write the group\'s data.'" />
      </section>
      <p v-if="missing && !stale" class="text-xs text-muted-foreground" data-review-missing>{{ missing }}</p>
      <Notice v-if="error" tone="error" data-review-error>{{ error }}</Notice>
      <DialogFooter>
        <template v-if="decides && !unconfirmed">
          <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
          <Button v-if="decision.reject" variant="outline" :disabled="busy !== null" @click="decide('reject')"><Spinner v-if="busy === 'reject'" class="size-3.5" /> {{ own ? 'Withdraw' : 'Reject' }}</Button>
          <Button v-if="decision.approve" :disabled="busy !== null || reading || Boolean(readError)" @click="decide('approve')"><Spinner v-if="busy === 'approve'" class="size-3.5" /> Approve</Button>
        </template>
        <Button v-else-if="unconfirmed" @click="readAgain">Read it again</Button>
        <Button v-else variant="outline" @click="close(false)">Close</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
