<script setup lang="ts">
// Repository links of one dataset: their state, the last pushed record and the
// actions a writer may take. Removing a link leaves the repository records.
// Without links the section stays out of sight; publishing starts from the page actions.
import { computed, onUnmounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import ExternalLink from '@/components/ui/ExternalLink.vue'
import Input from '@/components/ui/Input.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Switch from '@/components/ui/Switch.vue'
import RequirementFindings from './RequirementFindings.vue'
import { isUnsupportedEndpoint, useAruna } from '@/composables/useAruna'
import { useGroupRights, useRepositoryKinds } from '@/composables/useRepository'
import {
  ApiError,
  acceptRemoteLink,
  deleteRepositoryLink,
  listRepositoryLinks,
  patchRepositoryLink,
  publishRepositoryLink,
  pullRepositoryLink,
  pushRepositoryLink,
  rotateLinkToken,
  type RepositoryCapabilities,
  type RepositoryLink,
  type TransferJobResponse,
} from '@/lib/api'
import {
  failureText,
  identifierName,
  identifierUrl,
  isPullLink,
  linkBusy,
  linkRights,
  linkStatus,
  managedHere,
  remoteState,
  repositoryError,
  reviewText,
} from '@/lib/repository'
import { getJob, isTerminalJobState, type JobState } from '@/lib/jobs'
import { follow, POLL_ACTIVE_MS, POLL_SLOW_MS } from '@/lib/poll'
import { errorMessage, relativeTime } from '@/lib/utils'
import { BookMarked, Plus } from '@lucide/vue'

const props = defineProps<{ documentId: string; groupId: string; canWrite: boolean }>()
// settled: a push, publish or pull finished, so identifiers may have changed.
// links: the current list, or null while unknown.
const emit = defineEmits<{
  (e: 'publish'): void
  (e: 'settled'): void
  (e: 'links', links: RepositoryLink[] | null): void
}>()

const { apiBaseUrl, authToken, sessionEpoch } = useAruna()
const { userId, adminOf, writesMeta } = useGroupRights(() => props.groupId)
const { kindOf } = useRepositoryKinds()
function client() {
  return { baseUrl: apiBaseUrl.value, token: authToken.value }
}

// A link belongs to the group that created it, which may not be the dataset's group, and Aruna asks
// for WRITE on that group's metadata.
function rights(link: RepositoryLink) {
  const allowed = linkRights(link, userId.value, adminOf(link.group_id))
  return writesMeta(link.group_id) ? allowed : { owner: false, manage: false }
}

// An action the link's repository kind does not offer stays hidden, also while unknown.
function can(link: RepositoryLink, capability: Exclude<keyof RepositoryCapabilities, 'identifier_kind'>): boolean {
  return Boolean(kindOf(link.kind)?.capabilities[capability])
}

// Only the node that owns a link can act on it or show its jobs.
function here(link: RepositoryLink): boolean {
  const origin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin
  return managedHere(link.owner_node_url, apiBaseUrl.value, origin)
}

const links = ref<RepositoryLink[] | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)
const hidden = ref(false)

// Per-link action state; the token draft lives only here and only while open.
const busyId = ref<string | null>(null)
const actionError = ref<Record<string, string>>({})
const startedJob = ref<Record<string, TransferJobResponse>>({})
// Last known state of each started job; missing means not read yet.
const jobState = ref<Record<string, JobState>>({})
const confirming = ref<{ id: string; action: 'publish' | 'remove' } | null>(null)
const tokenFor = ref<string | null>(null)
const tokenDraft = ref('')

// Every answer is bound to the document, the session and the latest request.
let generation = 0
function scope() {
  const current = ++generation
  const epoch = sessionEpoch.value
  const documentId = props.documentId
  return () => current === generation && epoch === sessionEpoch.value && documentId === props.documentId
}

