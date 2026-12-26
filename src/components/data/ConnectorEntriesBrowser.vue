<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import { isUnsupportedEndpoint, useAruna } from '@/composables/useAruna'
import { useRefresh } from '@/composables/useRefresh'
import { errorMessage, formatBytes, relativeTime } from '@/lib/utils'
import { ApiError, type ConnectorEntry } from '@/lib/api'
import PathSign from '@/components/ui/PathSign.vue'
import { Folder, Home } from '@lucide/vue'

// Remote listing of a source connector's entries (agreed contract:
// GET /data/groups/{gid}/connectors/{cid}/entries?path=&limit=). Optionally
// multi-selectable (files and whole folders) for staged imports. On a node
// without the endpoint it emits `unsupported` so the caller can fall back to a
// typed source path; a 502/504 from the node (the source itself refused or
// cannot serve a listing) emits `list-failed` instead, keeping the browser
// visible for retries while the caller surfaces a manual path input.
const props = defineProps<{
  groupId: string
  connectorId: string
  /** The node that has the connector; empty for this node. */
  nodeId?: string | null
  selectable?: boolean
  /** Connector paths already referenced by the target bucket. */
  checkedPaths?: ReadonlySet<string>
}>()

const emit = defineEmits<{
  (e: 'add', selection: { files: ConnectorEntry[]; dirs: ConnectorEntry[] }): void
  (e: 'unsupported'): void
  (e: 'list-failed'): void
}>()

const { listConnectorEntries } = useAruna()

const path = ref('')
const filter = ref('')
const entries = ref<ConnectorEntry[]>([])
const truncated = ref(false)
const loading = ref(false)
const error = ref<string | null>(null)
const unsupported = ref(false)
const gatewayError = ref<string | null>(null)
const selected = ref<Map<string, ConnectorEntry>>(new Map())
// The cursor that opened each page of the folder; the first page has none. Ticks stay by path.
const cursors = ref<(string | undefined)[]>([undefined])
const pageAt = ref(0)
const nextCursor = ref<string | null>(null)
let seq = 0

function goTo(at: number, chain: (string | undefined)[]) {
  cursors.value = chain
  pageAt.value = at
  void load()
}
const nextPage = () => nextCursor.value && goTo(pageAt.value + 1, [...cursors.value.slice(0, pageAt.value + 1), nextCursor.value])
const previousPage = () => pageAt.value > 0 && goTo(pageAt.value - 1, cursors.value)

async function load() {
  if (!props.groupId || !props.connectorId) return
  const mySeq = ++seq
  loading.value = true
  error.value = null
  gatewayError.value = null
  try {
    const response = await listConnectorEntries(props.groupId, props.connectorId, path.value || undefined, 500, cursors.value[pageAt.value], props.nodeId)
    if (mySeq !== seq) return
    entries.value = response.entries
    truncated.value = response.truncated
    nextCursor.value = response.next_cursor ?? null
    unsupported.value = false
  } catch (err) {
    if (mySeq !== seq) return
    entries.value = []
    truncated.value = false
    nextCursor.value = null
    // A node without the endpoint answers an empty 404; one with it explains the 404 in a JSON body.
    const missing = err instanceof ApiError && err.status === 404 && Boolean(err.details || err.code)
    if (!missing && isUnsupportedEndpoint(err)) {
      unsupported.value = true
      emit('unsupported')
    } else if (missing) {
      error.value = path.value
        ? 'This folder does not exist or could not be read.'
        : 'This data source or folder does not exist or could not be read.'
    } else if (err instanceof ApiError && (err.status === 502 || err.status === 504)) {
      gatewayError.value = err.message
      emit('list-failed')
    } else {
      error.value = errorMessage(err)
    }
  } finally {
    if (mySeq === seq) loading.value = false
  }
}

const { busy: reloadBusy, refresh: onReload } = useRefresh(() => load())
const spinning = computed(() => reloadBusy.value || loading.value)

