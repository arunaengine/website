<script setup lang="ts">
// The second step of Add to Desk for a File view and an Applet: choose the file with the portal's
// picker of a bucket's files, or one of the group's live applets, beside a preview of the window.
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import ListPager from '@/components/ui/ListPager.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Spinner from '@/components/ui/Spinner.vue'
import BucketChooser from '@/components/compute/workflows/BucketChooser.vue'
import RemoteObjectPicker, { type RemotePick } from '@/components/compute/RemoteObjectPicker.vue'
import { useHostedApplets } from '@/components/applets/hosted'
import { truncateMiddle } from '@/lib/utils'
import type { FileRef } from '../types'
import { offered } from './applet'
import AppletView from './AppletView.vue'
import { fileOf, fileViewSettings, nameOf, placeOf } from './file'
import FileView from './FileView.vue'

const props = defineProps<{ kind: 'file' | 'applet'; groupId: string }>()
const settings = defineModel<Record<string, unknown> | null>('settings', { required: true })

// ---- File view ----
const bucket = ref<{ bucket: string; nodeId: string } | null>(null)
const many = ref(false)
const file = computed(() => (settings.value ? fileOf(settings.value) : null))
function pickFile(pick: RemotePick) {
  many.value = pick.files.length !== 1
  const found = pick.files[0]
  if (!bucket.value || !found || many.value) return
  const chosen: FileRef = { nodeId: bucket.value.nodeId, bucket: bucket.value.bucket, key: found.key }
  settings.value = fileViewSettings(chosen, props.groupId)
}

// ---- Applet ----
const hosted = useHostedApplets(computed(() => (props.kind === 'applet' ? props.groupId : '')))
const live = computed(() => hosted.items.value.filter(offered).sort((left, right) => left.name.localeCompare(right.name)))
const page = ref(1)
const pageSize = ref(10)
const paged = computed(() => live.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const chosenApplet = computed(() => hosted.items.value.find((entry) => entry.applet_id === settings.value?.applet) ?? null)
function pickApplet(id: string) {
  const found = live.value.find((entry) => entry.applet_id === id)
  if (found) settings.value = { applet: found.applet_id, name: found.name, group: props.groupId }
}

watch(() => [props.kind, props.groupId], () => {
  settings.value = null
  bucket.value = null
  many.value = false
  page.value = 1
})
</script>

<template>
  <div class="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" data-add-pick>
    <div v-if="kind === 'file'" class="grid content-start gap-2">
      <template v-if="!bucket">
        <span class="text-xs font-medium text-muted-foreground">Bucket</span>
        <BucketChooser :group-id="groupId" @choose="(found) => (bucket = { bucket: found.bucket, nodeId: found.nodeId })" />
      </template>
      <template v-else>
        <div class="flex min-w-0 items-center gap-2 text-xs">
          <span class="min-w-0 flex-1 truncate font-mono text-foreground">{{ bucket.bucket }}</span>
          <NodeLabel :node-id="bucket.nodeId" size="sm" />
          <Button variant="ghost" size="sm" @click="bucket = null; settings = null">Choose another bucket</Button>
        </div>
        <RemoteObjectPicker :bucket="bucket.bucket" :node-id="bucket.nodeId" @add="pickFile" />
        <p v-if="many" class="text-xs text-destructive">Choose one file. A File view shows one file.</p>
      </template>
    </div>
    <div v-else class="grid content-start gap-2">
      <span class="text-xs font-medium text-muted-foreground">Live applets of this group</span>
      <p v-if="!hosted.loaded.value" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner label="Listing applets" /> Listing applets…</p>
      <template v-else>
        <ul class="divide-y divide-border-subtle rounded-md border border-border text-sm">
          <li v-for="entry in paged" :key="entry.applet_id">
            <label class="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/40" :data-pick-applet="entry.name">
              <input type="radio" name="applet" :checked="settings?.applet === entry.applet_id" :aria-label="entry.name" @change="pickApplet(entry.applet_id)" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-foreground">{{ entry.name }}</span>
                <span class="block truncate font-mono text-xs text-muted-foreground" :title="entry.host">{{ truncateMiddle(entry.host, 16, 18) }}</span>
              </span>
            </label>
          </li>
          <li v-if="!live.length" class="px-3 py-3 text-muted-foreground">No applet of this group is live.</li>
        </ul>
        <ListPager v-if="live.length > 10" :page="page" :page-size="pageSize" :total="live.length" @update:page="(next: number) => (page = next)" @update:page-size="(size: number) => (pageSize = size)" />
        <p v-if="hosted.failed.value.length" class="text-xs text-muted-foreground">{{ hosted.failed.value.map((node) => node.name).join(', ') }} did not answer; applets it hosts are not listed.</p>
      </template>
    </div>
    <div class="grid grid-cols-[minmax(0,1fr)] content-start gap-1.5" data-add-preview>
      <span class="text-xs font-medium text-muted-foreground">Preview</span>
      <div class="surface min-h-40 overflow-hidden">
        <div v-if="kind === 'file' && file" class="grid gap-2 px-4 py-3">
          <p class="min-w-0 truncate text-sm font-medium" :title="file.key">{{ nameOf(file.key) }} <span class="font-normal text-muted-foreground">{{ truncateMiddle(placeOf(file), 16, 16) }}</span></p>
          <FileView :file="file" :group-id="groupId" />
        </div>
        <div v-else-if="kind === 'applet' && chosenApplet" class="flex h-80 flex-col pt-2">
          <AppletView :applet="chosenApplet" :group-id="groupId" />
        </div>
        <p v-else class="px-4 py-3 text-sm text-muted-foreground">{{ kind === 'file' ? 'Choose a bucket, then one file in it.' : 'Choose an applet.' }}</p>
      </div>
    </div>
  </div>
</template>