async function load(silent = false) {
  const current = scope()
  if (!silent) loading.value = true
  try {
    const list = await listRepositoryLinks(props.documentId, client())
    if (!current()) return
    loadError.value = null
    if (settledSince(links.value, list)) emit('settled')
    links.value = list
  } catch (err) {
    // A failed poll keeps the shown list; the next tick tries again.
    if (!current() || silent) return
    links.value = null
    const refused = err instanceof ApiError && err.status === 403
    if (refused || isUnsupportedEndpoint(err)) hidden.value = true
    else loadError.value = errorMessage(err)
  } finally {
    if (current()) loading.value = false
  }
}

watch(
  [() => props.documentId, sessionEpoch],
  () => {
    links.value = null
    hidden.value = false
    loadError.value = null
    resetActions()
    void load()
  },
  { immediate: true },
)

defineExpose({ reload: () => load() })
watch(links, (list) => emit('links', list))

// A link that stopped waiting or changed its published record ends a run.
function settledSince(before: RepositoryLink[] | null, after: RepositoryLink[]): boolean {
  return (before ?? []).some((old) => {
    const now = after.find((entry) => entry.link_id === old.link_id)
    if (!now) return false
    return (old.pending && !now.pending) || old.remote.identifier !== now.remote.identifier || old.remote.published !== now.remote.published
  })
}

function jobRunning(linkId: string): boolean {
  const job = startedJob.value[linkId]
  if (!job) return false
  const state = jobState.value[linkId]
  return !state || !isTerminalJobState(state)
}

const running = computed(
  () => (links.value ?? []).some((link) => link.pending) || Object.keys(startedJob.value).some(jobRunning),
)
const needsPoll = computed(() => running.value || (links.value ?? []).some(linkBusy))

async function poll() {
  const epoch = sessionEpoch.value
  let finished = false
  for (const [linkId, job] of Object.entries(startedJob.value)) {
    if (!jobRunning(linkId)) continue
    try {
      const answer = await getJob(job.job_id, client())
      if (epoch !== sessionEpoch.value || !startedJob.value[linkId]) return
      jobState.value = { ...jobState.value, [linkId]: answer.state }
      finished ||= isTerminalJobState(answer.state)
    } catch (err) {
      // A job that is gone stops being followed; other errors retry next tick.
      if (err instanceof ApiError && err.status === 404) jobState.value = { ...jobState.value, [linkId]: 'failed' }
    }
  }
  if (finished) emit('settled')
  await load(true)
}

// A community review takes days, so waiting only for one polls slowly.
const stopPoll = follow(poll, () => (running.value ? POLL_ACTIVE_MS : POLL_SLOW_MS), () => !needsPoll.value)
onUnmounted(stopPoll)

function resetActions() {
  busyId.value = null
  actionError.value = {}
  startedJob.value = {}
  jobState.value = {}
  confirming.value = null
  closeToken()
}

function closeToken() {
  tokenFor.value = null
  tokenDraft.value = ''
}

async function act(link: RepositoryLink, work: () => Promise<TransferJobResponse | RepositoryLink | void>) {
  if (busyId.value) return
  const epoch = sessionEpoch.value
  const documentId = props.documentId
  busyId.value = link.link_id
  confirming.value = null
  const errors = { ...actionError.value }
  delete errors[link.link_id]
  actionError.value = errors
  try {
    const job = await work()
    if (epoch !== sessionEpoch.value || documentId !== props.documentId) return
    if (job && 'job_id' in job) {
      startedJob.value = { ...startedJob.value, [link.link_id]: job }
      const states = { ...jobState.value }
      delete states[link.link_id]
      jobState.value = states
    }
    await load()
  } catch (err) {
    if (epoch === sessionEpoch.value && documentId === props.documentId) {
      actionError.value = { ...actionError.value, [link.link_id]: repositoryError(err) }
    }
  } finally {
    busyId.value = null
  }
}

