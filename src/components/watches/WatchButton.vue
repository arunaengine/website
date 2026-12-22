<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogTrigger from '@/components/ui/DialogTrigger.vue'
import Notice from '@/components/ui/Notice.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Popover from '@/components/ui/Popover.vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import { Bell, BellRing, Eye, EyeOff } from '@lucide/vue'
import { useAruna } from '@/composables/useAruna'
import { useWatches } from '@/composables/useWatches'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { ApiError } from '@/lib/api'
import {
  eventsFor,
  isSyncEventKind,
  parseWatchPath,
  watchEventLabel,
  WATCH_DELIVERY_NOTE,
  type WatchEventKind,
} from '@/lib/watches'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { parseArunaArn } from '@/lib/sync'
import { errorMessage, truncateMiddle } from '@/lib/utils'

// "Watch this" affordance for one canonical prefix. The surface decides the
// namespace and therefore the offered events: a bucket folder watches uploads
// and syncs out of it, a dataset path watches datasets created under it.
const props = defineProps<{
  surface: 'bucket' | 'dataset'
  pathPrefix: string
  resourceLabel: string
  // Owning group of the browsed folder or of the dataset; without it no prefix
  // can be built and the button says why instead of disappearing.
  groupId?: string | null
  size?: 'sm' | 'default'
  // A small bell that opens a popover, where a watch can also change its events.
  bell?: boolean
  // Shows "Notify me" next to the bell, with this class on the text.
  labelClass?: string
  // No button of its own: a menu item opens the dialog through `show`.
  hideTrigger?: boolean
}>()

const NO_SYNC_REASON = 'This folder is not the source of a sync'
const SYNC_UNKNOWN_REASON = 'Could not check for a sync'

const {
  available: watchesAvailable,
  creating,
  deletingIds,
  ensureLoaded,
  createWatch,
  deleteWatch,
  findWatch,
  removePending,
  notePending,
  startAction,
} = useWatches()
const { myGroups, discoverableGroups, listSyncRelationships } = useAruna()
const { shown } = usePortalFeatures()
const realmNodes = useRealmNodes()
const available = computed(() => watchesAvailable.value && shown('watches'))
const { writesDisabled } = useConnectivity()

const isData = computed(() => props.surface === 'bucket')
const primaryKind = computed<WatchEventKind>(() =>
  isData.value ? 'data_uploaded' : 'metadata_created',
)
const offered = computed(() => eventsFor(isData.value ? 's3' : 'meta'))
const parsed = computed(() => parseWatchPath(props.pathPrefix))

const open = ref(false)
const dialogError = ref<string | null>(null)
const selected = ref<WatchEventKind[]>([primaryKind.value])
const syncSource = ref(false)
const checkingSync = ref(false)
const syncUnknown = ref(false)

const existing = computed(() => findWatch(props.pathPrefix))
const watching = computed(() => Boolean(existing.value))
// One Watch, Save or Stop at a time: set before the first await, so a second click is ignored.
const working = ref(false)
const busy = computed(
  () => working.value || creating.value || Boolean(existing.value && deletingIds.value.includes(existing.value.id)),
)

// Missing pieces are named rather than hidden: the folder needs a group and a
// resolvable endpoint node, the dataset a group and a catalog path.
const unavailableReason = computed(() => {
  if (props.pathPrefix) return null
  if (!props.groupId) {
    return isData.value
      ? 'Pick a group to watch this folder'
      : 'The group owning this dataset is not known yet'
  }
  return isData.value
    ? 'Uploads to this node cannot be watched from here'
    : 'This dataset has no catalog path to watch yet'
})

const groupName = computed(() => {
  const groupId = parsed.value?.groupId ?? props.groupId ?? ''
  if (!groupId) return 'this group'
  const known = [...myGroups.value, ...discoverableGroups.value].find((g) => g.id === groupId)
  return known?.name ?? truncateMiddle(groupId)
})

const scopeLabel = computed(() => {
  if (isData.value) return `${parsed.value?.bucket ?? ''}/${parsed.value?.prefix ?? ''}`
  return parsed.value?.prefix ?? ''
})

