<script setup lang="ts">
// Writes the file server kept for a bucket but could not publish. A bucket admin publishes one as a
// new version, under its own name or a separate one, or discards it. Every call goes to the bucket's node.
import { computed, ref, watch } from 'vue'
import { ArchiveRestore, Plus, RotateCw, Send, Trash2 } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import CreateKeyDialog from '@/components/desktop/CreateKeyDialog.vue'
import { useListNodes } from '@/components/settings/nodeLists'
import { useAruna } from '@/composables/useAruna'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { usePagedList } from '@/composables/usePagedList'
import { useS3 } from '@/composables/useS3'
import { useUserDirectory } from '@/composables/useUserDirectory'
import {
  ApiError,
  discardRetained,
  listBucketObjects,
  listRetained,
  publishRetained,
  readAll,
  type RetainedWrite,
  type S3CredentialSummary,
} from '@/lib/api'
import { createDeviceCredential, listDeviceCredentials } from '@/lib/deviceApi'
import { bucketKeys, discardEach, REASONS, refusal, type MountTarget } from '@/lib/mounts/rules'
import { formatBytes, formatDate, formatDateTime, truncateMiddle } from '@/lib/utils'

const props = defineProps<{ open: boolean; target: MountTarget | null }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const { myGroups } = useAruna()
const { resolveUsers, cachedUser } = useUserDirectory()
const listNodes = useListNodes()
const { shown: featureShown } = usePortalFeatures()
const node = computed(() => {
  const id = props.target?.nodeId
  return (id ? listNodes.value.find((entry) => entry.nodeId === id) : listNodes.value.find((entry) => entry.local)) ?? null
})
const nodeName = computed(() => node.value?.label ?? 'its node')
const groupName = computed(() => myGroups.value.find((entry) => entry.id === props.target?.groupId)?.name ?? 'this group')

const keys = ref<S3CredentialSummary[] | null>(null)
const keyError = ref<string | null>(null)
const keyId = ref('')
const items = ref<RetainedWrite[] | null>(null)
const readAt = ref<Date | null>(null)
const listError = ref<string | null>(null)
const forbidden = ref(false)
const loading = ref(false)
const find = ref('')
const reason = ref('')
const note = ref<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null)
let reads = 0

const keyOptions = computed(() => (keys.value ?? []).map((key) => ({ value: key.access_key_id, label: `${key.access_key_id}${key.expires_at ? `, expires ${formatDate(new Date(key.expires_at))}` : ''}` })))

async function loadKeys(): Promise<void> {
  const mine = ++reads
  keys.value = null
  keyError.value = null
  items.value = null
  const at = node.value
  if (!props.open || !props.target || !at) return
  try {
    const found = await listDeviceCredentials({ baseUrl: at.client.baseUrl ?? '', token: at.client.token })
    if (mine !== reads) return
    keys.value = bucketKeys(found, props.target.groupId, Date.now())
    if (!keys.value.some((key) => key.access_key_id === keyId.value)) keyId.value = keys.value[0]?.access_key_id ?? ''
    await loadList()
  } catch (cause) {
    if (mine === reads) keyError.value = refusal(cause)
  }
}

async function loadList(): Promise<void> {
  const mine = ++reads
  const at = node.value
  const target = props.target
  const key = keyId.value
  items.value = null
  listError.value = null
  forbidden.value = false
  if (!at || !target || !key) return
  loading.value = true
  try {
    const found = await readAll((cursor) => listRetained(target.bucket, key, at.client, cursor))
    if (mine !== reads) return
    items.value = found
    readAt.value = new Date()
    void resolveUsers(found.map((item) => item.owner))
  } catch (cause) {
    if (mine !== reads) return
    forbidden.value = cause instanceof ApiError && cause.status === 403
    listError.value = refusal(cause, { 404: `The bucket ${target.bucket} is not on ${nodeName.value}.` })
  } finally {
    if (mine === reads) loading.value = false
  }
}

watch([() => props.open, () => props.target?.bucket, () => props.target?.nodeId], ([open]) => {
  note.value = null
  find.value = ''
  reason.value = ''
  if (open) void loadKeys()
  else reads++
}, { immediate: true })

const shown = computed(() => (items.value ?? []).filter((item) => (!find.value || item.key.toLowerCase().includes(find.value.toLowerCase())) && (!reason.value || item.reason === reason.value)))
const chips = computed(() => {
  const counts = new Map<string, number>()
  for (const item of items.value ?? []) counts.set(item.reason ?? '', (counts.get(item.reason ?? '') ?? 0) + 1)
  return [{ value: '', label: 'All', count: items.value?.length ?? 0 }, ...Object.entries(REASONS).filter(([value]) => counts.get(value)).map(([value, entry]) => ({ value, label: entry.label, count: counts.get(value)! }))]
})
const { page, pageSize, shown: rows, paged } = usePagedList(shown)
watch([find, reason], () => (page.value = 1))
const owner = (id: string) => cachedUser(id)?.name ?? truncateMiddle(id, 8, 10)