const push = (link: RepositoryLink) => act(link, () => pushRepositoryLink(props.documentId, link.link_id, client()))
const publish = (link: RepositoryLink) => act(link, () => publishRepositoryLink(props.documentId, link.link_id, client()))
const pull = (link: RepositoryLink) => act(link, () => pullRepositoryLink(props.documentId, link.link_id, client()))
const acceptRemote = (link: RepositoryLink) => act(link, () => acceptRemoteLink(props.documentId, link.link_id, client()))
const setAutoUpdate = (link: RepositoryLink, value: boolean) =>
  act(link, () => patchRepositoryLink(props.documentId, link.link_id, { auto_update: value }, client()))
// A paused or failed link is stopped; resuming enables it again.
function stopped(link: RepositoryLink): boolean {
  return link.status === 'paused' || link.status === 'failed'
}
const togglePause = (link: RepositoryLink) =>
  act(link, async () => {
    await patchRepositoryLink(props.documentId, link.link_id, { paused: !stopped(link) }, client())
  })
const remove = (link: RepositoryLink) =>
  act(link, async () => {
    await deleteRepositoryLink(props.documentId, link.link_id, client())
  })

function saveToken(link: RepositoryLink) {
  const token = tokenDraft.value.trim()
  closeToken()
  if (!token) return
  void act(link, () => rotateLinkToken(props.documentId, link.link_id, token, client()))
}

function openToken(link: RepositoryLink) {
  tokenDraft.value = ''
  tokenFor.value = link.link_id
}

const ordered = computed(() => links.value ?? [])

// Publishing while a push still runs would be refused, so it waits.
function canPublish(link: RepositoryLink): boolean {
  return Boolean(link.remote.draft_id) && !link.pending && !jobRunning(link.link_id) && link.remote.review !== 'pending'
}

function reasonTone(link: RepositoryLink): string {
  return link.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'
}
</script>

