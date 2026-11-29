<script setup lang="ts">
// The Overview tab: what waits for approval, the facts of the applet, and the grants it was approved
// with. The node counts no use of an applet, so no numbers of use show here.
import { computed, watch } from 'vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import DetailList, { type Detail } from '@/components/ui/DetailList.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { useStartNames } from '@/components/compute/starts/names'
import { ACCESS_WORDS, addressOf } from '@/lib/applets/access'
import { grantLines } from '@/lib/applets/grants'
import { servingText } from '@/lib/applets/outcome'
import { appletNote, appletState } from '@/lib/applets/states'
import { formatDateTime, truncateMiddle } from '@/lib/utils'
import { CircleCheck, Clock, Info, ShieldCheck } from '@lucide/vue'
import { useWorkspace } from './workspace'

const { applet } = useWorkspace()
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
</script>

<template>
  <div class="space-y-6">
    <section v-if="applet.pending" data-applet-waiting>
      <SectionHeading :title="`Version ${applet.pending.version} waits for approval`" :icon="Clock" />
      <div class="surface p-5">
        <DetailList :items="waiting" />
      </div>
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