const title = computed(() => {
  if (isData.value) return watching.value ? 'Watching this folder' : 'Watch this folder'
  return watching.value ? 'Watching this path for new datasets' : 'Watch this path for new datasets'
})

const description = computed(() =>
  isData.value
    ? 'Get notified about new uploads under this folder, your own included. Delivery can lag a few seconds.'
    : 'Get notified when a new dataset is created under this path. It does not notify you about edits to this dataset.',
)

function reasonFor(kind: WatchEventKind): string | null {
  if (!isSyncEventKind(kind)) return null
  if (checkingSync.value) return 'Checking the syncs of this folder…'
  if (syncUnknown.value) return SYNC_UNKNOWN_REASON
  return syncSource.value ? null : NO_SYNC_REASON
}

onMounted(() => void ensureLoaded())

// Sync events fire under the source prefix only, so the two kinds stay
// disabled until this folder is known to be the source of a relationship.
async function checkSyncSource() {
  const bucket = parsed.value?.bucket
  if (!isData.value || !bucket) return
  checkingSync.value = true
  syncUnknown.value = false
  // The node that holds the bucket knows its syncs; a node without an API URL cannot be asked.
  const nodeId = parsed.value?.nodeId
  const remote = Boolean(nodeId) && !realmNodes.isLocalNode(nodeId)
  const baseUrl = remote ? realmNodes.nodeById(nodeId)?.apiBase : null
  try {
    if (remote && !baseUrl) throw new Error('The node of this bucket has no API URL.')
    const relationships = await listSyncRelationships({ bucket, direction: 'out' }, baseUrl ? { baseUrl } : {})
    // The node files a sync's events under its source prefix, so only a sync of this folder
    // or of a folder below it reaches a watch here.
    const folder = parsed.value?.prefix ?? ''
    syncSource.value = relationships.outgoing.some((rel) => parseArunaArn(rel.source)?.prefix.startsWith(folder) ?? false)
  } catch {
    syncSource.value = false
    syncUnknown.value = true
  } finally {
    checkingSync.value = false
  }
}

function onOpenChange(value: boolean) {
  open.value = value
  if (!value) return
  dialogError.value = null
  selected.value = props.bell && existing.value ? [...existing.value.events] as WatchEventKind[] : [primaryKind.value]
  if (isData.value && (props.bell || !watching.value)) void checkSyncSource()
}

defineExpose({ show: () => onOpenChange(true), watching, available: computed(() => available.value && !unavailableReason.value) })

const unchanged = computed(() => {
  const events = existing.value?.events ?? []
  return events.length === selected.value.length && selected.value.every((kind) => events.includes(kind))
})

// The node has no edit call: the new watch is created before the old one goes.
async function exclusive(work: () => Promise<void>) {
  if (working.value) return
  working.value = true
  try {
    await work()
  } finally {
    working.value = false
  }
}

// Every action keeps the session, folder and events it started with, and stops
// after any await once they no longer hold.
function begin() {
  const prefix = props.pathPrefix
  return { action: startAction(prefix, () => props.pathPrefix === prefix), events: [...selected.value] }
}

// Old watches still waiting for their delete go first, before another replacement.
const onSave = () => exclusive(async () => {
  const current = existing.value
  if (!current || !selected.value.length) return
  const { action, events } = begin()
  const changed = !unchanged.value
  dialogError.value = null
  try {
    await removePending(action)
    if (changed) {
      await createWatch(action.pathPrefix, events, action.client)
      // The replaced watch is recorded first, so a stop right here still cleans it up later.
      notePending(action, [current.id])
      action.check()
      await removePending(action)
    }
    open.value = false
  } catch (err) {
    dialogError.value = errorMessage(err)
  }
})

const onCreate = () => exclusive(async () => {
  if (!selected.value.length) return
  const { action, events } = begin()
  dialogError.value = null
  try {
    await createWatch(action.pathPrefix, events, action.client)
    action.check()
    open.value = false
  } catch (err) {
    dialogError.value =
      err instanceof ApiError && err.status === 403
        ? 'You need read access to watch this'
        : errorMessage(err)
  }
})

