<script setup lang="ts">
// The Overview tab: what waits for approval, the facts of the applet, and the grants it was approved
// with. The node counts no use of an applet, so no numbers of use show here.
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import DetailList, { type Detail } from '@/components/ui/DetailList.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { useStartNames } from '@/components/compute/starts/names'
import { useAruna } from '@/composables/useAruna'
import { changeApplet, type Applet } from '@/lib/api/applets'
import { DECIDES, endLine, type ReviewEnd } from '@/lib/approvals/rules'
import { ownRequest } from '@/lib/applets/deciding'
import { mayReject, mayRequest } from '@/lib/applets/rights'
import { ACCESS_WORDS, addressOf } from '@/lib/applets/access'
import { grantLines } from '@/lib/applets/grants'
import { servingText } from '@/lib/applets/outcome'
import { appletNote, appletState } from '@/lib/applets/states'
import { formatDateTime, truncateMiddle } from '@/lib/utils'
import { CircleCheck, ClipboardCheck, Clock, Info, Pencil, ShieldCheck, Undo2 } from '@lucide/vue'
import { useWorkspace } from './workspace'
import RequestDialog from './versions/RequestDialog.vue'
import ReviewDialog from './versions/ReviewDialog.vue'

const { applet, access, features, record, said, change } = useWorkspace()
const { names, want } = useStartNames()
watch(applet, (found) => void want([found.created_by, found.pending?.requested_by], [found.grants.start?.kind === 'workflow' ? found.grants.start.workflow_id : null]), { immediate: true })
const person = (id: string) => names.person?.(id) || truncateMiddle(id, 8, 4)

const state = computed(() => appletState(applet.value))
// The waiting version has its own card above, so the line under the state leaves it out.
const note = computed(() => appletNote({ ...applet.value, pending: null }))
const domains = computed(() => applet.value.domains.filter((domain) => domain.state === 'active').map((domain) => domain.host))
const about = computed<Detail[]>(() => [
  { key: 'state', label: 'State', value: state.value.label },
  { label: 'Served now', value: servingText(applet.value) },
  { label: 'Who can open it', value: ACCESS_WORDS[applet.value.access]?.label ?? 'Not known' },
  { key: 'address', label: 'Address', value: applet.value.host, mono: true },
  ...(domains.value.length ? [{ label: 'Also served at', value: domains.value.join(', '), mono: true }] : []),
  { key: 'node', label: 'Node', value: applet.value.host_node },
  { label: 'Created by', value: person(applet.value.created_by) },
  { label: 'Created at', value: formatDateTime(applet.value.created_at) },
])

const grants = computed<Detail[]>(() => [
  ...grantLines(applet.value.grants, names).map(([label, value]) => ({ label, value })),
  { label: 'Acts as', value: applet.value.account ? (applet.value.lifecycle === 'live' ? 'Its own account, active' : 'Its own account, inactive while not live') : 'No account of its own' },
])

const waiting = computed<Detail[]>(() => {
  const pending = applet.value.pending
  if (!pending) return []
  return [
    { label: 'Requested by', value: person(pending.requested_by) },
    { label: 'Requested at', value: formatDateTime(pending.requested_at) },
    { label: 'Who can open it then', value: ACCESS_WORDS[pending.access]?.label ?? 'Not known' },
    { label: 'Sites that may frame it then', value: pending.origins.length ? pending.origins.join(', ') : 'None' },
    ...grantLines(pending.grants, names).map(([label, value]) => ({ label, value })),
  ]
})

