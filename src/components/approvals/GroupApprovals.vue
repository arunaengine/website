<script setup lang="ts">
// A group's Approvals tab: one list of everything that waits for a decision, with search, a chip per
// kind and the pager. Each row opens the review of its kind; a waiting step leads to its run page.
// Who decides is said once per kind, and a kind that is off, not for this person or unknown says so.
// `?open=<kind>:<id>` (the row's key, such as workflow:<id>) opens that item's review at once.
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { AppWindow, ClipboardCheck, GitBranch, Plug } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import KindTile from '@/components/compute/KindTile.vue'
import { useStartAccess } from '@/components/compute/starts/access'
import PluginReview from '@/components/plugins/PluginReview.vue'
import ReviewDialog from '@/components/applets/versions/ReviewDialog.vue'
import { useAppletAccess } from '@/components/applets/access'
import { usePersonName } from '@/components/plugins/usePlugins'
import type { Applet } from '@/lib/api/applets'
import type { Automation } from '@/lib/api/automations'
import type { InstallView } from '@/lib/api/plugins'
import { endLine, KINDS, offText, openedRow, whoLine, type ApprovalKind, type ApprovalRow, type ReviewEnd } from '@/lib/approvals/rules'
import { mayDecide } from '@/lib/automations/rights'
import { groupPath } from '@/lib/plugins/rules'
import { formatDateTime } from '@/lib/utils'
import ReviewEntry from './ReviewEntry.vue'
import type { Approvals } from './useApprovals'
import { featureAnswer } from '@/composables/aruna/effectiveFeatures'

const props = defineProps<{ approvals: Approvals; groupId: string; groupName: string; realmId: string; groupAdmin: boolean }>()
const { access, features } = useStartAccess()
const personName = usePersonName()
const appletRights = useAppletAccess()

