<script setup lang="ts">
// The Monitor's Notebooks: each notebook with the person's latest session of it, Open or Start (both
// open the notebook) and Stop, which ends the session on the node that runs it.
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import ListPager from '@/components/ui/ListPager.vue'
import ListShell from '@/components/ui/ListShell.vue'
import Notice from '@/components/ui/Notice.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import KindTile from '@/components/compute/KindTile.vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { useNotebookFinder } from '@/composables/useNotebookFinder'
import { useNow } from '@/composables/useNow'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { endSession, sessionEnded } from '@/lib/notebook/session'
import { sessionRuntimeById } from '@/lib/notebook/runtimes'
import { SESSION_RUNTIME_TAG } from '@/lib/notebook/submit'
import { follow, onWake } from '@/lib/poll'
import { isActiveTesState, runListed } from '@/lib/tes'
import type { StateTone } from '@/lib/stateBadge'
import { errorMessage, formatDateTime } from '@/lib/utils'
import { CircleCheck, Ellipsis, ExternalLink, NotebookPen, Play, Square } from '@lucide/vue'
import { sessionRows, useGroupTasks, type SessionRow, type SessionState, type SessionTally } from './monitor'

const props = defineProps<{ groupId: string; refreshRevision?: number }>()
const emit = defineEmits<{ (e: 'tally', value: SessionTally | null): void }>()

const groupId = computed(() => props.groupId)
const tasks = useGroupTasks(groupId)
const finder = useNotebookFinder()
const { displayName } = useRealmNodes()
const now = useNow(60_000)
onMounted(() => void finder.load())
watch(() => props.refreshRevision, () => {
  void tasks.reload()
  void finder.load()
})

// Finished sessions stay listed for the run list's window; working ones always.
const rows = computed(() => sessionRows(tasks.items.value.filter((entry) => runListed(entry.task, now.value)), finder.state.value === 'ready' ? finder.notebooks.value : null))
const tally = computed<SessionTally | null>(() => {
  if (!tasks.loaded.value) return null
  const count = (...states: SessionState[]) => rows.value.filter((row) => states.includes(row.state)).length
  return {
    total: rows.value.length,
    running: count('running', 'stopping'),
    starting: count('starting'),
    stopped: count('stopped'),
    active: rows.value.filter((row) => isActiveTesState(row.task.state)).length,
    missing: tasks.failed.value.map((node) => node.name),
  }
})
watch(tally, (value) => emit('tally', value), { immediate: true })

