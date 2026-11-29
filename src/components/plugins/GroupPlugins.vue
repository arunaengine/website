<script setup lang="ts">
// A group's Plugins tab: the installed plugins with their state and actions for a group admin, and
// the realm's published plugins for everyone. Only an admin of the group may read its installs.
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ClipboardCheck, Lock, Pause, Play, Plug, RotateCcw, Settings2, ShieldCheck, Trash2, ArrowUpCircle, Blocks } from '@lucide/vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import KindTile from '@/components/compute/KindTile.vue'
import ActionMenu, { type MenuAction } from './ActionMenu.vue'
import ChangeDialog, { type ChangeKind } from './ChangeDialog.vue'
import InstallDetail from './InstallDetail.vue'
import InstallDialog from './InstallDialog.vue'
import PluginRegistry from './PluginRegistry.vue'
import PluginReview, { type ReviewOutcome } from './PluginReview.vue'
import RunNowDialog from './RunNowDialog.vue'
import { pluginClient, useLoaded } from './usePlugins'
import { featureAnswer, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { sessionEpoch } from '@/composables/aruna/state'
import { useRouteTab } from '@/composables/useRouteTab'
import type { ApiClientOptions } from '@/lib/api/client'
import { listInstalls, listPlugins, listRuns, pauseInstall, removeInstall, resumeInstall, type InstallView } from '@/lib/api/plugins'
import { byPlugin, compareVersions, groupPath, missingRights } from '@/lib/plugins/rules'
import { INSTALL_STATES, installKey, refusalText, triggerList, uncertain, type InstallKey } from '@/lib/plugins/words'
import { toneVariant } from '@/lib/stateBadge'

const props = defineProps<{ groupId: string; groupName: string; realmId: string; isAdmin: boolean }>()
const route = useRoute()
const router = useRouter()
const group = computed(() => groupPath(props.realmId, props.groupId))

// Off for the group or the node: say so and offer nothing. Unknown is not off; the node decides.
watch(() => props.groupId, (id) => void loadFeatures(id), { immediate: true })
const feature = computed(() => featureAnswer(props.groupId)?.features?.plugins ?? null)
const off = computed(() => {
  const state = feature.value
  if (state?.state !== 'off') return null
  const where = state.reason === 'group' ? `for ${props.groupName}` : state.reason === 'node' ? 'on this node' : 'in this realm'
  return `Plugins are turned off ${where}. Nothing can be installed or changed, and installed plugins run nothing while it is off.`
})

const shown = useRouteTab(['installed', 'published'], 'installed', 'plugins')
const plugins = useLoaded(() => [props.groupId], (_key, client) => listPlugins(client))
const listRound = ref(0)
const installs = useLoaded(() => (props.isAdmin ? [props.groupId, listRound.value] as const : null), ([id], client) => listInstalls(id, client), (key) => key[0])
const reload = () => void listRound.value++

const say = ref<{ tone: 'success' | 'warning' | 'error' | 'info'; text: string; review?: string } | null>(null)
watch(() => props.groupId, () => (say.value = null))

const versions = computed(() => byPlugin(plugins.value.value ?? []))
const newest = (install: InstallView) => versions.value.get(install.plugin)?.[0] ?? null
const newer = (install: InstallView) => {
  const found = newest(install)
  return found && compareVersions(found.version, install.version) > 0 ? found : null
}
const all = computed(() => installs.value.value ?? [])
const installable = computed(() => [...versions.value.keys()].filter((name) => !all.value.some((install) => install.plugin === name)))

// ---- Runs that need attention, per install; unknown where the node that runs it does not answer.
const attention = ref(new Map<string, number | null>())
let countRound = 0
watch(all, async (list) => {
  const mine = ++countRound
  const epoch = sessionEpoch.value
  const client = await pluginClient()
  await Promise.all(list.map(async (install) => {
    let count: number | null = null
    try {
      count = (await listRuns(install.id, client)).filter((run) => run.state === 'needs-attention').length
    } catch {
      count = null
    }
    if (mine === countRound && epoch === sessionEpoch.value) attention.value = new Map(attention.value).set(install.id, count)
  }))
})

// ---- Filter, search and pages; the page stays after an action, so a changed row stays in view.
const text = ref('')
const chip = ref('')
const page = ref(1)
const size = ref(10)
const CHIPS: InstallKey[] = ['active', 'paused', 'waiting', 'attention', 'unavailable', 'preparing', 'removing']
const chips = computed(() => [{ value: '', label: 'All', count: all.value.length }, ...CHIPS.filter((key) => key === chip.value || ['active', 'paused', 'waiting'].includes(key) || all.value.some((install) => installKey(install) === key)).map((key) => ({ value: key, label: INSTALL_STATES[key].label, count: all.value.filter((install) => installKey(install) === key).length }))])
const hits = computed(() => all.value.filter((install) => (!chip.value || installKey(install) === chip.value) && (!text.value || `${install.plugin} ${install.summary.title ?? ''}`.toLowerCase().includes(text.value.trim().toLowerCase()))))
const rows = computed(() => (hits.value.length > 10 ? hits.value.slice((page.value - 1) * size.value, page.value * size.value) : hits.value))
watch([text, chip], () => (page.value = 1))
watch(hits, (list) => {
  const last = Math.max(1, Math.ceil(list.length / size.value))
  if (list.length && page.value > last) page.value = last
})

function line(install: InstallView): string {
  const key = installKey(install)
  if (key === 'waiting') {
    const count = missingRights(install.summary).length || 1
    return `Version ${install.version} asks for ${count} new ${count === 1 ? 'right' : 'rights'}. It runs nothing until a group admin approves it.`
  }
  if (key === 'unavailable') return 'The node that runs it cannot run it right now.'
  if (key === 'paused') return 'Paused by an admin. It starts no runs and refuses incoming hooks.'
  if (key === 'attention') return 'The install stopped before it finished. Resume the install to finish it.'
  const found = newer(install)
  return found ? `Version ${found.version} is published.` : ''
}

/** What a group admin can do with an install in its state; impossible actions stay out. */
function actionsFor(install: InstallView): MenuAction[][] {
  const key = installKey(install)
  const first: MenuAction[] = []
  if (key === 'active' && install.summary.triggers.includes('manual')) first.push({ key: 'run', label: 'Run now', icon: Play })
  if (key === 'waiting') first.push({ key: 'review', label: 'Review the update', icon: ClipboardCheck })
  if (key === 'attention') first.push({ key: 'finish', label: 'Resume the install', icon: RotateCcw })
  if (key === 'active') first.push({ key: 'pause', label: 'Pause', icon: Pause })
  if (key === 'paused') first.push({ key: 'resume', label: 'Resume', icon: Play })
  const change: MenuAction[] = []
  if (key !== 'preparing' && key !== 'removing' && key !== 'attention') {
    if (Object.keys(install.settings ?? {}).length) change.push({ key: 'settings', label: 'Change settings', icon: Settings2 })
    if (key !== 'waiting') change.push({ key: 'rights', label: 'Change rights', icon: ShieldCheck })
    const found = newer(install)
    if (found) change.push({ key: 'update', label: `Update to ${found.version}`, icon: ArrowUpCircle })
  }
  return [first, change, [{ key: 'remove', label: 'Remove', icon: Trash2, danger: true }]]
}

function primaryOf(install: InstallView): MenuAction | null {
  const key = installKey(install)
  const pick = key === 'waiting' ? 'review' : key === 'paused' ? 'resume' : key === 'attention' ? 'finish' : key === 'active' ? 'run' : ''
  return actionsFor(install).flat().find((action) => action.key === pick) ?? null
}

// ---- Dialogs
const installOpen = ref(false)
const addName = ref<string | null>(null)
const resumeOf = ref<InstallView | null>(null)
const detailId = ref('')
const detailOpen = ref(false)
const detailRound = ref(0)
const change = ref<{ kind: ChangeKind; install: InstallView } | null>(null)
const changeOpen = ref(false)
const runOf = ref<InstallView | null>(null)
const runOpen = ref(false)
const reviewId = ref('')
const reviewOpen = ref(false)
const removing = ref<InstallView | null>(null)
const busy = ref(false)

const detail = computed(() => all.value.find((install) => install.id === detailId.value) ?? null)
watch(detailOpen, (open) => {
  const query = { ...route.query }
  if (open) query.install = detailId.value
  else {
    delete query.install
    delete query.pview
  }
  void router.replace({ query })
})
watch(() => [route.query.install, all.value.length] as const, ([id]) => {
  if (typeof id === 'string' && id && all.value.some((install) => install.id === id) && !detailOpen.value) {
    detailId.value = id
    detailOpen.value = true
  }
}, { immediate: true })
watch(() => [route.query.add, plugins.value.value, installs.value.value] as const, ([add]) => {
  if (typeof add !== 'string' || !add || !props.isAdmin || off.value || !installs.value.value || !installable.value.includes(add)) return
  openInstall(add)
  const query = { ...route.query }
  delete query.add
  void router.replace({ query })
}, { immediate: true })

function openInstall(name: string | null = null, resume: InstallView | null = null) {
  addName.value = name
  resumeOf.value = resume
  installOpen.value = true
}

function act(key: string, install: InstallView) {
  const name = install.summary.title || install.plugin
  const keepDetail = key === 'run'
  if (!keepDetail) detailOpen.value = false
  if (key === 'run') {
    runOf.value = install
    runOpen.value = true
  } else if (key === 'review') {
    reviewId.value = install.id
    reviewOpen.value = true
  } else if (key === 'finish') openInstall(install.plugin, install)
  else if (key === 'settings' || key === 'rights' || key === 'update') {
    change.value = { kind: key, install }
    changeOpen.value = true
  } else if (key === 'remove') removing.value = install
  else if (key === 'pause') void lifecycle((client) => pauseInstall(install.id, client), `Paused ${name}. It keeps its account and rights.`, name)
  else if (key === 'resume') void lifecycle((client) => resumeInstall(install.id, client), `Resumed ${name}. Events from the pause are not replayed.`, name)
}

async function lifecycle(send: (client: ApiClientOptions) => Promise<unknown>, done: string, name: string) {
  if (busy.value) return
  busy.value = true
  const epoch = sessionEpoch.value
  try {
    await send(await pluginClient())
    if (epoch === sessionEpoch.value) say.value = { tone: 'success', text: done }
  } catch (cause) {
    if (epoch !== sessionEpoch.value) return
    say.value = uncertain(cause) ? { tone: 'warning', text: `The node did not confirm the change of ${name}. The list shows where it stands now.` } : { tone: 'error', text: refusalText(cause) }
  } finally {
    busy.value = false
    reload()
  }
}

async function remove() {
  const install = removing.value
  if (!install) return
  await lifecycle((client) => removeInstall(install.id, client), `Removed ${install.summary.title || install.plugin}.`, install.summary.title || install.plugin)
  removing.value = null
}

function finished(tone: 'success' | 'warning', textValue: string, waits?: boolean) {
  say.value = { tone, text: textValue, review: waits ? change.value?.install.id : undefined }
  reload()
  detailRound.value++
}

function reviewed(outcome: ReviewOutcome, install: InstallView | null) {
  const name = install?.summary.title || install?.plugin || 'The plugin'
  const again = install?.status === 'paused' ? 'It stays paused, as an admin paused it before.' : 'It runs again.'
  if (outcome === 'approve') say.value = { tone: 'success', text: `Approved ${name}. ${again}` }
  else if (outcome === 'reject') say.value = { tone: 'success', text: `Rejected ${name}. It stays on version ${install?.version}. ${again}` }
  else say.value = { tone: 'warning', text: `${name} no longer waits. Its update was decided in the meantime. The list shows where it stands now.` }
  reload()
}

function openReview(id: string) {
  reviewId.value = id
  reviewOpen.value = true
}
</script>

<template>
  <div class="space-y-4">
    <EmptyState v-if="off" :title="`Plugins are off for ${groupName}`" :description="off">
      <template #icon><Plug class="size-6" /></template>
    </EmptyState>

    <template v-else-if="shown === 'published'">
      <PluginRegistry mode="group" :group-id="groupId" :group-name="groupName" :group="group" :is-admin="isAdmin" :installed="isAdmin ? installs.value.value?.map((install) => install.plugin) ?? null : null" @installed-list="shown = 'installed'" @install="(name) => { shown = 'installed'; openInstall(name) }" />
    </template>

    <EmptyState v-else-if="!isAdmin" title="Only group admins see the plugins of a group" :description="`Ask an admin of ${groupName} to install or change a plugin.`">
      <template #icon><Lock class="size-6" /></template>
      <Button variant="outline" size="sm" @click="shown = 'published'"><Blocks class="size-3.5" /> Published plugins</Button>
    </EmptyState>

    <section v-else aria-labelledby="plugins-installed-heading">
      <Notice v-if="feature?.state === 'unknown' && feature.reason === 'unreadable'" tone="warning" title="Not known whether plugins are on" class="mb-3">The node cannot read the realm settings right now. Changes may be refused.</Notice>
      <Notice v-if="say" :tone="say.tone" class="mb-3" data-say>
        {{ say.text }}
        <Button v-if="say.review" variant="link" size="sm" class="h-auto p-0 text-xs" @click="openReview(say.review)">Review the update</Button>
      </Notice>
      <SectionHeading id="plugins-installed-heading" title="Installed plugins" :icon="Plug" :count="installs.value.value ? String(all.length) : undefined">
        <template #actions>
          <Button variant="outline" size="sm" @click="shown = 'published'"><Blocks class="size-3.5" /> Published plugins</Button>
          <Button v-if="installs.value.value && installable.length" size="sm" @click="openInstall()"><Plug class="size-3.5" /> Install a plugin</Button>
        </template>
      </SectionHeading>

      <SectionSkeleton v-if="installs.state.value === 'loading' && !installs.value.value" :lines="4" />
      <ErrorPanel v-else-if="installs.state.value === 'error'" :message="`The plugins of ${groupName} could not be read. ${installs.error.value} Nothing is known about them right now.`" @retry="installs.reload" />
      <EmptyState v-else-if="!all.length" :title="`No plugins in ${groupName} yet`" description="A plugin acts in the group as its own account, with the rights you grant it." />
      <div v-else class="surface overflow-hidden">
        <div class="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
          <Input v-model="text" type="search" placeholder="Find a plugin" aria-label="Find a plugin" class="h-8 w-full max-w-xs text-xs" />
          <FilterChips v-model="chip" :options="chips" aria-label="Filter by state" />
        </div>
        <div class="overflow-x-auto">
          <table class="data-table data-table-tall">
            <thead>
              <tr>
                <th class="hidden w-12 pl-4 pr-0 sm:table-cell"><span class="sr-only">Kind</span></th>
                <th class="pl-4">Plugin</th>
                <th>State</th>
                <th class="hidden md:table-cell">Version</th>
                <th class="hidden lg:table-cell">Runs on</th>
                <th class="hidden xl:table-cell">Starts</th>
                <th class="hidden whitespace-nowrap text-right sm:table-cell">Runs to check</th>
                <th class="text-right"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="install in rows" :key="install.id" :data-install="install.plugin">
                <td class="hidden w-12 pl-4 pr-0 sm:table-cell"><KindTile :icon="Plug" :tone="install.status === 'paused' ? 'muted' : 'royal'" label="Plugin" /></td>
                <td class="w-full max-w-0 pl-4">
                  <button type="button" class="block max-w-full truncate text-left font-medium text-foreground hover:underline" @click="detailId = install.id; detailOpen = true">{{ install.summary.title || install.plugin }}</button>
                  <p class="text-xs text-muted-foreground" :class="line(install) ? '' : 'truncate font-mono'">{{ line(install) || install.plugin }}</p>
                </td>
                <td class="whitespace-nowrap"><Badge :variant="toneVariant(INSTALL_STATES[installKey(install)].tone)" size="sm">{{ INSTALL_STATES[installKey(install)].label }}</Badge></td>
                <td class="hidden whitespace-nowrap font-mono text-xs md:table-cell">{{ install.version }}</td>
                <td class="hidden whitespace-nowrap text-xs lg:table-cell"><NodeLabel :node-id="install.receiver" size="sm" /></td>
                <td class="hidden min-w-40 text-xs xl:table-cell">{{ triggerList(install.summary.triggers) }}</td>
                <td class="hidden text-right text-xs tabular-nums sm:table-cell">{{ attention.has(install.id) ? (attention.get(install.id) ?? 'Unknown') : '' }}</td>
                <td class="whitespace-nowrap pr-3 text-right"><ActionMenu :name="install.summary.title || install.plugin" :groups="actionsFor(install)" @pick="(key) => act(key, install)" /></td>
              </tr>
              <tr v-if="!rows.length"><td colspan="8" class="py-6 text-center text-xs text-muted-foreground">No plugin matches.</td></tr>
            </tbody>
          </table>
        </div>
        <div v-if="hits.length > 10" class="border-t border-border px-4 py-2"><ListPager v-model:page="page" v-model:page-size="size" :total="hits.length" /></div>
      </div>
    </section>

    <InstallDialog v-model:open="installOpen" :group-id="groupId" :group-name="groupName" :group="group" :plugins="plugins.value.value ?? []" :installed="all.map((install) => install.plugin)" :pick="addName" :resume="resumeOf" @done="finished" />
    <InstallDetail
      v-if="detailId"
      v-model:open="detailOpen"
      :install-id="detailId"
      :group="group"
      :group-name="groupName"
      :line="detail ? line(detail) : ''"
      :actions="detail ? actionsFor(detail) : []"
      :primary="detail ? primaryOf(detail) : null"
      :refresh="detailRound"
      @act="act"
    />
    <ChangeDialog v-if="change" v-model:open="changeOpen" :kind="change.kind" :install="change.install" :newest="newest(change.install)" :group="group" :group-name="groupName" @done="finished" />
    <RunNowDialog v-if="runOf" v-model:open="runOpen" :install="runOf" @done="(tone, value) => { finished(tone, value); }" />
    <PluginReview v-if="reviewId" v-model:open="reviewOpen" :install-id="reviewId" :group="group" :group-name="groupName" :may-decide="isAdmin" @decided="reviewed" />
    <ConfirmDialog
      :open="Boolean(removing)"
      :title="`Remove ${removing?.summary.title || removing?.plugin || 'the plugin'}`"
      description="Removes the install, turns off its account and takes back its rights. Its runs stay readable on the node that ran them. A removed install cannot come back; a new install gets a new ID."
      confirm-label="Remove"
      :busy="busy"
      @update:open="(value: boolean) => !value && (removing = null)"
      @confirm="remove"
    />
  </div>
</template>
