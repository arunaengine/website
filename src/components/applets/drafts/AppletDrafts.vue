<script setup lang="ts">
// The Drafts tab: builds of the source that only the creator and approvers may preview, with the room
// the node leaves, the builder job of each build that runs, and collect, keep and delete. A host node
// that builds nothing says so and offers no build.
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import KindTile from '@/components/compute/KindTile.vue'
import { useStartNames } from '@/components/compute/starts/names'
import { useAruna } from '@/composables/useAruna'
import { localNodeId, nodeApiBase } from '@/composables/s3/endpoints'
import { useJobs } from '@/composables/useJobs'
import type { AppletDraft } from '@/lib/api/applets'
import { draftRights, failureText, JOB_WORDS, roomText } from '@/lib/applets/drafts'
import { DRAFT_NO_PREVIEW } from '@/lib/applets/preview'
import { mayBuild, mayPreview } from '@/lib/applets/rights'
import { draftState } from '@/lib/applets/states'
import { copyToClipboard, formatDateTime, truncateMiddle } from '@/lib/utils'
import { CircleCheck, Copy, Ellipsis, Hammer, PackageCheck, PackageOpen, Trash2 } from '@lucide/vue'
import { useWorkspace } from '../workspace'
import BuildDialog from './BuildDialog.vue'
import BuilderCard from './BuilderCard.vue'
import { useDrafts } from './follow'

const route = useRoute()
const workspace = useWorkspace()
const { applet, access, features, record } = workspace
const list = useDrafts(workspace)
// The Monitor opens the details of the build's system job from the node that hosts the applet.
const { jobsEnabled } = useJobs()
const jobLink = (draft: AppletDraft) => {
  const host = applet.value.host_node
  const local = !host || host === localNodeId()
  if (!jobsEnabled.value || (!local && !nodeApiBase(host))) return null
  return { name: 'compute', query: { tab: 'monitor', job: draft.job_id, build: '1', ...(local ? {} : { node: host }) }, hash: '#monitor-jobs' }
}
const { names, want } = useStartNames()
const person = (id: string) => names.person?.(id) || truncateMiddle(id, 8, 4)

const building = computed(() => record.settings.value?.building ?? null)
// The node builds nothing: known only once its settings are read. Unread settings let the node decide.
const noBuilder = computed(() => record.settingsLoad.value === 'ready' && building.value === null)
watch([() => applet.value.applet_id, () => record.settingsLoad.value], ([, load]) => {
  if (load !== 'loading' && !noBuilder.value) void list.read()
}, { immediate: true })
watch(list.drafts, (found) => void want((found?.drafts ?? []).map((draft) => draft.started_by), []))

const rows = computed(() => [...(list.drafts.value?.drafts ?? [])].sort((a, b) => b.started_at.localeCompare(a.started_at)))
const room = computed(() => list.drafts.value?.remaining ?? null)
const canBuild = computed(() => mayBuild(applet.value, access.value, features.value, record.settings.value, room.value))
const full = computed(() => access.value.write === true && room.value === 0)
// A preview session cannot pick a draft from a new tab, so a ready draft says so instead of Preview.
const { userInfo } = useAruna()
const draftWhy = computed(() => (rows.value.some((draft) => draft.state === 'ready') && mayPreview(applet.value, userInfo.value?.user.user_id ?? null, access.value, record.settings.value) ? DRAFT_NO_PREVIEW : null))
const rights = (draft: AppletDraft) => draftRights(draft, list.jobs.value[draft.job_id], applet.value, access.value, features.value)
const jobText = (draft: AppletDraft) => (draft.state === 'building' ? JOB_WORDS[list.jobs.value[draft.job_id] ?? 'unknown'] : 'Ended')
const busy = (key: string) => record.acting.value === key
const versions = computed(() => ({ query: { ...route.query, tab: 'versions' } }))

