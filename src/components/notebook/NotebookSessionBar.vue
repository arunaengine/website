<script setup lang="ts">
// What the session runs on, and its state: runtime, dependencies, the bucket
// the notebook works in, where it may run, what it needs, and Start or End.
import { computed, onMounted, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatusDot from '@/components/ui/StatusDot.vue'
import NotebookDependencies from '@/components/notebook/NotebookDependencies.vue'
import { injectNotebook } from '@/composables/notebookContext'
import { useAruna } from '@/composables/useAruna'
import { useNow } from '@/composables/useNow'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { endSession } from '@/lib/notebook/session'
import { listRunningSessions, type RunningSession } from '@/lib/notebook/sessions'
import { errorMessage, relativeTime } from '@/lib/utils'
import { SESSION_RUNTIMES, dependencyFileName, dependencyKind } from '@/lib/notebook/runtimes'
import type { NotebookDependencies as DependencySpec, NotebookMount } from '@/lib/notebook/nbformat'
import { SESSION_WORKDIR, STORED_MOUNT, mountFolder, notebookMount } from '@/lib/notebook/document'
import { DEFAULT_KERNEL_CPU, DEFAULT_KERNEL_RAM, sessionProblems, sessionStartDraft } from '@/lib/notebook/submit'
import { toneVariant, type StateTone } from '@/lib/stateBadge'
import { DEFAULT_SESSION_IDLE_AFTER_MS } from '@/lib/computeAdmin'
import { useComputeAdmin } from '@/composables/useComputeAdmin'
import { ChevronDown, CircleStop, Cpu, Play, RefreshCw, RotateCcw } from '@lucide/vue'

const { notebook, session } = injectNotebook()
const { apiBaseUrl, authToken } = useAruna()
const { getComputeConfig } = useComputeAdmin()
const realmNodes = useRealmNodes()
const { displayName, nodeById } = realmNodes
// A session is a realm run, so no device is offered to run it.
const nodes = computed(() => realmNodes.nodes.value.filter((node) => node.kind !== 'user'))
const now = useNow(1_000)

const kernelOpen = ref(false)
const dependenciesOpen = ref(false)

const meta = computed(() => notebook.meta.value)
const runtimeOptions = SESSION_RUNTIMES.map((runtime) => ({ value: runtime.id, label: runtime.label }))
const nodeOptions = computed(() => [
  { value: '', label: 'Any node' },
  ...nodes.value
    .filter((node) => node.executorKinds.length)
    .map((node) => ({ value: node.nodeId, label: node.label })),
])
const kindOptions = computed(() => [
  { value: '', label: 'Any executor' },
  ...[...new Set(nodes.value.flatMap((node) => node.executorKinds))]
    .sort((a, b) => a.localeCompare(b))
    .map((kind) => ({ value: kind, label: kind })),
])
// The realm sets the idle timeout; a session may pick a shorter one, so the
// realm's own value is not offered twice.
const IDLE_PICKS = [
  { value: '300000', label: '5 minutes' },
  { value: '900000', label: '15 minutes' },
  { value: '1800000', label: '30 minutes' },
]
// The realm's own value, not this session's: a session that picked five
// minutes must not hide the five minute option afterwards.
const realmIdleMs = ref(DEFAULT_SESSION_IDLE_AFTER_MS)
onMounted(async () => {
  try {
    const config = await getComputeConfig()
    realmIdleMs.value = config.session_idle_after_ms ?? DEFAULT_SESSION_IDLE_AFTER_MS
  } catch {
    // Reading the realm config is an admin call; the constant stands otherwise.
  }
})
const idleOptions = computed(() => [
  { value: '', label: 'Realm default' },
  ...IDLE_PICKS.filter((option) => Number(option.value) !== realmIdleMs.value),
])

// The sessions that are already running, so a kernel another browser started
// can be picked up here. Every listing is bound to the document it was read
// for, to the API base and to the account.
const foundSessions = ref<RunningSession[]>([])
const sessionsLoading = ref(false)
const sessionsError = ref('')
const endError = ref('')
const endingIds = ref<string[]>([])
const uncheckedJobs = ref(0)
const moreJobs = ref(false)
let listGeneration = 0
let listing: Promise<void> = Promise.resolve()

/** Clients bound to the account and realm of the moment a call started. */
function boundClients() {
  const base = apiBaseUrl.value
  const token = authToken.value
  const otherClients = nodes.value
    .filter((node) => !node.isLocal && node.apiBase && node.apiBase !== base)
    .map((node) => ({ baseUrl: node.apiBase!, token }))
  return {
    client: { baseUrl: base, token },
    otherClients,
    nodeClient: (id: string) => ({ baseUrl: nodeById(id)?.apiBase ?? base, token }),
    active: () => base === apiBaseUrl.value && token === authToken.value,
  }
}

function loadSessions(): Promise<void> {
  const request = ++listGeneration
  const bound = boundClients()
  const active = () => request === listGeneration && bound.active()
  sessionsLoading.value = true
  sessionsError.value = ''
  endError.value = ''
  listing = (async () => {
    try {
      const found = await listRunningSessions(bound)
      if (!active()) return
      foundSessions.value = found.sessions
      uncheckedJobs.value = found.unchecked
      moreJobs.value = found.truncated
    } catch (cause) {
      if (!active()) return
      foundSessions.value = []
      uncheckedJobs.value = 0
      moreJobs.value = false
      sessionsError.value = errorMessage(cause)
    } finally {
      if (active()) sessionsLoading.value = false
    }
  })()
  return listing
}

watch([kernelOpen, session.running, notebook.loading, notebook.generation, () => nodes.value.map((node) => node.apiBase ?? '').join()], ([open, live, loading]) => {
  // A new document, the dialog and an attached session drop what is in flight.
  listGeneration += 1
  sessionsLoading.value = false
  if (loading || !meta.value) return
  if (open || !live) void loadSessions()
}, { immediate: true })

/** A session of this notebook's bucket and runtime is the one it wants. Another group or node may
 * have a bucket of the same name. */
function matches(entry: RunningSession): boolean {
  const home = (notebook.nodeId.value ? nodeById(notebook.nodeId.value)?.apiBase : null) ?? apiBaseUrl.value
  return entry.bucket === meta.value?.workspace_bucket && entry.runtime === meta.value?.runtime
    && (!entry.groupId || entry.groupId === meta.value?.group_id) && entry.listedOn.includes(home)
}
// Attaching to another bucket or runtime would run the notebook's inputs
// somewhere its files panel does not show, so only a match may be picked up.
function attachTitle(entry: RunningSession): string {
  return matches(entry) ? '' : 'This session works in another bucket or runtime than this notebook.'
}
const sessionRows = computed(() =>
  [...foundSessions.value].sort((a, b) => Number(matches(b)) - Number(matches(a))),
)
function runtimeLabel(id: string): string {
  return SESSION_RUNTIMES.find((entry) => entry.id === id)?.label ?? id
}
function startedLabel(entry: RunningSession): string {
  return entry.startedAtMs ? relativeTime(new Date(entry.startedAtMs).toISOString()) : 'start time unknown'
}

async function attachSession(entry: RunningSession) {
  await session.attachTo(entry.jobId, entry.nodeId)
  if (!session.error.value) kernelOpen.value = false
}

/** Ends a listed session this notebook is not attached to. */
async function endListed(entry: RunningSession) {
  const bound = boundClients()
  endingIds.value = [...endingIds.value, entry.jobId]
  endError.value = ''
  try {
    await endSession(entry.jobId, bound.nodeClient(entry.nodeId))
    if (bound.active()) foundSessions.value = foundSessions.value.filter((found) => found.jobId !== entry.jobId)
  } catch (cause) {
    if (bound.active()) endError.value = errorMessage(cause)
  } finally {
    endingIds.value = endingIds.value.filter((id) => id !== entry.jobId)
  }
}

/** A running kernel this notebook could pick up while it has none. */
const unattachedSession = computed(() =>
  session.running.value || notebook.loading.value ? null : sessionRows.value[0] ?? null,
)

/** The long form of the inline hint, shown on hover. */
function hintTitle(entry: RunningSession): string {
  const where = `${runtimeLabel(entry.runtime)} on ${displayName(entry.nodeId)}, bucket ${entry.bucket}, started ${startedLabel(entry)}`
  return matches(entry)
    ? `${where}. This notebook is not attached to it.`
    : `${where}. It works in another bucket or runtime, so this notebook cannot attach to it.`
}

/** Waits for the listing in flight; a running kernel asks for a choice first. */
async function kernelChoiceNeeded(): Promise<boolean> {
  await listing
  return !session.running.value && sessionRows.value.some(matches)
}

const stateLabel = computed(() => {
  if (session.restarting.value) return 'Restarting'
  if (session.starting.value) return 'Starting'
  const state = session.state.value?.state
  if (!state) return session.jobId.value ? 'Not attached' : 'No session'
  return state.charAt(0).toUpperCase() + state.slice(1)
})
const stateVariant = computed(() =>
  toneVariant(session.ended.value ? 'count' : session.live.value ? 'done' : 'attention'),
)

// The Kernel menu names the reason.
const startFailed = computed(() => session.startFailed.value)
// The kernel light and its word, in the portal's shared state tones.
const kernelLabel = computed(() => {
  if (notebook.loading.value) return 'Loading'
  if (startFailed.value) return 'Failed to start'
  if (session.live.value) return session.kernel.value === 'busy' ? 'Running a cell' : 'Running'
  if (unattachedSession.value) return `${sessionRows.value.length} running`
  return session.running.value || session.starting.value ? stateLabel.value : 'Stopped'
})
const kernelTone = computed<StateTone>(() => {
  if (startFailed.value) return 'failed'
  if (session.live.value) return session.kernel.value === 'busy' ? 'progress' : 'done'
  if (unattachedSession.value) return 'attention'
  return session.running.value || session.starting.value ? 'progress' : 'idle'
})

const idleLeft = computed(() => {
  const deadline = session.state.value?.idle_deadline_ms ?? 0
  if (!deadline || !session.live.value) return ''
  const left = deadline - now.value
  if (left <= 0) return 'ending now'
  const minutes = Math.floor(left / 60_000)
  const seconds = Math.floor((left % 60_000) / 1_000)
  return minutes ? `${minutes} min left` : `${seconds} s left`
})

const problems = computed(() =>
  notebook.loading.value || !meta.value ? [] : sessionProblems({
    groupId: meta.value?.group_id ?? '',
    runtime: meta.value?.runtime ?? '',
    workspaceBucket: meta.value?.workspace_bucket ?? '',
  }),
)

// Null while the runtime is one this portal does not know.
const dependencies = computed(() => {
  const kind = dependencyKind(meta.value?.runtime ?? '')
  return kind === 'requirements' && meta.value?.dependencies?.kind === 'conda' ? 'conda' : kind
})

const resources = computed(() => ({ ...meta.value?.resources, cpu_cores: meta.value?.resources?.cpu_cores ?? DEFAULT_KERNEL_CPU, ram_bytes: meta.value?.resources?.ram_bytes ?? DEFAULT_KERNEL_RAM }))
const ramGb = computed({
  get: () => (resources.value.ram_bytes ? String(Number((resources.value.ram_bytes / 1024 ** 3).toFixed(3))) : ''),
  set: (value: string) => {
    const gib = Number(value)
    setResources({ ram_bytes: value && Number.isFinite(gib) ? Math.floor(gib * 1024 ** 3) : undefined })
  },
})
const cpuCores = computed({
  get: () => (resources.value.cpu_cores ? String(resources.value.cpu_cores) : ''),
  set: (value: string) => {
    const cores = Number(value)
    setResources({ cpu_cores: value && Number.isInteger(cores) && cores > 0 ? cores : undefined })
  },
})

function setResources(patch: Record<string, number | undefined>) {
  notebook.patchMeta({ resources: { ...resources.value, ...patch } })
}

function setPlacement(patch: { node?: string; executor_kind?: string }) {
  notebook.patchMeta({ placement: { ...(meta.value?.placement ?? {}), ...patch } })
}

// The fields keep what was typed; the mount is cleaned when it is read.
const mount = computed(() => notebookMount(meta.value))
const bucketFolder = computed({
  get: () => meta.value?.mount?.prefix ?? STORED_MOUNT.prefix.replace(/\/$/, ''),
  set: (value: string) => setMount({ prefix: value }),
})
const kernelFolder = computed({
  get: () => mountFolder({ ...mount.value, path: meta.value?.mount?.path ?? STORED_MOUNT.path }),
  set: (value: string) => setMount({ path: `${SESSION_WORKDIR}/${value.replace(/^\/+/, '')}` }),
})

function setMount(patch: Partial<NotebookMount>) {
  notebook.patchMeta({ mount: { ...mount.value, ...patch } })
}

async function start(restart = false) {
  const current = meta.value
  if (!current) return
  await (restart ? session.restart : session.start)(
    sessionStartDraft(current, notebook.key.value, notebook.name.value),
  )
}
const pendingRun = ref(false)
const runBusy = computed(() => pendingRun.value || session.starting.value || session.restarting.value || session.ending.value || session.kernel.value === 'busy' || Object.values(session.cellStates.value).some((cell) => cell.state === 'queued' || cell.state === 'running'))

const startBlocked = computed(() => runBusy.value || Boolean(problems.value.length) || notebook.loading.value || !meta.value)

async function runNotebook() {
  if (startBlocked.value) return
  if (!session.live.value) {
    // Reusing a running kernel or starting another one is an explicit choice.
    if (await kernelChoiceNeeded()) {
      kernelOpen.value = true
      return
    }
    pendingRun.value = true
    await start()
    if (!session.running.value) pendingRun.value = false
    return
  }
  notebook.selectCell('')
  await session.runCells(notebook.cells.value.filter((cell) => cell.cell_type === 'code').map((cell) => ({ id: cell.id, source: cell.source })))
}

// Starts the kernel without running cells; the same reuse-or-start choice applies.
async function startKernel() {
  if (startBlocked.value || session.running.value) return
  if (await kernelChoiceNeeded()) {
    kernelOpen.value = true
    return
  }
  await start()
}

watch([session.live, session.starting], ([live, starting]) => {
  if (live && !starting && pendingRun.value) {
    pendingRun.value = false
    void runNotebook()
  }
})
watch(notebook.generation, () => { pendingRun.value = false })
watch([session.ended, session.error], ([ended, error]) => {
  if (ended || error) pendingRun.value = false
})

async function saveDependencies(value: DependencySpec, restart: boolean) {
  notebook.patchMeta({ dependencies: value })
  if (!await notebook.save()) return
  if (restart) start(true)
}

defineExpose({ runNotebook, startKernel })
</script>

<template>
  <!-- display: contents lets the hint wrap onto its own toolbar line. -->
  <div class="contents">
    <div class="flex flex-wrap items-center gap-2">
      <Button size="sm" :disabled="startBlocked" @click="runNotebook">
        <Play class="size-3.5" /> {{ pendingRun || session.starting.value ? 'Starting…' : session.kernel.value === 'busy' ? 'Running…' : 'Run notebook' }}
      </Button>
      <Button
        size="sm"
        variant="outline"
        aria-label="Kernel"
        :class="unattachedSession && !session.live.value ? 'border-mark-warn' : ''"
        :title="unattachedSession ? hintTitle(unattachedSession) : startFailed ? session.error.value ?? undefined : undefined"
        @click="kernelOpen = true"
      >
        Kernel
        <span class="flex items-center gap-1.5 text-xs" :class="unattachedSession && !session.live.value ? 'text-status-warn' : 'text-muted-foreground'">
          <StatusDot :tone="kernelTone" :label="`Kernel ${kernelLabel}`" />
          {{ kernelLabel }}
        </span>
        <ChevronDown class="size-3.5" />
      </Button>
    </div>


    <Dialog v-model:open="kernelOpen">
      <DialogContent class="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle :icon="Cpu">Kernel</DialogTitle>
          <DialogDescription>What this notebook runs on and where it may run. Changes apply the next time the kernel starts.</DialogDescription>
        </DialogHeader>

        <Notice v-if="problems.length" tone="warning" :lines="problems">This session cannot start yet.</Notice>
        <Notice v-if="session.error.value" tone="error">{{ session.error.value }}</Notice>
        <Notice v-if="session.notice.value" :tone="session.ended.value ? 'info' : 'warning'">{{ session.notice.value }}</Notice>

        <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <Badge state :variant="stateVariant">{{ stateLabel }}</Badge>
          <Badge v-if="session.live.value" variant="outline" size="sm">Kernel {{ session.kernel.value }}</Badge>
          <span v-if="idleLeft" class="text-xs text-muted-foreground">Idle timeout: {{ idleLeft }}</span>
          <span v-if="session.nodeId.value" class="text-xs text-muted-foreground">
            on {{ displayName(session.nodeId.value) }}
          </span>
        </div>

        <Notice v-if="session.running.value" tone="info">
          The kernel is running, so these settings are locked. Restart it to apply a change.
        </Notice>

        <div
          class="space-y-2 rounded-md border px-3 py-2"
          :class="unattachedSession ? 'border-mark-warn bg-status-warn-ground' : 'border-border/70 bg-muted/30'"
        >
          <div class="flex items-center justify-between gap-2">
            <p class="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <span v-if="sessionRows.length" class="size-2 rounded-full" :class="unattachedSession ? 'bg-mark-warn' : 'bg-mark-ok'" aria-hidden="true" />
              {{ sessionRows.length ? `${sessionRows.length} running` : 'Running sessions' }}
            </p>
            <IconButton label="Refresh running sessions" :disabled="sessionsLoading" @click="loadSessions()">
              <RefreshCw class="size-3.5" :class="sessionsLoading ? 'animate-spin' : ''" />
            </IconButton>
          </div>
          <Spinner v-if="sessionsLoading" label="Looking for running sessions…" show-label />
          <Notice v-else-if="sessionsError" tone="error">Running sessions could not be listed: {{ sessionsError }}</Notice>
          <template v-else>
            <Notice v-if="endError" tone="error">The kernel could not be ended: {{ endError }}</Notice>
            <p v-if="!sessionRows.length" class="text-xs text-muted-foreground">
              {{ session.running.value ? 'No other running session was found.' : 'No running session was found. Start a kernel below.' }}
            </p>
            <ul v-else class="space-y-1.5">
              <li v-for="entry in sessionRows" :key="entry.jobId" class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                <div class="min-w-0">
                  <p class="flex items-center gap-1.5 truncate text-xs text-foreground">
                    <span class="size-2 shrink-0 rounded-full" :class="entry.jobId === session.jobId.value ? 'bg-mark-ok' : 'bg-mark-warn'" aria-hidden="true" />
                    <span class="truncate">{{ runtimeLabel(entry.runtime) }} on {{ displayName(entry.nodeId) }}</span>
                    <Badge v-if="entry.jobId === session.jobId.value" variant="outline" size="sm">Attached</Badge>
                  </p>
                  <p class="truncate text-xs text-muted-foreground">
                    {{ entry.bucket }}, started {{ startedLabel(entry) }}
                    <span v-if="!matches(entry)">, other bucket or runtime</span>
                  </p>
                </div>
                <div v-if="entry.jobId !== session.jobId.value" class="flex shrink-0 items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    :disabled="session.attaching.value || !matches(entry)"
                    :title="attachTitle(entry)"
                    @click="attachSession(entry)"
                  >
                    {{ session.running.value ? 'Switch' : 'Attach' }}
                  </Button>
                  <Button variant="outline" size="sm" :disabled="endingIds.includes(entry.jobId)" @click="endListed(entry)">End</Button>
                </div>
              </li>
            </ul>
            <p v-if="uncheckedJobs || moreJobs" class="text-xs text-muted-foreground">
              {{ uncheckedJobs ? 'Some running jobs did not answer' : 'More running jobs were not read' }},
              so this list may be incomplete.
            </p>
          </template>
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <label class="space-y-1">
            <span class="text-xs font-medium text-foreground">Runtime</span>
            <Select
              :model-value="meta?.runtime ?? ''"
              :options="runtimeOptions"
              aria-label="Runtime"
              :disabled="session.running.value"
              @update:model-value="notebook.patchMeta({ runtime: $event })"
            />
          </label>
          <label class="space-y-1">
            <span class="text-xs font-medium text-foreground">Idle timeout</span>
            <Select
              :model-value="session.idlePickMs.value ? String(session.idlePickMs.value) : ''"
              :options="idleOptions"
              placeholder="Realm default"
              aria-label="Idle timeout"
              :disabled="session.running.value"
              @update:model-value="session.idlePickMs.value = $event ? Number($event) : null"
            />
          </label>
          <label class="space-y-1">
            <span class="text-xs font-medium text-foreground">Node</span>
            <Select
              :model-value="meta?.placement?.node ?? ''"
              :options="nodeOptions"
              placeholder="Any node"
              aria-label="Node"
              :disabled="session.running.value"
              @update:model-value="setPlacement({ node: $event })"
            />
          </label>
          <label class="space-y-1">
            <span class="text-xs font-medium text-foreground">Executor</span>
            <Select
              :model-value="meta?.placement?.executor_kind ?? ''"
              :options="kindOptions"
              placeholder="Any executor"
              aria-label="Executor kind"
              :disabled="session.running.value"
              @update:model-value="setPlacement({ executor_kind: $event })"
            />
          </label>
          <label class="space-y-1">
            <span class="text-xs font-medium text-foreground">CPU cores</span>
            <Input v-model="cpuCores" type="number" min="1" step="1" :disabled="session.running.value" />
          </label>
          <label class="space-y-1">
            <span class="text-xs font-medium text-foreground">RAM in GiB</span>
            <Input v-model="ramGb" type="number" min="0" step="any" :disabled="session.running.value" />
          </label>
          <label class="space-y-1 sm:col-span-2">
            <span class="text-xs font-medium text-foreground">Workspace bucket</span>
            <Input :model-value="meta?.workspace_bucket ?? ''" disabled aria-label="Workspace bucket" />
            <span class="text-xs text-muted-foreground">The notebook and its files live here.</span>
          </label>
          <label class="space-y-1">
            <span class="text-xs font-medium text-foreground">Bucket folder</span>
            <Input v-model="bucketFolder" placeholder="Whole bucket" aria-label="Bucket folder" class="font-mono text-xs" :disabled="session.running.value" />
            <span class="text-xs text-muted-foreground">Only this folder of the bucket is mirrored into the kernel.</span>
          </label>
          <label class="space-y-1">
            <span class="text-xs font-medium text-foreground">Kernel folder</span>
            <Input v-model="kernelFolder" placeholder="data" aria-label="Kernel folder" class="font-mono text-xs" :disabled="session.running.value" />
            <span class="text-xs text-muted-foreground">Where the bucket appears below {{ SESSION_WORKDIR }}. Files written there land in the bucket.</span>
          </label>
        </div>

        <div v-if="dependencies" class="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-muted/30 px-3 py-2">
          <div class="min-w-0">
            <p class="text-xs font-medium text-foreground">Dependencies</p>
            <p class="text-xs text-muted-foreground">{{ dependencyFileName(dependencies) }} installs when the kernel starts.</p>
          </div>
          <Button variant="outline" size="sm" @click="kernelOpen = false; dependenciesOpen = true">Edit</Button>
        </div>

        <DialogFooter>
          <Button
            v-if="session.running.value"
            variant="outline"
            :disabled="session.ending.value || session.restarting.value"
            @click="session.end()"
          >
            <CircleStop class="size-3.5" /> Stop kernel
          </Button>
          <Button
            v-if="session.running.value"
            :disabled="!session.live.value || session.ending.value || session.restarting.value"
            title="Start a fresh kernel with the saved dependencies; variables are cleared."
            @click="start(true)"
          >
            <RotateCcw class="size-3.5" /> Restart kernel
          </Button>
          <Button v-else :disabled="startBlocked" @click="start()">
            <Play class="size-3.5" /> {{ sessionRows.length ? 'Start new kernel' : 'Start kernel' }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <NotebookDependencies
      v-if="dependencies"
      v-model:open="dependenciesOpen"
      :kind="dependencies"
      :text="meta?.dependencies?.kind === dependencies ? meta.dependencies.text : ''"
      :running="session.running.value"
      @save="saveDependencies"
    />
  </div>
</template>