// Publish: the head at the destination is read first and named as the fence.
const publishing = ref<RetainedWrite | null>(null)
const destination = ref<'own' | 'other'>('other')
const otherKey = ref('')
/** `gone`: a deleted file left its marker at the name, or whether one did is unknown. */
const head = ref<{ key: string; version: string | null; gone?: 'deleted' | 'unknown'; error?: string } | null>(null)
const publishBusy = ref(false)
const publishError = ref<string | null>(null)
let heads = 0

const destinationKey = computed(() => (destination.value === 'own' ? publishing.value?.key ?? '' : otherKey.value.trim()))
const s3 = useS3()
/** The delete marker that is the newest version of a name: only the list of versions shows it. */
async function readMarker(target: MountTarget, name: string): Promise<{ version: string | null; gone?: 'deleted' | 'unknown' }> {
  try {
    await s3.activateContext(target.nodeId, target.groupId)
    const { versions } = await s3.listObjectVersions(target.bucket, name, target.nodeId)
    const newest = versions.find((entry) => entry.isLatest)
    return newest?.deleteMarker ? { version: newest.versionId, gone: 'deleted' } : { version: null }
  } catch {
    // The node still refuses a publish over a head that nobody named.
    return { version: null, gone: 'unknown' }
  }
}
async function readHead(): Promise<void> {
  const mine = ++heads
  const at = node.value
  const name = destinationKey.value
  head.value = null
  const target = props.target
  if (!at || !target || !name) return
  try {
    const page = await listBucketObjects(target.bucket, { prefix: name, limit: 1 }, at.client)
    const found = page.objects.find((object) => object.key === name)
    const newest = found ? { version: found.version_id } : await readMarker(target, name)
    if (mine === heads) head.value = { key: name, ...newest }
  } catch (cause) {
    if (mine === heads) head.value = { key: name, version: null, error: refusal(cause) }
  }
}
watch(destinationKey, () => void readHead())

function startPublish(item: RetainedWrite): void {
  publishing.value = item
  otherKey.value = `recovered/${item.key}`
  destination.value = 'other'
  publishError.value = null
  void readHead()
}

async function publish(): Promise<void> {
  const item = publishing.value
  const at = node.value
  const target = props.target
  const seen = head.value
  if (!item || !at || !target || !seen || seen.error || seen.key !== destinationKey.value || publishBusy.value) return
  publishBusy.value = true
  publishError.value = null
  try {
    const done = await publishRetained(
      target.bucket,
      item.stage_id,
      { access_key: keyId.value, generation: item.generation, ...(seen.version ? { expected_head: seen.version } : {}), ...(destination.value === 'other' ? { destination_key: seen.key } : {}) },
      at.client,
    )
    publishing.value = null
    note.value = { tone: 'success', text: `Published ${done.key} as a new version.` }
    await loadList()
  } catch (cause) {
    publishError.value = refusal(cause, {
      404: 'This retained write is gone. Read the list again.',
      409: 'The retained write or the file at this name changed since you looked. Read the list again and check once more.',
      403: 'The node refused: your key must be of this node and allowed to write at this name.',
    })
  } finally {
    publishBusy.value = false
  }
}

// Discard one, or every file the list shows now; each is sent once and the result names what stayed.
const discarding = ref<RetainedWrite[] | null>(null)
const discardBusy = ref(false)
async function discard(): Promise<void> {
  const list = discarding.value
  const at = node.value
  const target = props.target
  if (!list || !at || !target) return
  discardBusy.value = true
  note.value = await discardEach(list, (item) => discardRetained(target.bucket, item, keyId.value, at.client), nodeName.value)
  discardBusy.value = false
  discarding.value = null
  reason.value = ''
  await loadList()
}

const keyOpen = ref(false)
// A new key's secret shows once, here, where the node handed it out; closing the dialog forgets it.
const fresh = ref<{ accessKeyId: string; secret: string } | null>(null)
watch(() => props.open, (open) => {
  if (!open) fresh.value = null
})
const createKey = computed(() => {
  const at = node.value
  if (!at) return undefined
  return (groupId: string, seconds: number) => createDeviceCredential({ group_id: groupId, expires_in_seconds: seconds }, { baseUrl: at.client.baseUrl ?? '', token: at.client.token })
})
async function onKey(made: { accessKeyId: string; secret: string }): Promise<void> {
  fresh.value = { accessKeyId: made.accessKeyId, secret: made.secret }
  keyId.value = made.accessKeyId
  await loadKeys()
}
</script>