const page = ref(1)
const pageSize = ref(10)
watch(groupId, () => (page.value = 1))
const shownRows = computed(() => rows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const shellState = computed<'loading' | 'error' | 'empty' | 'ready'>(() => {
  if (!tasks.loaded.value) return tasks.failed.value.length ? 'error' : 'loading'
  return rows.value.length ? 'ready' : 'empty'
})

const WORDS: Record<SessionState, { label: string; tone: StateTone }> = {
  starting: { label: 'Starting', tone: 'progress' },
  running: { label: 'Running', tone: 'done' },
  stopping: { label: 'Stopping', tone: 'progress' },
  stopped: { label: 'Stopped', tone: 'idle' },
  unknown: { label: 'Not known', tone: 'count' },
}
const live = (row: SessionRow) => row.state === 'starting' || row.state === 'running'

function notebookLink(row: SessionRow): RouteLocationRaw | null {
  const file = row.file
  return file ? { name: 'notebook', params: { bucketId: file.bucket, key: file.key }, query: { group: props.groupId, node: file.nodeId ?? undefined } } : null
}
function lineOf(row: SessionRow): string {
  const runtime = row.task.tags?.[SESSION_RUNTIME_TAG] ?? ''
  const kind = sessionRuntimeById(runtime)?.label ?? 'Notebook'
  const log = row.task.logs?.at(-1)
  const where = `${kind} on ${displayName(row.nodeId)}`
  if (row.state === 'stopped') return log?.end_time ? `${where}, stopped ${formatDateTime(log.end_time)}` : where
  const since = log?.start_time ?? row.task.creation_time
  return since ? `${where}, since ${formatDateTime(since)}` : where
}

// Stop asks first; the node's answer decides, and an unclear answer is read again, never resent.
const stopping = ref<SessionRow | null>(null)
const stopBusy = ref(false)
const stopError = ref<string | null>(null)
const said = ref<string | null>(null)
async function stop() {
  const row = stopping.value
  if (!row?.task.id || stopBusy.value) return
  const epoch = sessionEpoch.value
  stopBusy.value = true
  stopError.value = null
  try {
    try {
      await endSession(row.task.id, await nodeClientReady(row.nodeId, epoch))
    } catch (cause) {
      if (!sessionEnded(cause)) throw cause
    }
    if (epoch !== sessionEpoch.value) return
    stopping.value = null
    said.value = `The kernel of ${row.name} stops.`
  } catch (cause) {
    if (epoch === sessionEpoch.value) stopError.value = errorMessage(cause)
  } finally {
    stopBusy.value = false
    if (epoch === sessionEpoch.value) void tasks.reload()
  }
}
watch(groupId, () => {
  said.value = null
  stopping.value = null
})

let stopFollow: (() => void) | undefined
let stopWake: (() => void) | undefined
onMounted(() => {
  stopFollow = follow(() => tasks.reload(), () => (rows.value.some((row) => isActiveTesState(row.task.state)) ? 10_000 : 30_000))
  stopWake = onWake(() => void tasks.reload())
})
onUnmounted(() => {
  stopFollow?.()
  stopWake?.()
})
</script>

<template>
  <div class="space-y-3">
    <Notice v-if="tasks.loaded.value && tasks.failed.value.length" tone="error" class="flex items-center gap-2">
      <span class="flex-1">Notebook sessions on {{ tasks.failed.value.map((node) => node.name).join(', ') }} could not be read. They are not known right now.</span>
      <Button variant="outline" size="sm" @click="tasks.reload">Try again</Button>
    </Notice>
    <Notice v-if="said" tone="success" role="status" data-sessions-said>{{ said }}</Notice>

    <!-- With no row read and a node that did not answer, the notice above says all that is known. -->
    <ListShell
      v-if="!(tasks.loaded.value && tasks.failed.value.length && !rows.length)"
      :state="shellState"
      :error="`Notebook sessions on ${tasks.failed.value.map((node) => node.name).join(', ')} could not be read. They are not known right now.`"
      compact
      empty-title="No notebook sessions"
      empty-description="A session starts when you start a notebook's kernel. Stopped ones stay listed for 48 hours."
      @retry="tasks.reload"
    >
      <div class="overflow-x-auto">
        <table class="data-table data-table-tall">
          <thead>
            <tr>
              <th class="hidden w-12 pl-5 pr-0 sm:table-cell"><span class="sr-only">Kind</span></th>
              <th class="pl-5">Notebook</th>
              <th>State</th>
              <th class="text-right"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in shownRows" :key="row.key" :data-session-row="row.name">
              <td class="hidden w-12 pl-5 pr-0 sm:table-cell"><KindTile :icon="NotebookPen" :tone="live(row) ? 'aqua' : 'muted'" label="Notebook" /></td>
              <td class="w-full max-w-0 pl-5">
                <RouterLink v-if="notebookLink(row)" :to="notebookLink(row)!" class="line-clamp-2 break-words font-medium text-foreground hover:underline" :title="row.name">{{ row.name }}</RouterLink>
                <span v-else class="line-clamp-2 break-words font-medium text-foreground" :title="row.name">{{ row.name }}</span>
                <p class="mt-1 truncate text-xs text-muted-foreground" :title="lineOf(row)">{{ lineOf(row) }}</p>
              </td>
              <td class="whitespace-nowrap">
                <StatusPill v-if="WORDS[row.state].tone === 'done'" :state="WORDS[row.state].label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
                <StatusPill v-else :state="WORDS[row.state].label" :tone="WORDS[row.state].tone" />
              </td>
              <td class="whitespace-nowrap pr-4 text-right">
                <div class="inline-flex items-center gap-1.5">
                  <Button v-if="notebookLink(row) && row.state !== 'stopping'" variant="outline" size="sm" as-child>
                    <RouterLink :to="notebookLink(row)!" :data-session-open="row.name">
                      <template v-if="row.state === 'stopped'"><Play class="h-3.5 w-3.5" /> Start</template>
                      <template v-else><ExternalLink class="h-3.5 w-3.5" /> Open</template>
                    </RouterLink>
                  </Button>
                  <DropdownMenu v-if="live(row) && row.task.id">
                    <DropdownMenuTrigger as-child>
                      <Button variant="outline" size="icon" class="h-8 w-8" :title="`Actions for ${row.name}`" :aria-label="`Actions for ${row.name}`" data-session-menu><Ellipsis class="size-3.5" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem class="text-destructive focus:text-destructive" data-session-stop @click="stopError = null; stopping = row"><Square class="h-3.5 w-3.5" /> Stop the kernel</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <span v-else class="w-8" aria-hidden="true" />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <template #footer>
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-muted-foreground">
          <ListPager v-if="rows.length > 10" class="w-full px-0 py-0" :page="page" :page-size="pageSize" :total="rows.length" :partial="tasks.failed.value.length > 0" @update:page="(next: number) => (page = next)" @update:page-size="(size: number) => (pageSize = size)" />
          <span v-else-if="tasks.failed.value.length" data-sessions-count>{{ rows.length }} of an unknown number of notebooks</span>
          <span v-else data-sessions-count>{{ rows.length }} {{ rows.length === 1 ? 'notebook' : 'notebooks' }}</span>
          <span v-if="finder.state.value === 'error'">The notebook files could not be searched, so Open and Start are left out.</span>
        </div>
      </template>
    </ListShell>

    <ConfirmDialog
      :open="Boolean(stopping)"
      :title="`Stop the kernel of ${stopping?.name ?? 'this notebook'}?`"
      :description="`The kernel on ${displayName(stopping?.nodeId)} stops. Files it wrote into the bucket stay there. Its variables are cleared.`"
      confirm-label="Stop kernel"
      :busy="stopBusy"
      :error="stopError"
      @update:open="(open: boolean) => { if (!open && !stopBusy) stopping = null }"
      @confirm="stop"
    />
  </div>
</template>