const starting = ref(false)
const removing = ref<AppletDraft | null>(null)
const removeError = ref<string | null>(null)
async function confirmRemove() {
  const target = removing.value
  if (!target) return
  removeError.value = null
  const result = await list.remove(target)
  if (result.ok) removing.value = null
  else removeError.value = result.text
}
// A change runs at a time; a second click while one runs sends nothing.
function keep(draft: AppletDraft) {
  if (!record.acting.value) void list.keep(draft)
}
const copied = ref(false)
async function copyJob(draft: AppletDraft) {
  await copyToClipboard(draft.job_id)
  copied.value = true
}
</script>

<template>
  <div class="space-y-6" data-applet-drafts>
    <section>
      <SectionHeading title="Drafts" :icon="Hammer" :count="list.drafts.value ? `${list.drafts.value.drafts.length} of ${list.drafts.value.max}` : undefined">
        <template v-if="canBuild" #actions>
          <Button size="sm" data-applet-build @click="starting = true"><Hammer class="h-3.5 w-3.5" /> Build draft</Button>
        </template>
      </SectionHeading>
      <p v-if="noBuilder" class="text-sm text-muted-foreground" data-applet-no-builder>This node builds no applets. Release the static files of a commit as a version instead.</p>
      <div v-else-if="list.load.value === 'loading'" class="surface p-5"><Spinner label="Reading the drafts" show-label /></div>
      <Notice v-else-if="list.load.value === 'failed'" tone="error" title="The drafts are not known right now" class="flex flex-wrap items-center gap-2" data-applet-drafts-unread>
        <span class="flex-1">{{ list.error.value }}</span>
        <Button variant="outline" size="sm" @click="list.read()">Try again</Button>
      </Notice>
      <template v-else-if="list.drafts.value">
        <div class="mb-3 space-y-2 empty:hidden">
          <Notice v-if="list.error.value" tone="warning" class="flex flex-wrap items-center gap-2">
            <span class="flex-1">The drafts could not be read again: {{ list.error.value }} What shows is the last answer.</span>
            <Button variant="outline" size="sm" @click="list.read()">Try again</Button>
          </Notice>
          <Notice v-if="full" tone="warning">No room for another draft. This applet keeps at most {{ list.drafts.value.max }} drafts. Delete one or keep it as a private version.</Notice>
          <p v-if="list.kept.value !== null" class="text-sm"><RouterLink :to="versions" class="text-primary hover:underline" data-applet-kept>Ask for approval of version {{ list.kept.value }} on the Versions tab</RouterLink></p>
          <Notice v-if="copied" tone="success" role="status">The job ID is copied.</Notice>
        </div>
        <div class="surface overflow-hidden">
          <EmptyState v-if="!rows.length" compact class="rounded-none border-0 shadow-none" title="No drafts" :description="`A draft is a build of a commit. Keep it to make a private version, else it goes away after ${list.drafts.value.ttl_hours}\u00a0hours.`" />
          <div v-else class="overflow-x-auto">
            <table class="data-table data-table-tall">
              <thead>
                <tr>
                  <th class="hidden w-12 pl-5 pr-0 sm:table-cell"><span class="sr-only">Kind</span></th>
                  <th class="pl-5">Started</th>
                  <th>State</th>
                  <th class="hidden md:table-cell">Builder job</th>
                  <th class="hidden lg:table-cell">Commit</th>
                  <th class="hidden xl:table-cell">Started by</th>
                  <th class="hidden xl:table-cell">Expires</th>
                  <th class="text-right"><span class="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="draft in rows" :key="draft.build_id" :data-applet-draft="draft.state">
                  <td class="hidden w-12 pl-5 pr-0 sm:table-cell"><KindTile :icon="Hammer" :tone="draft.state === 'failed' ? 'muted' : 'royal'" label="Draft" /></td>
                  <td class="pl-5 text-[13px] sm:whitespace-nowrap">{{ formatDateTime(draft.started_at) }}</td>
                  <td class="max-w-0 min-w-[8rem] sm:min-w-[10rem]">
                    <StatusPill v-if="draftState(draft).tone === 'done'" :state="draftState(draft).label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
                    <StatusPill v-else :state="draftState(draft).label" :tone="draftState(draft).tone" />
                    <p v-if="draft.state === 'failed'" class="mt-1 text-xs text-muted-foreground" data-applet-draft-reason>
                      {{ failureText(draft.reason, Boolean(jobLink(draft))) }}
                      <RouterLink v-if="jobLink(draft)" :to="jobLink(draft)!" class="text-primary hover:underline" data-applet-draft-job-link>Show the build job</RouterLink>
                    </p>
                  </td>
                  <td class="hidden whitespace-nowrap text-[13px] md:table-cell" data-applet-draft-job>{{ jobText(draft) }}</td>
                  <td class="hidden whitespace-nowrap font-mono text-xs lg:table-cell" :title="draft.commit">{{ truncateMiddle(draft.commit, 7, 4) }}</td>
                  <td class="hidden whitespace-nowrap text-[13px] xl:table-cell">{{ person(draft.started_by) }}</td>
                  <td class="hidden whitespace-nowrap text-[13px] xl:table-cell">{{ formatDateTime(draft.expires_at) }}</td>
                  <td class="whitespace-nowrap pr-3 text-right sm:pr-4">
                    <div class="inline-flex items-center gap-1.5">
                      <!-- A phone shows the icon alone, so the row keeps its menu in view. -->
                      <Button v-if="rights(draft).collect" variant="outline" size="sm" aria-label="Collect" :disabled="busy(`collect:${draft.build_id}`)" data-applet-draft-collect @click="list.collect(draft)">
                        <Spinner v-if="busy(`collect:${draft.build_id}`)" label="Collecting" class="text-current" /><PackageOpen v-else class="h-3.5 w-3.5" /><span class="hidden sm:inline">Collect</span>
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger as-child>
                          <Button variant="outline" size="icon" class="h-8 w-8" :title="`More for the draft of ${formatDateTime(draft.started_at)}`" :aria-label="`More for the draft of ${formatDateTime(draft.started_at)}`" data-applet-draft-menu><Ellipsis class="size-3.5" /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem v-if="rights(draft).keep" data-applet-draft-keep @click="keep(draft)"><PackageCheck class="h-3.5 w-3.5" /> Keep as private version</DropdownMenuItem>
                          <DropdownMenuItem @click="copyJob(draft)"><Copy class="h-3.5 w-3.5" /> Copy the job ID</DropdownMenuItem>
                          <template v-if="rights(draft).remove">
                            <DropdownMenuSeparator />
                            <DropdownMenuItem class="text-destructive focus:text-destructive" data-applet-draft-delete @click="removeError = null; removing = draft"><Trash2 class="h-3.5 w-3.5" /> Delete the draft</DropdownMenuItem>
                          </template>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <p class="mt-2 text-xs text-muted-foreground">{{ roomText(list.drafts.value, canBuild) }}</p>
        <p v-if="draftWhy" class="mt-1 text-xs text-muted-foreground" data-drafts-no-preview>{{ draftWhy }}</p>
      </template>
    </section>
    <BuilderCard v-if="building" :building="building" />

    <BuildDialog v-model:open="starting" :busy="busy('build')" :start="list.build" />
    <ConfirmDialog
      :open="Boolean(removing)"
      title="Delete the draft?"
      :description="removing?.state === 'building' ? 'This frees its room. A running build is not canceled here; its job keeps running.' : 'Its files go away and its room is free.'"
      confirm-label="Delete"
      :busy="Boolean(removing && busy(`delete:${removing.build_id}`))"
      :error="removeError"
      @update:open="(open: boolean) => { if (!open) removing = null }"
      @confirm="confirmRemove"
    />
  </div>
</template>