const parts = computed(() => props.approvals.parts.value)
const all = computed(() => props.approvals.rows.value)
const known = computed(() => KINDS.every((kind) => ['ready', 'off', 'refused'].includes(parts.value[kind.key].state)))
const loading = computed(() => KINDS.some((kind) => parts.value[kind.key].state === 'loading') && !all.value.length)
const unknown = computed(() => KINDS.filter((kind) => parts.value[kind.key].state === 'unknown'))
const decides = computed(() => props.groupAdmin || mayDecide(access(props.groupId)))
const who = computed(() => whoLine(props.groupName, [...KINDS], decides.value, appletRights.access(props.groupId).write === true))
const notes = computed(() => KINDS.flatMap((kind) => {
  const part = parts.value[kind.key]
  if (part.state === 'refused') return [`${kind.label} show only to a group admin.`]
  const off = offText(kind, featureAnswer(props.groupId)?.features, props.groupName)
  // The node takes a rejection of an applet version while applets are off, so those rows stay.
  if (kind.key === 'applet' && part.offBy && off) return [`${kind.label} can be rejected, not approved, while ${off}.`]
  if (part.state !== 'off' || !off) return []
  return [`${kind.label} do not show here: ${off}.`]
}))
const asked = computed(() => KINDS.filter((kind) => !['off', 'refused'].includes(parts.value[kind.key].state)))
const emptyText = computed(() => {
  const labels = asked.value.map((kind, index) => (index ? kind.label.toLowerCase() : kind.label))
  const list = labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}` : labels[0] ?? ''
  return list ? `${list} that wait in ${props.groupName} show here.` : ''
})

// ---- Search, a chip per kind and the pages.
const text = ref('')
const chip = ref<ApprovalKind | ''>('')
const page = ref(1)
const size = ref(10)
const single = (kind: ApprovalKind) => KINDS.find((entry) => entry.key === kind)!.single
const asker = (row: ApprovalRow) => (!row.by ? 'Not stated' : 'person' in row.by ? personName(row.by.person) : row.by.text)
const chips = computed(() => [
  { value: '', label: 'All', count: all.value.length },
  ...KINDS.filter((kind) => kind.key === chip.value || all.value.some((row) => row.kind === kind.key)).map((kind) => ({ value: kind.key, label: kind.label, count: all.value.filter((row) => row.kind === kind.key).length })),
])
const hits = computed(() => {
  const words = text.value.trim().toLowerCase()
  return all.value.filter((row) => (!chip.value || row.kind === chip.value) && (!words || [row.name, row.what, asker(row), single(row.kind)].join(' ').toLowerCase().includes(words)))
})
const shownRows = computed(() => (hits.value.length > 10 ? hits.value.slice((page.value - 1) * size.value, page.value * size.value) : hits.value))
watch([text, chip], () => (page.value = 1))
watch(hits, (list) => {
  const last = Math.max(1, Math.ceil(list.length / size.value))
  if (page.value > last) page.value = last
})

// ---- After a review: one line, and the list follows at once.
const said = ref<{ tone: 'success' | 'warning' | 'info'; text: string } | null>(null)
watch(() => props.groupId, () => (said.value = null))
function ended(row: ApprovalRow, outcome: ReviewEnd, answer: Automation | InstallView | Applet | null) {
  // A review that could not confirm its decision asks to read again: no line, only the read.
  const unconfirmed = (row.subject === 'plugin' || row.subject === 'applet') && outcome === 'decided' && !answer
  said.value = (unconfirmed ? null : endLine(outcome, row.name)) ?? said.value
  props.approvals.settle(outcome === 'approve' || outcome === 'reject' || outcome === 'withdraw' ? answer : null)
}

const reviewing = shallowRef<ApprovalRow | null>(null)
const reviewOpen = ref(false)
function clearFilters() {
  text.value = ''
  chip.value = ''
}
function openReview(row: ApprovalRow) {
  said.value = null
  reviewing.value = row
  reviewOpen.value = true
}
const runRoute = (row: ApprovalRow) => (row.subject === 'step' ? { name: 'workflow-start', params: { startId: row.run.firing_id }, query: row.run.holder ? { node: row.run.holder } : {} } : '')
function nameRoute(row: ApprovalRow) {
  if (row.subject === 'workflow') return { name: 'automation-edit', params: { automationId: row.automation.automation_id }, query: { node: row.automation.host_node } }
  if (row.subject === 'step') return runRoute(row)
  if (row.subject === 'applet') return { name: 'applet', params: { appletId: row.applet.applet_id }, query: { node: row.applet.host_node } }
  return { query: { tab: 'plugins' } }
}

// ---- An item named in the address: its review opens once its kind is read, or one line says it no longer waits.
const route = useRoute()
const router = useRouter()
const opening = ref('')
let handled = ''
watch([() => route.query.open, all, parts], async ([asked]) => {
  if (typeof asked !== 'string' || !asked) return void (handled = '')
  if (asked === handled) return
  const row = openedRow(asked, all.value, parts.value)
  if (!row) return
  handled = asked
  // A waiting step is decided on its run page, which takes the place of this address.
  if (typeof row !== 'string' && row.subject === 'step') return void router.replace(runRoute(row))
  const query = { ...route.query }
  delete query.open
  void router.replace({ query })
  if (row === 'gone') said.value = { tone: 'info', text: 'This request no longer waits for approval.' }
  if (typeof row === 'string') return
  clearFilters()
  await nextTick()
  page.value = Math.floor(all.value.indexOf(row) / size.value) + 1
  if (row.subject !== 'workflow') return openReview(row)
  // The row's own Review reads the workflow again and opens; a later mount of the row does not.
  opening.value = row.key
  await nextTick()
  opening.value = ''
}, { immediate: true })
</script>

<template>
  <section class="space-y-4" aria-labelledby="approvals-heading">
    <Notice v-if="said" :tone="said.tone" aria-live="polite" data-approvals-said>{{ said.text }}</Notice>
    <div>
      <SectionHeading id="approvals-heading" title="Waiting for approval" :icon="ClipboardCheck" :info="decides ? who : undefined" class="!mb-0" />
      <!-- A person who does not decide reads here who does; a kind that is off or unknown is always named. -->
      <p v-if="!decides || notes.length" class="mt-1 text-[13px] text-muted-foreground" data-approvals-who>{{ [...(decides ? [] : [who]), ...notes].join(' ') }}</p>
    </div>

    <SectionSkeleton v-if="loading" :lines="4" />
    <div v-else-if="all.length" class="surface overflow-hidden">
      <div class="flex flex-wrap items-center gap-2 border-b border-border-subtle px-4 py-2.5">
        <Input v-model="text" type="search" placeholder="Find a request" aria-label="Find a request" class="h-8 w-full max-w-xs text-xs" />
        <FilterChips v-if="chips.length > 2" v-model="chip" :options="chips" aria-label="Filter by kind" data-approval-chips />
      </div>
      <div class="overflow-x-auto">
        <table class="data-table data-table-tall">
          <thead>
            <tr>
              <th class="hidden w-12 pl-4 pr-0 sm:table-cell">Kind</th>
              <th class="pl-4">Name</th>
              <th class="hidden md:table-cell">Request</th>
              <th class="hidden whitespace-nowrap lg:table-cell">Requested by</th>
              <th class="hidden whitespace-nowrap lg:table-cell">Requested at</th>
              <th class="text-right"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in shownRows" :key="row.key" :data-approval-row="row.name" :data-approval-kind="row.subject">
              <td class="hidden w-12 pl-4 pr-0 sm:table-cell"><KindTile :icon="row.kind === 'plugin' ? Plug : row.kind === 'applet' ? AppWindow : GitBranch" :tone="row.kind === 'plugin' ? 'royal' : row.kind === 'applet' ? 'sky' : 'aqua'" :label="single(row.kind)" /></td>
              <td class="w-full max-w-0 pl-4 md:w-auto md:min-w-48 md:max-w-64">
                <RouterLink :to="nameRoute(row)" class="line-clamp-2 break-words font-medium text-foreground hover:underline" :title="row.name">{{ row.name }}</RouterLink>
                <p class="text-xs text-muted-foreground">{{ single(row.kind) }}</p>
                <p class="mt-1 text-xs text-muted-foreground md:hidden">{{ row.what }}</p>
                <p class="mt-1 text-xs tabular-nums text-muted-foreground lg:hidden">{{ asker(row) }}{{ row.at ? `, ${formatDateTime(row.at)}` : '' }}</p>
              </td>
              <td class="hidden min-w-64 text-[13px] md:table-cell">{{ row.what }}</td>
              <td class="hidden text-xs lg:table-cell">{{ asker(row) }}</td>
              <td class="hidden whitespace-nowrap text-xs tabular-nums lg:table-cell">{{ row.at ? formatDateTime(row.at) : 'Not stated' }}</td>
              <td class="whitespace-nowrap pr-4 text-right">
                <ReviewEntry
                  v-if="row.subject === 'workflow'"
                  :opening="opening === row.key"
                  :automation="row.automation"
                  :access="access(groupId)"
                  :features="features(groupId, row.automation.host_node)"
                  @reviewed="(outcome, answer) => ended(row, outcome, answer)"
                />
                <Button v-else-if="row.subject === 'step'" variant="outline" size="sm" as-child>
                  <RouterLink :to="runRoute(row)">{{ row.decides ? 'Review' : 'Open run' }}</RouterLink>
                </Button>
                <Button v-else variant="outline" size="sm" @click="openReview(row)">{{ row.decides ? 'Review' : 'Show changes' }}</Button>
              </td>
            </tr>
            <tr v-if="!shownRows.length">
              <td colspan="6" class="py-6 text-center text-xs text-muted-foreground">
                <p>Nothing matches.</p>
                <Button variant="outline" size="sm" class="mt-2" data-approvals-clear @click="clearFilters">Clear filters</Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="hits.length > 10" class="border-t border-border-subtle px-4 py-2"><ListPager v-model:page="page" v-model:page-size="size" :total="hits.length" /></div>
    </div>
    <EmptyState v-else-if="known && emptyText" title="Nothing waits for approval" :description="emptyText">
      <template #icon><ClipboardCheck class="size-6" /></template>
    </EmptyState>

    <Notice v-for="kind in unknown" :key="kind.key" tone="warning" class="flex items-center gap-2" data-approvals-unknown>
      <span class="flex-1">{{ kind.label }} that wait for approval are not known here. {{ kind.key !== 'plugin' && parts[kind.key].failed.length ? `${parts[kind.key].failed.join(', ')} did not answer.` : 'The node did not answer.' }}</span>
      <Button variant="outline" size="sm" @click="approvals.reload()">Retry</Button>
    </Notice>

    <PluginReview
      v-if="reviewing?.subject === 'plugin'"
      v-model:open="reviewOpen"
      :install-id="reviewing.install.id"
      :group="groupPath(realmId, groupId)"
      :group-name="groupName"
      :may-decide="reviewing.decides"
      @decided="(outcome, install) => ended(reviewing!, outcome, install)"
    />
    <ReviewDialog
      v-if="reviewing?.subject === 'applet'"
      v-model:open="reviewOpen"
      :applet="reviewing.applet"
      :group-name="groupName"
      @decided="(outcome, applet) => ended(reviewing!, outcome, applet)"
    />
  </section>
</template>
