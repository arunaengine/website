<script setup lang="ts">
// The Applets tab of Compute: the applets of the active group from every node that hosts them,
// ordered by name, with search and state chips ("In use" first). A row opens the applet's workspace;
// Open opens the applet itself. A node that does not answer is named and its applets stay unknown.
import { computed, ref, shallowRef, watch } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import ListShell from '@/components/ui/ListShell.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import KindTile from '@/components/compute/KindTile.vue'
import { useStartNames } from '@/components/compute/starts/names'
import ReviewDialog from '@/components/applets/versions/ReviewDialog.vue'
import { activeGroupId } from '@/composables/useGroupSelection'
import { onPortalEvent, PORTAL_EVENT_DELAY_MS } from '@/composables/usePortalEvents'
import type { Applet } from '@/lib/api/applets'
import { DECIDES, endLine, type ReviewEnd } from '@/lib/approvals/rules'
import { servedAt } from '@/lib/applets/access'
import { appletNote, appletState, DEFAULT_CHIP, inChip, LIST_CHIPS, type ListChip } from '@/lib/applets/states'
import { pauseAsks, PAUSE_TEXT } from '@/lib/applets/outcome'
import { formatCount } from '@/lib/formatCount'
import { truncateMiddle } from '@/lib/utils'
import { mayCreate } from '@/lib/applets/rights'
import { AppWindow, ArrowDown, ArrowUp, CircleCheck, Plus } from '@lucide/vue'
import AppletActions from './AppletActions.vue'
import { useAppletAccess } from './access'
import { useHostedApplets, type ChangeResult, type RowChange } from './hosted'
import { useHosting } from './builder/hosting'

// `heading` false leaves the heading to a page that draws its own, `reviews` offers Review on a
// waiting applet to whoever may decide, and `listed` hands the applets up, null until every host answered.
const props = withDefaults(defineProps<{ refreshRevision?: number; heading?: boolean; reviews?: boolean; groupName?: string }>(), {
  refreshRevision: undefined,
  heading: true,
  reviews: false,
  groupName: '',
})
const emit = defineEmits<{ (e: 'listed', value: { applets: Applet[]; missing: string[] } | null): void }>()

const groupId = computed(() => activeGroupId.value ?? '')
const hosted = useHostedApplets(groupId)
const { access, features } = useAppletAccess()
// "New applet" needs a node that hosts applets for the group and the right to create there.
const hosting = useHosting(groupId)
const canCreate = computed(() => Boolean(groupId.value) && hosting.hosts.value.some((host) => mayCreate(access(groupId.value), features(groupId.value, host.nodeId), host.settings)))
watch(() => (hosted.loaded.value ? { applets: hosted.items.value, missing: hosted.failed.value.map((node) => node.name) } : null), (value) => emit('listed', value), { immediate: true })
const { names, want } = useStartNames()
watch(() => props.refreshRevision, () => void hosted.reload())
// An applet created, released or paused elsewhere, by the assistant or in another tab, shows at once.
onPortalEvent(['applets', 'workbench'], () => void hosted.reload(), { delay: PORTAL_EVENT_DELAY_MS })
watch(hosted.items, (items) => void want(items.map((item) => item.created_by), []))

const text = ref('')
const chip = ref<ListChip>(DEFAULT_CHIP)
const descending = ref(false)
const complete = computed(() => hosted.loaded.value && !hosted.failed.value.length)
const matching = computed(() => {
  const words = text.value.trim().toLowerCase()
  return hosted.items.value.filter((applet) => !words || [applet.name, ...servedAt(applet)].join(' ').toLowerCase().includes(words))
})
// While a host node does not answer, a count would be too low, so the chips show none.
const chipOptions = computed(() => LIST_CHIPS.map((entry) => ({ value: entry.chip, label: entry.label, count: complete.value ? matching.value.filter((applet) => inChip(applet, entry.chip)).length : undefined })))
const filtered = computed(() => matching.value
  .filter((applet) => inChip(applet, chip.value))
  .sort((left, right) => (descending.value ? -1 : 1) * left.name.localeCompare(right.name, 'en', { sensitivity: 'base' })))
const page = ref(1)
const pageSize = ref(10)
watch([chip, text, groupId], () => (page.value = 1))
const shownRows = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const state = computed<'loading' | 'error' | 'empty' | 'ready'>(() => {
  if (!hosted.loaded.value) return 'loading'
  if (!hosted.items.value.length && hosted.failed.value.length) return 'error'
  return hosted.items.value.length ? 'ready' : 'empty'
})
function clearFilters() {
  text.value = ''
  chip.value = DEFAULT_CHIP
}