watch(
  () => [props.groupId, props.connectorId, props.nodeId],
  () => {
    path.value = ''
    filter.value = ''
    selected.value = new Map()
    cursors.value = [undefined]
    pageAt.value = 0
    void load()
  },
  { immediate: true },
)
watch(path, () => {
  filter.value = ''
  cursors.value = [undefined]
  pageAt.value = 0
  void load()
})

// The listing endpoint has no search, so the filter narrows the loaded folder.
const visibleEntries = computed(() => {
  const needle = filter.value.trim().toLowerCase()
  if (!needle) return entries.value
  return entries.value.filter((entry) => entry.name.toLowerCase().includes(needle))
})

// Path segments only; the root is the breadcrumb's home icon.
const crumbs = computed(() => {
  const parts = path.value.split('/').filter(Boolean)
  const out: Array<{ label: string; path: string }> = []
  let acc = ''
  for (const part of parts) {
    acc = acc ? `${acc}/${part}` : part
    out.push({ label: part, path: acc })
  }
  return out
})

function open(entry: ConnectorEntry) {
  if (entry.kind !== 'dir') return
  path.value = entry.path.replace(/\/+$/, '')
}

function toggle(entry: ConnectorEntry, checked: boolean) {
  const next = new Map(selected.value)
  if (checked) next.set(entry.path, entry)
  else next.delete(entry.path)
  selected.value = next
}

const selectedList = computed(() => [...selected.value.values()])

function addSelected() {
  const files = selectedList.value.filter((entry) => entry.kind === 'file')
  const dirs = selectedList.value.filter((entry) => entry.kind === 'dir')
  if (!files.length && !dirs.length) return
  emit('add', { files, dirs })
  selected.value = new Map()
}

defineExpose({ reload: load })
</script>