<template>
  <Dialog :open="props.open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-6xl">
      <DialogHeader>
        <DialogTitle :icon="ArchiveRestore">Retained writes</DialogTitle>
        <DialogDescription v-if="props.target">{{ props.target.bucket }} on {{ nodeName }}. Writes the file server kept but could not publish.</DialogDescription>
      </DialogHeader>

      <div v-if="props.target" class="space-y-4">
        <div class="flex flex-wrap items-end gap-3">
          <label class="block min-w-[16rem] flex-1 space-y-1">
            <span class="text-xs font-medium text-foreground">Access key to use</span>
            <Select v-if="keys?.length" v-model="keyId" :options="keyOptions" aria-label="Access key to use" @update:model-value="loadList" />
            <p v-else-if="!keys && !keyError" class="text-xs text-muted-foreground">Loading keys…</p>
          </label>
          <span v-if="keys?.length" class="pb-2 text-xs text-muted-foreground">One of your keys from {{ nodeName }}.</span>
        </div>
        <Notice v-if="keyError" tone="error">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span>{{ keyError }} Your keys of {{ nodeName }} are unknown.</span>
            <Button variant="outline" size="sm" @click="loadKeys"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
          </div>
        </Notice>
        <Notice v-else-if="keys && !keys.length" tone="info">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span>Only a long-lived S3 key of {{ groupName }} on {{ nodeName }} reads retained writes, and you have none.</span>
            <Button v-if="featureShown('s3-keys') && createKey" variant="outline" size="sm" @click="keyOpen = true"><Plus class="h-3.5 w-3.5" /> New key</Button>
          </div>
        </Notice>

        <Notice v-if="fresh" tone="success">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span>Your new key {{ fresh.accessKeyId }} is ready. Copy its secret now. It is not shown again.</span>
            <span class="flex min-w-0 items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5">
              <span class="font-mono text-xs [overflow-wrap:anywhere]">{{ fresh.secret }}</span>
              <CopyButton :value="fresh.secret" label="Copy secret" />
            </span>
          </div>
        </Notice>
        <Notice v-if="note" :tone="note.tone">{{ note.text }}</Notice>

        <template v-if="keyId">
          <p class="text-xs text-muted-foreground">
            When a file is deleted, replaced or changed elsewhere while a computer still writes to it, the file server keeps those writes here. Publish one to make it a new version, or discard it.
          </p>
          <div v-if="loading" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner label="Reading retained writes" /> Reading retained writes…</div>
          <Notice v-else-if="listError" :tone="forbidden ? 'warning' : 'error'">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span v-if="forbidden">Only bucket admins see retained writes. The node refused this key: it must be yours, of this node, and allowed to copy in {{ props.target.bucket }}.</span>
              <span v-else>{{ listError }} The retained writes are unknown.</span>
              <Button v-if="!forbidden" variant="outline" size="sm" @click="loadList"><RotateCw class="h-3.5 w-3.5" /> Try again</Button>
            </div>
          </Notice>
          <p v-else-if="items && !items.length" class="rounded-md border border-border px-4 py-6 text-center text-sm text-muted-foreground">
            No retained writes. {{ nodeName }} listed none for {{ props.target.bucket }} at {{ readAt ? formatDateTime(readAt) : '' }}.
          </p>
          <div v-else-if="items" class="overflow-hidden rounded-md border border-border">
            <div class="flex flex-wrap items-center gap-2 border-b border-border-subtle px-3 py-2">
              <Input v-model="find" placeholder="Find a file" aria-label="Find a file" class="h-8 w-full sm:w-72" />
              <FilterChips v-model="reason" :options="chips" aria-label="Why kept" />
              <span class="flex-1" />
              <Button v-if="shown.length > 1" variant="outline" size="sm" @click="discarding = shown"><Trash2 class="h-3.5 w-3.5" /> Discard {{ shown.length }} shown</Button>
            </div>
            <div class="relative min-w-0 overflow-x-auto">
              <table class="data-table w-full">
                <thead>
                  <tr>
                    <th class="px-3 py-2 text-left font-semibold">File</th>
                    <th class="px-3 py-2 text-left font-semibold">Why kept</th>
                    <th class="px-3 py-2 text-left font-semibold">Written by</th>
                    <th class="px-3 py-2 text-right font-semibold">Size</th>
                    <th class="px-3 py-2 text-left font-semibold">Last write</th>
                    <th class="px-3 py-2"><span class="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="item in rows" :key="item.stage_id" class="border-t border-border-subtle">
                    <td class="px-3 py-2 font-mono text-xs text-foreground [overflow-wrap:anywhere]" :title="item.stage_id">{{ item.key }}</td>
                    <td class="px-3 py-2" :title="REASONS[item.reason ?? '']?.text">
                      <StatusPill :state="REASONS[item.reason ?? '']?.label ?? 'Not stated'" tone="attention" />
                    </td>
                    <td class="px-3 py-2 text-xs text-muted-foreground">{{ owner(item.owner) }}</td>
                    <td class="whitespace-nowrap px-3 py-2 text-right text-xs tabular-nums text-muted-foreground">{{ formatBytes(item.logical_size) }}</td>
                    <td class="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground" :title="formatDateTime(new Date(item.updated_at_ms))">{{ formatDate(new Date(item.updated_at_ms)) }}</td>
                    <td class="px-3 py-2">
                      <div class="flex justify-end gap-1">
                        <IconButton :label="`Publish ${item.key}`" @click="startPublish(item)"><Send class="h-4 w-4" /></IconButton>
                        <IconButton :label="`Discard ${item.key}`" @click="discarding = [item]"><Trash2 class="h-4 w-4" /></IconButton>
                      </div>
                    </td>
                  </tr>
                  <tr v-if="!rows.length"><td colspan="6" class="px-3 py-6 text-center text-xs text-muted-foreground">No file matches.</td></tr>
                </tbody>
              </table>
            </div>
            <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" :total="shown.length" class="border-t border-border-subtle" />
          </div>
        </template>
      </div>

      <DialogFooter class="sm:items-center">
        <span v-if="items?.length && readAt" class="text-xs text-muted-foreground sm:mr-auto">Read {{ formatDateTime(readAt) }}</span>
        <Button v-if="keyId" variant="outline" :disabled="loading" @click="loadList"><RotateCw class="h-4 w-4" /> Read again</Button>
        <Button @click="emit('update:open', false)">Close</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <Dialog :open="Boolean(publishing)" @update:open="(value: boolean) => { if (!value) publishing = null }">
    <DialogContent class="max-w-md">
      <DialogHeader>
        <DialogTitle :icon="Send">Publish as a new version</DialogTitle>
        <DialogDescription v-if="publishing">{{ publishing.key }}, {{ formatBytes(publishing.logical_size) }}, {{ REASONS[publishing.reason ?? '']?.label ?? 'Not stated' }}.</DialogDescription>
      </DialogHeader>
      <fieldset v-if="publishing" class="space-y-3">
        <legend class="mb-2 text-xs font-medium text-foreground">Publish to</legend>
        <label class="flex items-center gap-2 text-sm"><input v-model="destination" type="radio" value="own" /> Its own name</label>
        <label class="flex items-center gap-2 text-sm"><input v-model="destination" type="radio" value="other" /> A separate name</label>
        <Input v-if="destination === 'other'" v-model="otherKey" class="font-mono" spellcheck="false" aria-label="Separate name" />
        <p class="text-xs text-muted-foreground" role="status">
          <template v-if="!destinationKey">Enter a name.</template>
          <template v-else-if="!head || head.key !== destinationKey">Looking for a file at this name…</template>
          <template v-else-if="head.error">{{ head.error }} Whether a file is at this name is unknown.</template>
          <template v-else-if="head.gone === 'deleted'">The file at this name was deleted. Publishing writes a new version.</template>
          <template v-else-if="head.gone">No file is at this name now. Whether one was deleted there could not be read.</template>
          <template v-else-if="head.version">A file is at this name. Publishing writes a new version over it.</template>
          <template v-else>Nothing is at this name now.</template>
        </p>
        <p class="text-xs text-muted-foreground">Quota, placement and encryption apply as to any other write.</p>
        <Notice v-if="publishError" tone="error">{{ publishError }}</Notice>
      </fieldset>
      <DialogFooter>
        <Button variant="outline" @click="publishing = null">Cancel</Button>
        <Button :disabled="publishBusy || !head || Boolean(head.error) || head.key !== destinationKey" @click="publish">
          <Spinner v-if="publishBusy" label="Publishing" class="text-current" /> Publish
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <ConfirmDialog
    :open="Boolean(discarding)"
    :title="discarding?.length === 1 ? 'Discard this write' : `Discard ${discarding?.length ?? 0} retained writes`"
    :description="discarding ? `The retained data of ${discarding.length === 1 ? discarding[0]!.key : `these ${discarding.length} files`} (${formatBytes(discarding.reduce((sum, item) => sum + item.logical_size, 0))}) is deleted. You cannot undo this.` : ''"
    :confirm-label="discarding?.length === 1 ? 'Discard' : `Discard ${discarding?.length ?? 0}`"
    :busy="discardBusy"
    @update:open="(value: boolean) => { if (!value && !discardBusy) discarding = null }"
    @confirm="discard"
  />
  <CreateKeyDialog v-model:open="keyOpen" :create="createKey" @created="onKey" />
</template>