const workspaceOf = (applet: Applet): RouteLocationRaw => ({ name: 'applet', params: { appletId: applet.applet_id }, query: { node: applet.host_node } })
const person = (id: string) => names.person?.(id) || truncateMiddle(id, 8, 4)
const served = (applet: Applet) => (applet.lifecycle === 'taken_down' ? [] : servedAt(applet))

const said = ref<ChangeResult | null>(null)
const reviewing = ref<Applet | null>(null)
const reviewOpen = ref(false)
function mayReview(applet: Applet): boolean {
  if (!props.reviews || !applet.pending) return false
  const decides = DECIDES.applet(applet, access(applet.group_id), features(applet.group_id, applet.host_node))
  return decides.approve || decides.reject
}
function review(applet: Applet) {
  said.value = null
  reviewing.value = applet
  reviewOpen.value = true
}
function reviewed(outcome: ReviewEnd, name: string) {
  const line = endLine(outcome, name)
  if (line) said.value = { ok: true, text: line.text }
  void hosted.reload()
}
// Pausing an applet that serves visitors asks first; the question shows its own failure.
const pausing = shallowRef<Applet | null>(null)
const pauseError = ref<string | null>(null)
async function changeRow(applet: Applet, what: RowChange) {
  if (hosted.acting.value) return
  const asked = pausing.value === applet
  if (what === 'pause' && pauseAsks(applet) && !asked) {
    pauseError.value = null
    pausing.value = applet
    return
  }
  said.value = null
  const result = await hosted.change(applet, what)
  if (asked && !result.ok) return void (pauseError.value = result.text)
  if (asked) pausing.value = null
  said.value = result
}
</script>