// The person who asked changes or withdraws the request; a person who may decide reviews it.
const { userInfo } = useAruna()
const groupName = computed(() => userInfo.value?.groups.find((group) => group.group_id === applet.value.group_id)?.display_name ?? 'the group')
const mine = computed(() => ownRequest(applet.value, userInfo.value?.user.user_id ?? null))
const decision = computed(() => DECIDES.applet(applet.value, access.value, features.value))
const canChange = computed(() => mine.value && Boolean(record.settings.value?.hosting) && mayRequest(applet.value, access.value, features.value))
const canWithdraw = computed(() => mine.value && mayReject(applet.value, access.value))
const reviewing = ref(false)
const changing = ref(false)
const withdrawing = ref(false)
const withdrawError = ref<string | null>(null)
function reviewed(outcome: ReviewEnd, answer: Applet | null) {
  if (answer && answer.applet_id === applet.value.applet_id) record.applet.value = answer
  const line = endLine(outcome, applet.value.name)
  said.value = line ? { ok: true, text: line.text } : null
  if (!answer || outcome === 'meantime') void record.reload()
}
async function withdraw() {
  withdrawError.value = null
  const result = await change('withdraw', (client, current) => changeApplet(current.applet_id, 'reject', current.revision, client), (next) => `Withdrew the request for ${next.name}.`, 'version', 'dialog')
  if (result.ok) withdrawing.value = false
  else withdrawError.value = result.text
}
</script>

<template>
  <div class="space-y-6">
    <section v-if="applet.pending" data-applet-waiting>
      <SectionHeading :title="`Version ${applet.pending.version} waits for approval`" :icon="Clock">
        <template v-if="canChange || canWithdraw || decision.approve || decision.reject" #actions>
          <Button v-if="canChange" variant="outline" size="sm" data-applet-request-change @click="changing = true"><Pencil class="h-3.5 w-3.5" /> Change the request</Button>
          <Button v-if="canWithdraw" variant="outline" size="sm" data-applet-withdraw @click="withdrawError = null; withdrawing = true"><Undo2 class="h-3.5 w-3.5" /> Withdraw</Button>
          <Button v-if="decision.approve || decision.reject" variant="outline" size="sm" data-applet-review @click="said = null; reviewing = true"><ClipboardCheck class="h-3.5 w-3.5" /> Review</Button>
        </template>
      </SectionHeading>
      <div class="surface p-5">
        <DetailList :items="waiting" />
      </div>
      <ReviewDialog v-model:open="reviewing" :applet="applet" :group-name="groupName" @decided="reviewed" />
      <RequestDialog v-model:open="changing" :version="applet.pending.version" />
      <ConfirmDialog
        :open="withdrawing"
        title="Withdraw the request?"
        :description="applet.live_version !== null ? `Version ${applet.live_version} keeps serving.` : 'The applet is private again.'"
        confirm-label="Withdraw"
        :busy="record.acting.value === 'withdraw'"
        :error="withdrawError"
        @update:open="(open: boolean) => (withdrawing = open)"
        @confirm="withdraw"
      />
    </section>

    <div class="grid gap-6 xl:grid-cols-2">
      <section>
        <SectionHeading title="About" :icon="Info" />
        <div class="surface p-5">
          <DetailList :items="about">
            <template #state>
              <StatusPill v-if="state.tone === 'done'" :state="state.label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
              <StatusPill v-else :state="state.label" :tone="state.tone" />
              <p v-if="note" class="mt-1 text-xs text-muted-foreground">{{ note }}</p>
            </template>
            <template #address>
              <span class="inline-flex max-w-full items-center gap-1">
                <a :href="addressOf(applet.host)" target="_blank" rel="noopener" class="min-w-0 whitespace-nowrap text-primary hover:underline" :title="applet.host">{{ truncateMiddle(applet.host, 14, 18) }}</a>
                <CopyButton :value="addressOf(applet.host)" label="Copy the address" />
              </span>
            </template>
            <template #node><NodeLabel :node-id="applet.host_node" /></template>
          </DetailList>
        </div>
      </section>
      <section>
        <SectionHeading title="Approved grants" :icon="ShieldCheck" info="What the applet may read, start and take in, as its last approval allowed." />
        <div class="surface p-5">
          <p v-if="grants.length === 1" class="mb-3 text-xs text-muted-foreground">It reads, starts and takes in nothing.</p>
          <DetailList :items="grants" />
        </div>
      </section>
    </div>
  </div>
</template>