<template>
  <section v-if="!hidden && (loadError || links?.length)" class="surface overflow-hidden">
    <header class="flex items-center justify-between gap-2 border-b border-border-subtle px-5 py-3.5">
      <div class="flex items-center gap-2 text-sm font-medium text-foreground">
        <BookMarked class="h-4 w-4 text-primary" /> Repositories
      </div>
      <RefreshButton :busy="loading" sr-label="Reload repository links" @click="load" />
    </header>

    <div class="p-5">
      <Skeleton v-if="loading && !links" class="h-16" />
      <ErrorPanel v-else-if="loadError" :message="loadError" @retry="load" />
      <ul v-else-if="links" class="space-y-4">
        <li v-for="link in ordered" :key="link.link_id" class="space-y-2 rounded-md border border-border p-3">
          <div class="flex flex-wrap items-center gap-2">
            <span class="min-w-0 truncate font-mono text-xs text-foreground">{{ link.endpoint }}</span>
            <Badge state size="sm" :variant="linkStatus(link).variant">{{ linkStatus(link).label }}</Badge>
            <span v-if="isPullLink(link)" class="text-xs font-normal text-muted-foreground">Imports updates</span>
            <Badge state v-if="link.pending" size="sm" variant="sky">{{ isPullLink(link) ? 'Update running' : 'Push waiting' }}</Badge>
            <Badge state v-if="!isPullLink(link)" size="sm" :variant="remoteState(link.remote).variant">
              {{ remoteState(link.remote).label }}
            </Badge>
            <Badge v-if="can(link, 'review') && reviewText(link.remote.review)" size="sm" :variant="link.remote.review === 'declined' ? 'destructive' : 'outline'">
              {{ reviewText(link.remote.review) }}
            </Badge>
            <span v-if="!isPullLink(link) && link.auto_publish" class="text-xs font-normal text-muted-foreground">Publishes automatically</span>
            <span v-if="isPullLink(link) && link.auto_update" class="text-xs font-normal text-muted-foreground">Updates automatically</span>
          </div>
          <p v-if="link.reason || link.status === 'failed'" class="text-xs" :class="reasonTone(link)">{{ failureText(link.reason, isPullLink(link)) }}</p>
          <RequirementFindings v-if="link.reason === 'requirements_unmet' && link.findings?.length" :findings="link.findings" />
          <p v-if="link.warning" class="text-xs text-status-warn">{{ link.warning }}</p>

          <dl class="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
            <dt class="text-muted-foreground">{{ identifierName(link.identifier_kind, true) }}</dt>
            <dd class="flex min-w-0 flex-wrap items-center gap-1">
              <template v-if="link.remote.identifier">
                <ExternalLink
                  v-if="!link.remote.identifier_reserved && identifierUrl(link.identifier_kind, link.remote.identifier)"
                  :href="identifierUrl(link.identifier_kind, link.remote.identifier)!"
                  :label="link.remote.identifier"
                />
                <span v-else class="font-mono">{{ link.remote.identifier }}</span>
                <CopyButton :value="link.remote.identifier" :label="`Copy ${identifierName(link.identifier_kind)}`" />
                <span v-if="link.remote.identifier_reserved && can(link, 'reserve_identifier')" class="text-muted-foreground">Reserved, becomes active when published.</span>
              </template>
              <span v-else class="text-muted-foreground">None yet</span>
            </dd>
            <template v-if="link.remote.concept_identifier">
              <dt class="text-muted-foreground">All versions</dt>
              <dd class="flex min-w-0 items-center gap-1">
                <ExternalLink
                  v-if="identifierUrl(link.identifier_kind, link.remote.concept_identifier)"
                  :href="identifierUrl(link.identifier_kind, link.remote.concept_identifier)!"
                  :label="link.remote.concept_identifier"
                />
                <span v-else class="font-mono">{{ link.remote.concept_identifier }}</span>
                <CopyButton :value="link.remote.concept_identifier" :label="`Copy concept ${identifierName(link.identifier_kind)}`" />
              </dd>
            </template>
            <dt class="text-muted-foreground">Record</dt>
            <dd class="min-w-0">
              <ExternalLink v-if="link.remote.record_url" :href="link.remote.record_url" label="Open repository" />
              <span v-else-if="link.remote.record_id" class="font-mono">{{ link.remote.record_id }}</span>
              <span v-else class="text-muted-foreground">Not created yet</span>
            </dd>
            <template v-if="isPullLink(link)">
              <dt class="text-muted-foreground">Last checked</dt>
              <dd>{{ link.last_checked_at ? relativeTime(link.last_checked_at) : 'Not yet' }}</dd>
            </template>
            <dt class="text-muted-foreground">{{ isPullLink(link) ? 'Last update' : 'Last push' }}</dt>
            <dd>
              <template v-if="link.last_push">
                {{ relativeTime(link.last_push.pushed_at) }},
                <RouterLink v-if="here(link)" :to="{ name: 'job', params: { jobId: link.last_push.job_id } }" class="text-primary hover:underline">job</RouterLink>
                <span v-else class="font-mono">job {{ link.last_push.job_id }}</span>
              </template>
              <span v-else class="text-muted-foreground">None yet</span>
            </dd>
          </dl>

          <p v-if="!here(link)" class="text-xs text-muted-foreground">
            This link is managed by the node at <span class="font-mono">{{ link.owner_node_url }}</span>.
            Open the dataset on that node to change it or to see its jobs.
          </p>
          <p v-if="startedJob[link.link_id]" class="text-xs text-muted-foreground">
            {{ jobRunning(link.link_id) ? 'A' : 'Finished a' }}
            <RouterLink :to="{ name: 'job', params: { jobId: startedJob[link.link_id].job_id } }" class="text-primary hover:underline">job</RouterLink>
            for this link{{ jobRunning(link.link_id) ? ' is running.' : '.' }}
          </p>
          <p v-if="actionError[link.link_id]" role="alert" class="text-xs text-destructive">{{ actionError[link.link_id] }}</p>

          <div v-if="here(link) && rights(link).manage" class="flex flex-wrap items-center gap-2">
            <template v-if="confirming?.id === link.link_id && confirming.action === 'publish'">
              <span class="text-xs text-foreground">Publishing is permanent in the repository.</span>
              <Button size="sm" :disabled="busyId !== null || !canPublish(link)" @click="publish(link)">Publish</Button>
              <Button variant="ghost" size="sm" @click="confirming = null">Cancel</Button>
            </template>
            <template v-else-if="confirming?.id === link.link_id && confirming.action === 'remove'">
              <span class="text-xs text-foreground">Remove the link and its token? Records in the repository stay.</span>
              <Button variant="destructive" size="sm" :disabled="busyId !== null" @click="remove(link)">Remove</Button>
              <Button variant="ghost" size="sm" @click="confirming = null">Cancel</Button>
            </template>
            <form v-else-if="tokenFor === link.link_id" class="flex flex-wrap items-center gap-2" @submit.prevent="saveToken(link)">
              <Input
                v-model="tokenDraft"
                type="password"
                autocomplete="new-password"
                aria-label="New personal access token"
                class="h-8 w-56 font-mono text-xs"
              />
              <Button type="submit" size="sm" :disabled="!tokenDraft.trim()">Save token</Button>
              <Button type="button" variant="ghost" size="sm" @click="closeToken">Cancel</Button>
              <span class="basis-full text-xs text-muted-foreground">
                Stored sealed for this repository endpoint and never shown again.
              </span>
            </form>
            <template v-else>
              <Button
                v-if="link.reason === 'remote_changed' && !isPullLink(link)"
                size="sm"
                :disabled="busyId !== null"
                @click="acceptRemote(link)"
              >
                Accept remote state
              </Button>
              <template v-if="isPullLink(link)">
                <Button
                  v-if="can(link, 'pull') && (link.reason === 'update_available' || link.reason === 'local_changed')"
                  size="sm"
                  :disabled="busyId !== null || link.pending || jobRunning(link.link_id)"
                  @click="pull(link)"
                >
                  Update now
                </Button>
                <label v-if="can(link, 'pull') && rights(link).owner" class="flex items-center gap-2 text-xs text-foreground">
                  <Switch
                    :checked="Boolean(link.auto_update)"
                    :disabled="busyId !== null"
                    aria-label="Update automatically"
                    @update:checked="setAutoUpdate(link, $event)"
                  />
                  Update automatically
                </label>
              </template>
              <template v-else>
                <Button
                  variant="outline"
                  size="sm"
                  :disabled="busyId !== null || link.status === 'paused' || link.pending"
                  @click="push(link)"
                >
                  Push now
                </Button>
                <Button
                  v-if="rights(link).owner && link.remote.review !== 'pending'"
                  variant="outline"
                  size="sm"
                  :disabled="busyId !== null || !canPublish(link)"
                  :title="canPublish(link) ? undefined : 'Publish when the push has finished and a draft is open'"
                  @click="confirming = { id: link.link_id, action: 'publish' }"
                >
                  Publish
                </Button>
              </template>
              <Button variant="outline" size="sm" :disabled="busyId !== null" @click="togglePause(link)">
                {{ stopped(link) ? 'Resume' : 'Pause' }}
              </Button>
              <Button v-if="rights(link).owner && !isPullLink(link)" variant="ghost" size="sm" :disabled="busyId !== null" @click="openToken(link)">
                Change token
              </Button>
              <Button
                variant="ghost"
                size="sm"
                class="text-destructive hover:text-destructive"
                :disabled="busyId !== null"
                @click="confirming = { id: link.link_id, action: 'remove' }"
              >
                Remove link
              </Button>
            </template>
          </div>
        </li>
      </ul>
      <Button v-if="canWrite && links?.length" variant="outline" size="sm" class="mt-3" @click="emit('publish')">
        <Plus class="h-3.5 w-3.5" /> Add another repository
      </Button>
    </div>
  </section>
</template>