<template>
  <section>
    <SectionHeading v-if="heading" title="Applets" :icon="AppWindow" info="Small pages and forms that a group builds on its data and others use.">
      <template v-if="canCreate" #actions>
        <Button size="sm" as-child><RouterLink :to="{ name: 'applet-new' }" data-applets-new><Plus class="h-3.5 w-3.5" /> New applet</RouterLink></Button>
      </template>
    </SectionHeading>

    <Notice v-if="hosted.failed.value.length && hosted.items.value.length" tone="error" class="mb-3 flex items-center gap-2" data-applets-unread>
      <span class="flex-1">Applets on {{ hosted.failed.value.map((node) => node.name).join(', ') }} could not be read. They are not known right now.</span>
      <Button variant="outline" size="sm" :disabled="hosted.loading.value" @click="hosted.reload">Try again</Button>
    </Notice>
    <Notice v-if="said" :tone="said.ok ? 'success' : 'error'" class="mb-3" role="status" data-applets-said>{{ said.text }}</Notice>

    <Notice v-if="!groupId" tone="info" title="No group chosen">Choose a group to see its applets.</Notice>
    <ListShell
      v-else
      :state="state"
      :error="`Applets on ${hosted.failed.value.map((node) => node.name).join(', ')} could not be read. They are not known right now.`"
      :empty-title="'No applets yet'"
      empty-description="An applet is a small page or form that others can use."
      @retry="hosted.reload"
    >
      <template v-if="canCreate" #empty-actions>
        <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'applet-new' }"><Plus class="h-3.5 w-3.5" /> New applet</RouterLink></Button>
      </template>
      <template #filters>
        <div class="flex flex-wrap items-center gap-2">
          <Input v-model="text" type="search" placeholder="Find an applet" aria-label="Find an applet" class="h-8 w-full max-w-xs text-xs" data-applets-search />
          <FilterChips :model-value="chip" :options="chipOptions" aria-label="Filter applets by state" data-applets-chips @update:model-value="(value: string) => (chip = value as ListChip)" />
        </div>
      </template>
      <EmptyState v-if="!filtered.length" compact class="rounded-none border-0 shadow-none" :title="complete ? 'No applet matches these filters.' : 'No applet that could be read matches these filters.'">
        <Button variant="outline" size="sm" @click="clearFilters">Clear filters</Button>
      </EmptyState>
      <div v-else class="overflow-x-auto">
        <table class="data-table data-table-tall">
          <thead>
            <tr>
              <th class="hidden w-12 pl-5 pr-0 sm:table-cell"><span class="sr-only">Kind</span></th>
              <th class="pl-5" :aria-sort="descending ? 'descending' : 'ascending'">
                <button type="button" class="inline-flex items-center gap-1 hover:text-foreground" :aria-label="`Applet name, ${descending ? 'Z to A' : 'A to Z'}`" @click="descending = !descending">
                  Applet <ArrowDown v-if="descending" class="h-3 w-3" /><ArrowUp v-else class="h-3 w-3" />
                </button>
              </th>
              <th class="hidden sm:table-cell">State</th>
              <th class="hidden md:table-cell">Served at</th>
              <th class="hidden whitespace-nowrap xl:table-cell">Live version</th>
              <th class="hidden 2xl:table-cell">Created by</th>
              <th class="text-right"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="applet in shownRows" :key="applet.applet_id" :data-applet-row="applet.name">
              <td class="hidden w-12 pl-5 pr-0 sm:table-cell"><KindTile :icon="AppWindow" :tone="applet.lifecycle === 'live' || applet.lifecycle === 'waiting_for_approval' ? 'aqua' : 'muted'" label="Applet" /></td>
              <td class="w-full max-w-0 pl-5">
                <RouterLink :to="workspaceOf(applet)" class="line-clamp-2 break-words font-medium text-foreground hover:underline" :title="applet.name">{{ applet.name }}</RouterLink>
                <p v-if="appletNote(applet)" class="mt-1 truncate text-xs text-muted-foreground" :title="appletNote(applet) ?? undefined">{{ appletNote(applet) }}</p>
                <!-- A phone has no room for the State column; the state shows under the name. -->
                <div class="mt-1 sm:hidden">
                  <StatusPill v-if="appletState(applet).tone === 'done'" :state="appletState(applet).label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
                  <StatusPill v-else :state="appletState(applet).label" :tone="appletState(applet).tone" />
                </div>
              </td>
              <td class="hidden whitespace-nowrap sm:table-cell">
                <StatusPill v-if="appletState(applet).tone === 'done'" :state="appletState(applet).label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
                <StatusPill v-else :state="appletState(applet).label" :tone="appletState(applet).tone" />
              </td>
              <td class="hidden whitespace-nowrap font-mono text-xs md:table-cell">
                <p v-for="host in served(applet)" :key="host" :title="host">{{ truncateMiddle(host, 12, 14) }}</p>
                <span v-if="!served(applet).length" class="font-sans text-muted-foreground">Nowhere</span>
              </td>
              <td class="hidden whitespace-nowrap text-[13px] xl:table-cell">{{ applet.live_version !== null && applet.lifecycle !== 'taken_down' ? `Version ${applet.live_version}` : 'None' }}</td>
              <td class="hidden whitespace-nowrap text-[13px] 2xl:table-cell">{{ person(applet.created_by) }}</td>
              <td class="whitespace-nowrap pr-3 text-right sm:pr-4">
                <AppletActions :applet="applet" :access="access(applet.group_id)" :workspace="workspaceOf(applet)" :review="mayReview(applet)" @review="review(applet)" @change="(what: RowChange) => changeRow(applet, what)" @copied="said = { ok: true, text: `The address of ${applet.name} is copied.` }" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <template #footer>
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-muted-foreground">
          <ListPager v-if="filtered.length > 10" class="w-full px-0 py-0" :page="page" :page-size="pageSize" :total="filtered.length" @update:page="(next: number) => (page = next)" @update:page-size="(size: number) => (pageSize = size)" />
          <span v-else data-applets-count>{{ formatCount(filtered.length) }} of {{ complete ? formatCount(hosted.items.value.length) : 'an unknown number of' }} {{ complete && hosted.items.value.length === 1 ? 'applet' : 'applets' }}</span>
        </div>
      </template>
    </ListShell>

    <ConfirmDialog
      :open="Boolean(pausing)"
      :title="`Pause ${pausing?.name ?? 'the applet'}?`"
      :description="PAUSE_TEXT"
      confirm-label="Pause"
      :busy="Boolean(pausing && hosted.acting.value === pausing.applet_id)"
      :error="pauseError"
      @update:open="(open: boolean) => { if (!open) pausing = null }"
      @confirm="pausing && changeRow(pausing, 'pause')"
    />
    <ReviewDialog v-if="reviewing" v-model:open="reviewOpen" :applet="reviewing" :group-name="groupName" @decided="(outcome: ReviewEnd) => reviewed(outcome, reviewing!.name)" />
  </section>
</template>