<template>
  <div>
    <Notice v-if="unsupported" tone="warning">
      Browsing connector contents is not supported by this node yet.
    </Notice>
    <template v-else>
      <div class="flex items-center justify-between gap-2 pb-2">
        <nav class="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 text-xs" aria-label="Connector path">
          <button
            type="button"
            class="rounded p-1 transition-colors hover:bg-muted"
            :class="crumbs.length ? 'text-muted-foreground' : 'text-foreground'"
            title="Connector root"
            aria-label="Go to connector root"
            @click="path = ''"
          >
            <Home class="h-3.5 w-3.5" />
          </button>
          <template v-for="(crumb, index) in crumbs" :key="crumb.path">
            <PathSign class="mx-0.5 text-muted-foreground" />
            <button
              type="button"
              class="max-w-[10rem] truncate rounded px-1 py-0.5 font-mono transition-colors hover:bg-muted"
              :class="index === crumbs.length - 1 ? 'text-foreground' : 'text-muted-foreground'"
              @click="path = crumb.path"
            >
              {{ crumb.label }}
            </button>
          </template>
        </nav>
        <Input
          v-model="filter"
          class="h-8 w-44 shrink-0"
          placeholder="Find a file"
          aria-label="Find a file"
        />
        <RefreshButton :busy="spinning" size="xs" label="Reload" class="shrink-0" @click="onReload" />
      </div>

      <div class="overflow-hidden rounded-md border border-border">
        <p v-if="error" class="border-b border-border-subtle px-3 py-2 text-xs text-destructive">
          {{ error }} <button type="button" class="underline" @click="onReload">Retry</button>
        </p>
        <Notice v-if="gatewayError" tone="warning" class="rounded-none border-x-0 border-t-0">
          The files could not be listed: {{ gatewayError }}. Try again, or type the path.
        </Notice>
        <div class="max-h-[260px] overflow-y-auto">
          <Spinner v-if="loading && !entries.length" show-label label="Listing…" class="px-3 py-3" />
          <table v-else class="w-full text-sm">
            <tbody>
              <tr v-for="entry in visibleEntries" :key="entry.path" class="border-t border-border-subtle first:border-t-0 hover:bg-muted/30">
                <td v-if="selectable" class="whitespace-nowrap px-2 py-1.5">
                  <template v-if="checkedPaths?.has(entry.path)">
                    <input
                      type="checkbox"
                      class="accent-primary"
                      checked
                      disabled
                      :aria-label="`${entry.name} is already in the bucket`"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      class="ml-1 h-6 px-1.5 text-xs"
                      :aria-pressed="selected.has(entry.path)"
                      @click="toggle(entry, !selected.has(entry.path))"
                    >
                      {{ selected.has(entry.path) ? 'Cancel' : 'Restage' }}
                    </Button>
                  </template>
                  <input
                    v-else
                    type="checkbox"
                    class="accent-primary"
                    :checked="selected.has(entry.path)"
                    :aria-label="`Select ${entry.name}`"
                    @change="toggle(entry, ($event.target as HTMLInputElement).checked)"
                  />
                </td>
                <td class="px-2 py-1.5">
                  <button
                    v-if="entry.kind === 'dir'"
                    type="button"
                    class="flex items-center gap-2 text-left text-xs text-foreground hover:underline"
                    @click="open(entry)"
                  >
                    <Folder class="h-4 w-4 shrink-0 text-primary" /> {{ entry.name }}/
                  </button>
                  <span v-else class="flex items-center gap-2 text-xs">
                    <ObjectIcon :name="entry.name" class="h-4 w-4" /> <span class="truncate">{{ entry.name }}</span>
                  </span>
                </td>
                <td class="px-2 py-1.5 text-right font-mono text-xs text-muted-foreground">
                  {{ entry.kind === 'file' && entry.size !== undefined ? formatBytes(entry.size) : '-' }}
                </td>
                <td class="px-2 py-1.5 text-right text-xs text-muted-foreground">
                  {{ entry.modified_ms ? relativeTime(new Date(entry.modified_ms).toISOString()) : '-' }}
                </td>
              </tr>
              <tr v-if="!loading && !entries.length && !gatewayError && !error">
                <td :colspan="selectable ? 4 : 3" class="px-3 py-6 text-center text-xs text-muted-foreground">This folder is empty.</td>
              </tr>
              <tr v-else-if="!loading && !visibleEntries.length && !gatewayError && !error">
                <td :colspan="selectable ? 4 : 3" class="px-3 py-6 text-center text-xs text-muted-foreground">No entries match.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="pageAt > 0 || nextCursor || truncated" class="flex items-center justify-between gap-2 border-t border-border-subtle px-3 py-1.5 text-xs text-muted-foreground">
          <span>{{ nextCursor || pageAt > 0 ? `Page ${pageAt + 1} of this folder` : 'More entries follow, but the source names no next page. Open a folder to narrow it down.' }}</span>
          <span v-if="nextCursor || pageAt > 0" class="flex gap-1">
            <Button variant="outline" size="sm" :disabled="pageAt === 0 || loading" @click="previousPage">Previous</Button>
            <Button variant="outline" size="sm" :disabled="!nextCursor || loading" @click="nextPage">Next</Button>
          </span>
        </div>
      </div>

      <div v-if="selectable" class="mt-2 flex items-center justify-between gap-2">
        <span class="text-xs text-muted-foreground">
          {{ selectedList.length ? `${selectedList.length} selected` : checkedPaths?.size ? 'Existing references are checked; use Restage to add one to the basket.' : 'Select files or folders to import.' }}
        </span>
        <Button size="sm" :disabled="!selectedList.length" @click="addSelected">
          Add {{ selectedList.length || '' }} to basket
          <span v-if="selectedList.some((entry) => entry.kind === 'dir')" class="ml-1 text-xs font-normal text-muted-foreground">incl. folders</span>
        </Button>
      </div>
    </template>
  </div>
</template>
