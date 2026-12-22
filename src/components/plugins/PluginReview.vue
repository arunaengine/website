<script setup lang="ts">
// The review of a plugin update that waits for approval, in the one pattern of every request. A
// group admin approves with the grants route; Reject moves the install back to the newest earlier
// version that runs with the rights it holds (the node has no reject route and keeps no note).
import { computed, ref, watch } from 'vue'
import { ChevronDown, ClipboardCheck, GitCompareArrows } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DetailList from '@/components/ui/DetailList.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import SummaryView from './SummaryView.vue'
import { pluginClient, usePersonName } from './usePlugins'
import { sessionEpoch } from '@/composables/aruna/state'
import { ApiError } from '@/lib/api/client'
import { getInstall, listPlugins, previewInstall, putGrants, putVersion, type InstallSummary, type InstallView, type PluginView } from '@/lib/api/plugins'
import { approvalGrants, compareVersions, missingRights, summaryChanges, waitsForApproval } from '@/lib/plugins/rules'
import { changeHeading, changeText, refusalText, rightWord, uncertain } from '@/lib/plugins/words'
import { formatDateTime } from '@/lib/utils'

export type ReviewOutcome = 'approve' | 'reject' | 'decided'

const props = defineProps<{
  open: boolean
  installId: string
  groupName: string
  /** The group's policy path, `/<realm>/g/<group>`. */
  group: string
  /** Whether the viewer may decide: an admin of the install's group, as install_changes.rs checks. */
  mayDecide: boolean
}>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'decided', outcome: ReviewOutcome, install: InstallView | null): void }>()
const personName = usePersonName()

const install = ref<InstallView | null>(null)
const back = ref<{ plugin: PluginView; summary: InstallSummary } | null>(null)
const state = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref('')
const stale = ref(false)
const busy = ref<'approve' | 'reject' | null>(null)
const unconfirmed = ref(false)
let round = 0

watch(() => [props.open, props.installId], () => void (props.open && load()), { immediate: true })

async function load() {
  const mine = ++round
  const epoch = sessionEpoch.value
  const current = () => mine === round && epoch === sessionEpoch.value
  state.value = 'loading'
  install.value = null
  back.value = null
  stale.value = false
  unconfirmed.value = false
  error.value = ''
  try {
    const client = await pluginClient()
    const found = await getInstall(props.installId, client)
    if (!current()) return
    if (!waitsForApproval(found)) {
      emit('decided', 'decided', found)
      emit('update:open', false)
      return
    }
    install.value = found
    if (props.mayDecide) back.value = await earlier(found, client, current)
    if (current()) state.value = 'ready'
  } catch (cause) {
    if (!current()) return
    error.value = refusalText(cause)
    state.value = 'error'
  }
}

/** The newest earlier version whose rights the install holds already, asked of the node by preview. */
async function earlier(found: InstallView, client: Awaited<ReturnType<typeof pluginClient>>, current: () => boolean) {
  const held = new Set(found.summary.permissions.filter((line) => line.granted.length).map((line) => line.permission))
  const older = (await listPlugins(client, found.plugin)).filter((entry) => entry.name === found.plugin && compareVersions(entry.version, found.version) < 0).sort((a, b) => compareVersions(b.version, a.version))
  const bound = Object.fromEntries(found.summary.secrets.map((line) => [line.slot, line.secret]))
  for (const plugin of older) {
    if (!current()) return null
    try {
      const summary = await previewInstall(found.plugin, { group: found.group, version: plugin.digest, settings: found.settings ?? {}, secrets: bound }, client)
      if (summary.permissions.every((line) => held.has(line.permission))) return { plugin, summary }
    } catch {
      // A version the node refuses for this group cannot be the one to move back to.
    }
  }
  return null
}

const name = computed(() => install.value?.summary.title || install.value?.plugin || 'the plugin')
const missing = computed(() => (install.value ? missingRights(install.value.summary) : []))
const changes = computed(() => (install.value && back.value ? summaryChanges(back.value.summary, install.value.summary) : []))
const after = computed<InstallSummary | null>(() => {
  const summary = install.value?.summary
  if (!summary) return null
  return { ...summary, permissions: summary.permissions.map((line) => (line.granted.length ? line : { ...line, granted: [`${props.group}/**`] })) }
})
const facts = computed(() => {
  const found = install.value
  if (!found) return []
  return [
    { label: 'Kind', value: `Plugin update to ${found.version}` },
    { label: 'Asked by', value: found.requested_by ? personName(found.requested_by) : 'Not stated' },
    { label: 'Asked on', value: found.requested_at ? formatDateTime(found.requested_at) : 'Not stated' },
    { label: 'Group', value: props.groupName },
  ]
})
const why = computed(() => {
  const found = install.value
  if (!found) return ''
  const asks = `Version ${found.version} asks for ${missing.value.length === 1 ? 'a new right' : 'new rights'}, so it runs nothing until a group admin approves it.`
  if (!props.mayDecide) return `${asks} A group admin of ${props.groupName} decides.`
  return back.value ? `${asks} Reject moves it back to version ${back.value.plugin.version}. The node keeps no note with a rejection.` : `${asks} No earlier version runs with the rights it holds, so it can only be approved or removed.`
})

