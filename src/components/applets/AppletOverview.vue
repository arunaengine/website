<script setup lang="ts">
// The Overview tab: what waits for approval, the facts of the applet, and the grants it was approved
// with. The node counts no use of an applet, so no numbers of use show here.
import { computed, ref, watch, type Component } from 'vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import DetailList, { type Detail } from '@/components/ui/DetailList.vue'
import IconTile from '@/components/ui/IconTile.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { useAppletShow } from '@/components/workbench/windows/applet'
import { useStartNames } from '@/components/compute/starts/names'
import { useAruna } from '@/composables/useAruna'
import { changeApplet, type Applet } from '@/lib/api/applets'
import { DECIDES, endLine, type ReviewEnd } from '@/lib/approvals/rules'
import { ownRequest } from '@/lib/applets/deciding'
import { mayReject, mayRequest } from '@/lib/applets/rights'
import { ACCESS_WORDS, addressOf } from '@/lib/applets/access'
import { grantLines, type GrantLabel } from '@/lib/applets/grants'
import { servingText } from '@/lib/applets/outcome'
import { appletNote, appletState } from '@/lib/applets/states'
import { formatDateTime, truncateMiddle } from '@/lib/utils'
import { Activity, AlignLeft, CalendarDays, ClipboardCheck, Clock, Files, Gauge, Globe, History, Link2, Pencil, Play, Server, ShieldCheck, Undo2, Upload, User, Users } from '@lucide/vue'
import { useWorkspace } from './workspace'
import AppletPage from './AppletPage.vue'
import RequestDialog from './versions/RequestDialog.vue'
import ReviewDialog from './versions/ReviewDialog.vue'

const { applet, access, features, record, said, change } = useWorkspace()
const { names, want } = useStartNames()
watch(applet, (found) => void want([found.created_by, found.pending?.requested_by], [found.grants.start?.kind === 'workflow' ? found.grants.start.workflow_id : null]), { immediate: true })
const person = (id: string) => names.person?.(id) || truncateMiddle(id, 8, 4)

const state = computed(() => appletState(applet.value))
// The waiting version has its own card above, so the line under the state leaves it out.
const note = computed(() => appletNote({ ...applet.value, pending: null }))
const { shown } = useAppletShow(applet, computed(() => applet.value.group_id))
const page = computed(() => (shown.value.kind === 'frame' ? shown.value.address : null))
const domains = computed(() => applet.value.domains.filter((domain) => domain.state === 'active').map((domain) => domain.host))
const about = computed<Detail[]>(() => [
  { key: 'state', label: 'State', value: state.value.label, icon: Activity },
  { label: 'Served now', value: servingText(applet.value), icon: History },
  { label: 'Access', value: ACCESS_WORDS[applet.value.access]?.label ?? 'Not known', icon: applet.value.access === 'public' ? Globe : Users },
  { key: 'node', label: 'Node', value: applet.value.host_node, icon: Server },
  // Its page shows the address above it.
  ...(page.value ? [] : [{ key: 'address', label: 'Address', value: applet.value.host, mono: true, icon: Link2 }]),
  ...(domains.value.length ? [{ label: 'Also served at', value: domains.value.join(', '), mono: true, icon: Link2 }] : []),
  { label: 'Created by', value: person(applet.value.created_by), icon: User },
  { label: 'Created at', value: formatDateTime(applet.value.created_at), icon: CalendarDays },
])

const GRANTS_INFO = 'What the applet may read, start and take in, as its last approval allowed.'
// What it reads, starts and takes in leads with an icon; everything else is a limit.
const GRANT_ICONS: Partial<Record<GrantLabel, Component>> = { Reads: Files, 'Refers to': Link2, Starts: Play, 'Takes in files': Upload }
const granted = computed(() => grantLines(applet.value.grants, names))
const grants = computed<Detail[]>(() => [
  ...granted.value.map(([label, value]) => ({ label, value, icon: GRANT_ICONS[label] ?? Gauge })),
  { label: 'Acts as', value: applet.value.account ? (applet.value.lifecycle === 'live' ? 'Its own account, active' : 'Its own account, inactive while not live') : 'No account of its own', icon: User },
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
        title="Withdraw the request"
        :description="applet.live_version !== null ? `Version ${applet.live_version} keeps serving.` : 'The applet is private again.'"
        confirm-label="Withdraw"
        :busy="record.acting.value === 'withdraw'"
        :error="withdrawError"
        @update:open="(open: boolean) => (withdrawing = open)"
        @confirm="withdraw"
      />
    </section>

    <div class="space-y-6">
      <section>
        <SectionHeading title="About" :icon="AlignLeft" />
        <div class="surface overflow-hidden" :class="page ? 'grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,32rem)_minmax(0,1fr)]' : ''">
          <div v-if="page" class="graph-ground border-border-subtle p-5 max-lg:border-b lg:border-r"><AppletPage :applet="applet" :address="page" /></div>
          <DetailList :items="about" class="p-5" :class="page ? 'content-center xl:px-8' : 'sm:grid-cols-3 xl:grid-cols-4 xl:[&>:nth-child(5)]:col-span-2'">
            <template #state>
              <StatusPill v-if="state.tone === 'done'" :state="state.label" tone="done" />
              <StatusPill v-else :state="state.label" :tone="state.tone" />
              <p v-if="note" class="mt-1 text-xs text-muted-foreground">{{ note }}</p>
            </template>
            <template #address>
              <span class="inline-flex max-w-full items-center gap-1">
                <a :href="addressOf(applet.host)" target="_blank" rel="noopener" class="min-w-0 text-primary [overflow-wrap:anywhere] hover:underline">{{ applet.host }}</a>
                <CopyButton :value="addressOf(applet.host)" label="Copy the address" />
              </span>
            </template>
            <template #node><NodeLabel :node-id="applet.host_node" class="[&_span]:text-sm" /></template>
          </DetailList>
        </div>
      </section>
      <section>
        <div v-if="!granted.length && !applet.account" class="surface flex items-center gap-3 px-5 py-3" data-no-grants>
          <IconTile :icon="ShieldCheck" size="sm" />
          <h2 class="flex items-center gap-1.5 text-sm font-medium text-foreground">Approved grants <InfoHint :label="GRANTS_INFO" name="About Approved grants" /></h2>
          <span class="text-sm text-muted-foreground">None</span>
        </div>
        <template v-else>
          <SectionHeading title="Approved grants" :icon="ShieldCheck" :info="GRANTS_INFO" />
          <div class="surface p-5"><DetailList :items="grants" class="sm:grid-cols-3 xl:grid-cols-4" /></div>
        </template>
      </section>
    </div>
  </div>
</template>
