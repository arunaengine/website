<script setup lang="ts">
// "Add files to My files": a bucket of the top bar's group or one shared with it, then files and
// folders in it, listed by the node that holds the bucket. Only links are stored; nothing is copied.
import { computed, ref, watch } from 'vue'
import { Database, FolderPlus } from '@lucide/vue'
import RemoteObjectPicker, { type RemotePick } from '@/components/compute/RemoteObjectPicker.vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAllBuckets } from '@/composables/useAllBuckets'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { formatCount } from '@/lib/formatCount'
import type { ListedBucket } from '@/lib/distribution'
import { useMyFiles, type LinkTarget } from '../myfiles'

const props = defineProps<{ open: boolean; groupId: string | null; collection?: string | null }>()
const emit = defineEmits<{ 'update:open': [value: boolean] }>()

const files = useMyFiles()
const { displayName } = useRealmNodes()
const query = ref('')
const group = computed(() => props.groupId ?? '')
const buckets = useAllBuckets(query, group, computed(() => props.open && Boolean(props.groupId)))
const chosen = ref<ListedBucket | null>(null)
const page = ref(1)
const pageSize = ref(10)
const NEW = 'new collection'
const place = ref('')
const newName = ref('')
const said = ref<{ tone: 'success' | 'error'; text: string } | null>(null)

const shown = computed(() => {
  const all = buckets.hits.value
  return all.length > 10 ? all.slice((page.value - 1) * pageSize.value, page.value * pageSize.value) : all
})
const places = computed(() => [
  { value: '', label: 'My files' },
  ...files.collections.value.map((name) => ({ value: name, label: name })),
  { value: NEW, label: 'New collection' },
])

watch(
  () => props.open,
  (open) => {
    if (!open) return
    query.value = ''
    chosen.value = null
    page.value = 1
    place.value = props.collection ?? ''
    newName.value = ''
    said.value = null
  },
)
watch(query, () => (page.value = 1))

function target(): string | null | false {
  if (place.value !== NEW) return place.value || null
  const name = newName.value.trim()
  if (!name) {
    said.value = { tone: 'error', text: 'Give the new collection a name.' }
    return false
  }
  if (files.collections.value.some((entry) => entry.toLowerCase() === name.toLowerCase())) return files.collections.value.find((entry) => entry.toLowerCase() === name.toLowerCase())!
  return name
}

function link(targets: LinkTarget[]) {
  const into = target()
  if (into === false || !targets.length) return
  const result = files.add(targets, into)
  if ('refused' in result) {
    said.value = { tone: 'error', text: result.refused }
    return
  }
  if (place.value === NEW && into) {
    place.value = into
    newName.value = ''
  }
  const where = into ? `the collection ${into}` : 'My files'
  const added = result.added === 1 ? '1 link is' : `${formatCount(result.added)} links are`
  const already = result.already ? ` ${result.already === 1 ? '1 was' : `${formatCount(result.already)} were`} there already.` : ''
  said.value = { tone: 'success', text: result.added ? `${added} in ${where} now.${already}` : `These are in My files already.` }
}

function picked(pick: RemotePick) {
  const bucket = chosen.value
  if (!bucket) return
  const base = { nodeId: bucket.node_id, groupId: bucket.group_id, bucket: bucket.bucket }
  link([...pick.folders.map((folder) => ({ ...base, key: folder.prefix })), ...pick.files.map((file) => ({ ...base, key: file.key }))])
}

function wholeBucket() {
  const bucket = chosen.value
  if (bucket) link([{ nodeId: bucket.node_id, groupId: bucket.group_id, bucket: bucket.bucket, key: '' }])
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-5xl" data-files-add>
      <DialogHeader>
        <DialogTitle :icon="FolderPlus">Add files to My files</DialogTitle>
        <DialogDescription>Files stay where they are. My files keeps links to them.</DialogDescription>
      </DialogHeader>
      <div class="flex flex-wrap items-end gap-3">
        <label class="grid min-w-0 gap-1.5 text-xs font-medium text-muted-foreground">
          Put them in
          <Select v-model="place" :options="places" aria-label="Put them in" class="h-9 w-56 text-sm text-foreground" />
        </label>
        <label v-if="place === NEW" class="grid min-w-0 gap-1.5 text-xs font-medium text-muted-foreground">
          Name of the collection
          <Input v-model="newName" class="h-9 w-56" maxlength="60" data-files-collection />
        </label>
      </div>
      <Notice v-if="said" :tone="said.tone" role="status" data-files-said>{{ said.text }}</Notice>
      <div class="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <section class="grid min-w-0 content-start gap-2" aria-label="Buckets">
          <Input v-model="query" placeholder="Find a bucket" aria-label="Find a bucket" class="h-9" />
          <div v-if="buckets.loading.value && !buckets.hits.value.length" class="py-4"><Spinner label="Loading buckets" show-label /></div>
          <p v-else-if="buckets.error.value" class="text-xs text-destructive">{{ buckets.error.value }}</p>
          <p v-else-if="!buckets.hits.value.length" class="text-sm text-muted-foreground">{{ query ? 'No bucket matches.' : 'No bucket you may read is in this group.' }}</p>
          <ul v-else class="divide-y divide-border-subtle rounded-md border border-border">
            <li v-for="hit in shown" :key="`${hit.node_id}/${hit.bucket}`">
              <button
                type="button"
                class="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/40"
                :class="chosen?.bucket === hit.bucket && chosen?.node_id === hit.node_id ? 'bg-primary/10' : ''"
                :aria-pressed="chosen?.bucket === hit.bucket && chosen?.node_id === hit.node_id"
                :data-files-bucket="hit.bucket"
                @click="chosen = hit"
              >
                <Database class="size-4 shrink-0 text-primary" aria-hidden="true" />
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-mono text-xs">{{ hit.bucket }}</span>
                  <span class="block truncate text-xs text-muted-foreground">{{ displayName(hit.node_id) }}{{ hit.group_id !== groupId && hit.group_name ? `, ${hit.group_name}` : '' }}</span>
                </span>
              </button>
            </li>
          </ul>
          <ListPager v-if="buckets.hits.value.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="buckets.hits.value.length" />
          <p v-if="buckets.more.value" class="text-xs text-muted-foreground">More buckets are there. Find one by its name.</p>
          <p v-if="buckets.failedNodes.value" class="text-xs text-muted-foreground">{{ buckets.failedNodes.value === 1 ? '1 node' : `${formatCount(buckets.failedNodes.value)} nodes` }} did not answer; their buckets are missing here.</p>
        </section>
        <section class="grid min-w-0 content-start gap-2" aria-label="Files and folders">
          <template v-if="chosen">
            <div class="flex flex-wrap items-center gap-2">
              <p class="min-w-0 flex-1 truncate text-xs text-muted-foreground">On {{ displayName(chosen.node_id) }}</p>
              <Button size="sm" variant="outline" data-files-whole @click="wholeBucket">Add the whole bucket</Button>
            </div>
            <RemoteObjectPicker :bucket="chosen.bucket" :node-id="chosen.node_id" @add="picked" />
          </template>
          <p v-else class="text-sm text-muted-foreground">Choose a bucket to see its files and folders.</p>
        </section>
      </div>
      <DialogFooter>
        <Button variant="outline" @click="emit('update:open', false)">Done</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