/** A decision reads the install again and stops when it no longer waits as it did. */
async function still(client: Awaited<ReturnType<typeof pluginClient>>): Promise<boolean> {
  const seen = install.value!
  const now = await getInstall(seen.id, client)
  const same = waitsForApproval(now) && now.version === seen.version && now.revision === seen.revision
  if (!same) stale.value = true
  return same
}

async function decide(kind: 'approve' | 'reject') {
  const seen = install.value
  if (!seen || busy.value) return
  busy.value = kind
  error.value = ''
  const epoch = sessionEpoch.value
  try {
    const client = await pluginClient()
    if (!(await still(client)) || epoch !== sessionEpoch.value) return
    const done = kind === 'approve' ? await putGrants(seen.id, approvalGrants(seen.summary), client, seen.revision) : (await putVersion(seen.id, back.value!.plugin.digest, null, client, seen.revision)).install
    if (epoch !== sessionEpoch.value) return
    emit('decided', kind, done)
    emit('update:open', false)
  } catch (cause) {
    if (epoch !== sessionEpoch.value) return
    // 409: the install moved to another revision after the last read, so this decision is stale.
    if (cause instanceof ApiError && cause.status === 409) await changedMeanwhile(epoch)
    else if (uncertain(cause)) unconfirmed.value = true
    else error.value = refusalText(cause)
  } finally {
    busy.value = null
  }
}

async function changedMeanwhile(epoch: number) {
  try {
    await still(await pluginClient())
  } catch {
    // The warning below says enough when the install cannot be read again.
  }
  if (epoch === sessionEpoch.value) stale.value = true
}

function readAgain() {
  emit('decided', 'decided', null)
  emit('update:open', false)
}
</script>

<template>
  <DetailDialog :open="open" fit content-class="max-w-3xl" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <h2 class="flex items-center gap-2 text-base font-semibold text-foreground"><ClipboardCheck class="size-4 text-muted-foreground" aria-hidden="true" />{{ mayDecide && !stale ? 'Review' : 'Changes to' }} {{ name }}</h2>
      <p v-if="why && !stale" class="mt-0.5 text-xs text-muted-foreground">{{ why }}</p>
      <p v-else class="sr-only">A plugin update that asks for new rights and waits for a decision.</p>
    </template>
    <SectionSkeleton v-if="state === 'loading'" :lines="4" :header="false" />
    <Notice v-else-if="state === 'error'" tone="error">{{ error }}</Notice>
    <div v-else-if="install" class="space-y-5 text-sm">
      <Notice v-if="stale" tone="warning" title="This update was decided in the meantime">Nothing changed. Close this to see where it stands now.</Notice>
      <Notice v-if="unconfirmed" tone="warning" title="Not confirmed">The node did not confirm the decision. Nothing is sent again by itself; read the list to see where it stands.</Notice>
      <Notice v-if="error" tone="error">{{ error }}</Notice>
      <DetailList :items="facts" class="lg:grid-cols-4" />
      <section class="space-y-2" aria-label="What changes">
        <h3 class="flex items-center gap-1.5 text-sm font-semibold text-foreground"><GitCompareArrows class="size-4 text-muted-foreground" aria-hidden="true" />What changes{{ back ? ` from version ${back.plugin.version}` : '' }}</h3>
        <div v-if="back" class="grid gap-x-6 gap-y-4 md:grid-cols-2">
          <section v-for="group in changes" :key="group.key" :aria-label="changeHeading(group.key)">
            <h4 class="text-[13px] font-semibold text-foreground">{{ changeHeading(group.key) }}</h4>
            <ul class="mt-1.5 space-y-1.5 text-[13px]">
              <li v-for="(change, index) in group.items" :key="index" class="break-words">{{ changeText(group.key, change, groupName) }}</li>
            </ul>
          </section>
          <p v-if="!changes.length" class="text-xs text-muted-foreground">Nothing it may do or reach changes.</p>
        </div>
        <ul v-else class="space-y-1.5 text-[13px]">
          <li v-for="permission in missing" :key="permission">{{ rightWord(permission) }}: required, on all of {{ groupName }}.</li>
        </ul>
      </section>
      <details v-if="after" class="group/after">
        <summary class="flex cursor-pointer list-none items-center gap-3 text-sm font-medium text-foreground"><span class="flex-1">Everything it may do after the approval</span><ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform group-open/after:rotate-180" aria-hidden="true" /></summary>
        <div class="mt-3"><SummaryView :summary="after" :group="group" :group-name="groupName" /></div>
      </details>
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <template v-if="mayDecide && !stale && !unconfirmed && state === 'ready'">
          <Button variant="outline" size="sm" @click="emit('update:open', false)">Cancel</Button>
          <Button v-if="back" variant="outline" size="sm" :disabled="Boolean(busy)" @click="decide('reject')"><Spinner v-if="busy === 'reject'" class="size-3.5" /> Reject</Button>
          <Button size="sm" :disabled="Boolean(busy)" @click="decide('approve')"><Spinner v-if="busy === 'approve'" class="size-3.5" /> Approve</Button>
        </template>
        <Button v-else-if="unconfirmed" size="sm" @click="readAgain">Read again</Button>
        <Button v-else variant="outline" size="sm" @click="emit('update:open', false)">Close</Button>
      </div>
    </template>
  </DetailDialog>
</template>