// Stopping removes the current watch and every old one still pending; failures stay.
const onDelete = () => exclusive(async () => {
  const id = existing.value?.id
  if (!id) return
  const { action } = begin()
  dialogError.value = null
  let failure: unknown = null
  try {
    await deleteWatch(id, action.client).catch((err) => (failure = err))
    action.check()
    await removePending(action).catch((err) => {
      if (err instanceof DOMException) throw err
      failure ??= err
    })
    if (failure) throw failure
    open.value = false
  } catch (err) {
    dialogError.value = errorMessage(err)
  }
})
</script>

<template>
  <Tooltip v-if="available && unavailableReason && !hideTrigger" :label="unavailableReason">
    <span class="inline-flex">
      <Button
        variant="ghost"
        :size="bell ? (labelClass === undefined ? 'icon' : 'sm') : size ?? 'default'"
        :class="bell && labelClass === undefined ? 'h-8 w-8' : undefined"
        disabled
        :title="unavailableReason"
        :aria-label="bell && labelClass === undefined ? title : undefined"
      >
        <template v-if="bell"><Bell class="h-4 w-4" /><span v-if="labelClass !== undefined" :class="labelClass">Watch</span></template>
        <template v-else><Eye class="h-4 w-4" /><span :class="labelClass">Watch</span></template>
      </Button>
    </span>
  </Tooltip>

  <Popover v-else-if="available && bell" :open="open" align="end" @update:open="onOpenChange">
    <Button
      variant="ghost"
      :size="labelClass === undefined ? 'icon' : 'sm'"
      :class="labelClass === undefined ? 'h-8 w-8' : undefined"
      :aria-pressed="watching"
      :aria-label="labelClass === undefined ? title : undefined"
      :title="watching ? `You are watching this ${isData ? 'folder' : 'path'}` : title"
    >
      <BellRing v-if="watching" class="h-4 w-4 text-primary" />
      <Bell v-else class="h-4 w-4" />
      <span v-if="labelClass !== undefined" :class="labelClass">{{ watching ? 'Watching' : 'Watch' }}</span>
    </Button>
    <template #content>
      <p class="text-sm font-semibold text-foreground">{{ title }}</p>
      <p class="mt-0.5 truncate font-mono text-xs text-muted-foreground" :title="resourceLabel">{{ resourceLabel }}</p>
      <fieldset class="mt-3 space-y-2">
        <legend class="text-xs font-medium text-foreground">Notify me about</legend>
        <label
          v-for="info in offered"
          :key="info.kind"
          class="mt-2 flex items-start gap-2 text-sm"
          :class="reasonFor(info.kind) ? 'opacity-60' : ''"
        >
          <input
            v-model="selected"
            type="checkbox"
            :value="info.kind"
            :disabled="Boolean(reasonFor(info.kind))"
            class="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-border accent-primary"
          />
          <span>
            <span class="font-medium text-foreground">{{ info.label }}</span>
            <span class="block text-xs text-muted-foreground">{{ info.description }}</span>
            <span v-if="reasonFor(info.kind)" class="block text-xs text-muted-foreground">{{ reasonFor(info.kind) }}</span>
          </span>
        </label>
      </fieldset>
      <p class="mt-3 text-xs text-muted-foreground">Shown under the bell in the top bar.</p>
      <Notice v-if="dialogError" tone="error" class="mt-3">{{ dialogError }}</Notice>
      <div class="mt-3 flex justify-end gap-2">
        <template v-if="watching">
          <Button
            variant="outline"
            size="sm"
            class="text-destructive hover:text-destructive"
            :disabled="busy || writesDisabled"
            :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
            @click="onDelete"
          >
            {{ busy ? 'Stopping…' : 'Stop watching' }}
          </Button>
          <Button
            size="sm"
            :disabled="busy || !selected.length || writesDisabled"
            :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
            @click="onSave"
          >
            Save
          </Button>
        </template>
        <template v-else>
          <Button variant="outline" size="sm" @click="open = false">Cancel</Button>
          <Button
            size="sm"
            :disabled="busy || !selected.length || writesDisabled"
            :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
            @click="onCreate"
          >
            {{ busy ? 'Creating…' : 'Watch' }}
          </Button>
        </template>
      </div>
    </template>
  </Popover>

  <Dialog v-else-if="available" :open="open" @update:open="onOpenChange">
    <DialogTrigger v-if="!hideTrigger" as-child>
      <Button
        variant="outline"
        :size="size ?? 'default'"
        :aria-pressed="watching"
        :title="watching ? `You are watching this ${isData ? 'folder' : 'path'}` : title"
      >
        <component :is="watching ? EyeOff : Eye" class="h-4 w-4" :class="watching ? 'text-primary' : ''" />
        {{ watching ? 'Watching' : 'Watch' }}
      </Button>
    </DialogTrigger>
    <DialogContent class="max-w-md">
      <DialogHeader>
        <DialogTitle>{{ title }}</DialogTitle>
        <DialogDescription>{{ description }}</DialogDescription>
      </DialogHeader>

      <div class="space-y-3">
        <!-- Human identity first; the canonical path is a technical detail. -->
        <div class="surface-muted px-3 py-2.5">
          <div class="text-xs text-muted-foreground">
            {{ isData ? 'Watched folder' : 'Watched path' }}
          </div>
          <div class="mt-1 truncate text-sm font-medium text-foreground" :title="resourceLabel">{{ resourceLabel }}</div>
          <p class="mt-1 flex flex-wrap items-center gap-1 text-xs leading-relaxed text-muted-foreground">
            <template v-if="isData">
              <span>New uploads to {{ scopeLabel }} on</span>
              <NodeLabel v-if="parsed?.nodeId" :node-id="parsed.nodeId" size="sm" />
              <span v-else>this node</span>
            </template>
            <span v-else-if="scopeLabel">New datasets under {{ groupName }} / {{ scopeLabel }}</span>
            <span v-else>New datasets anywhere in {{ groupName }}</span>
          </p>
          <details class="mt-1.5">
            <summary class="cursor-pointer select-none text-xs text-muted-foreground/80 hover:text-foreground">Technical path</summary>
            <code class="mt-1 block break-all font-mono text-xs text-muted-foreground">{{ pathPrefix }}</code>
          </details>
        </div>

        <fieldset v-if="!watching">
          <legend class="text-xs font-medium text-foreground">Events</legend>
          <div class="mt-2 space-y-2">
            <label
              v-for="info in offered"
              :key="info.kind"
              class="flex items-start gap-2 text-sm"
              :class="reasonFor(info.kind) ? 'opacity-60' : ''"
            >
              <input
                v-model="selected"
                type="checkbox"
                :value="info.kind"
                :disabled="Boolean(reasonFor(info.kind))"
                class="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-border accent-primary"
              />
              <span>
                <span class="font-medium text-foreground">{{ info.label }}</span>
                <span class="block text-xs text-muted-foreground">{{ info.description }}</span>
                <span v-if="reasonFor(info.kind)" class="block text-xs text-muted-foreground">{{ reasonFor(info.kind) }}</span>
              </span>
            </label>
          </div>
        </fieldset>

        <p v-else class="text-sm text-muted-foreground">
          Watching <span class="font-medium text-foreground">{{ resourceLabel }}</span> for
          {{ (existing?.events ?? []).map(watchEventLabel).join(', ').toLowerCase() }}.
        </p>

        <Notice v-if="dialogError" tone="error">{{ dialogError }}</Notice>
        <Notice tone="info">{{ WATCH_DELIVERY_NOTE }} Settings, Watched resources lists all of them.</Notice>
      </div>

      <DialogFooter>
        <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
        <Button
          v-if="watching"
          variant="destructive"
          :disabled="busy || writesDisabled"
          :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
          @click="onDelete"
        >
          {{ busy ? 'Stopping…' : 'Stop watching' }}
        </Button>
        <Button
          v-else
          :disabled="busy || !selected.length || writesDisabled"
          :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
          @click="onCreate"
        >
          {{ busy ? 'Creating…' : 'Watch' }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
