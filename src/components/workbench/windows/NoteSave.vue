<script setup lang="ts">
// Where a new note is kept, asked at its first save: a bucket of the group the person may write in,
// a folder and a file name. The last place used comes first, otherwise a folder `notes/`.
import { StickyNote } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import BucketField from '@/components/compute/workflows/BucketField.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAruna } from '@/composables/useAruna'
import { exactBuckets } from '@/composables/useBucketCount'
import type { BucketSearchHit } from '@/lib/api'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { ownRolesWrite } from '@/lib/groupAdmin'
import { isHiddenBucket } from '@/lib/workspaces'
import { folderKey, proposeName, type NotePlace } from './note'

const props = defineProps<{ open: boolean; groupId: string; text: string; taken: boolean; busy: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean]; save: [place: NotePlace] }>()

const { searchBuckets, sessionEpoch, userInfo, apiBaseUrl } = useAruna()
const { isTarget } = useRealmNodes()
const place = ref<{ bucket: string; nodeId: string } | null>(null)
const folder = ref('notes/')
const name = ref('')
let generation = 0

const lastKey = computed(() => `aruna.workbench.notePlace:${apiBaseUrl.value}:${userInfo.value?.user.user_id ?? ''}:${props.groupId}`)
const realmId = computed(() => userInfo.value?.realm.realm_id ?? '')
const roles = computed(() => userInfo.value?.groups.find((group) => group.group_id === props.groupId)?.roles ?? [])
const pathOf = (nodeId: string, bucket: string, key: string) => `/${realmId.value}/g/${props.groupId}/data/${nodeId}/${bucket}/${key}`
// Offered where the person may write the folder `notes/` at least; the node decides at the save.
const writable = (hit: BucketSearchHit) => !isHiddenBucket(hit.bucket) && isTarget(hit.node_id) && ownRolesWrite(roles.value, pathOf(hit.node_id, hit.bucket, 'notes/x'))

function lastPlace(): { nodeId: string; bucket: string; folder: string } | null {
  try {
    return JSON.parse(window.localStorage.getItem(lastKey.value) ?? 'null')
  } catch {
    return null
  }
}

// The last place comes first while its node still holds the bucket; otherwise the person chooses.
async function load() {
  const run = ++generation
  const epoch = sessionEpoch.value
  const group = props.groupId
  place.value = null
  folder.value = 'notes/'
  const last = lastPlace()
  if (!last?.bucket || !last.nodeId) return
  const keep = (hit: BucketSearchHit) => hit.node_id === last.nodeId && writable(hit)
  const hits = await exactBuckets(searchBuckets, last.bucket, { groupId: group, keep, enough: (found) => found.length > 0 }).catch(() => [])
  if (run !== generation || epoch !== sessionEpoch.value || group !== props.groupId || !hits.length || place.value) return
  place.value = { bucket: last.bucket, nodeId: last.nodeId }
  folder.value = last.folder
}

watch(() => props.open, (open) => {
  if (!open) return
  name.value = proposeName(props.text, new Date())
  void load()
}, { immediate: true })

// A choice wins over the last place that is still being looked up.
function choose(found: { bucket: string; nodeId: string }) {
  generation++
  place.value = { bucket: found.bucket, nodeId: found.nodeId }
}

const target = computed<NotePlace | null>(() => {
  const file = name.value.trim()
  if (!place.value || !file || file.includes('/')) return null
  return { nodeId: place.value.nodeId, bucket: place.value.bucket, key: `${folderKey(folder.value)}${file}` }
})

function save() {
  const place = target.value
  if (!place) return
  try {
    window.localStorage.setItem(lastKey.value, JSON.stringify({ nodeId: place.nodeId, bucket: place.bucket, folder: folderKey(folder.value) }))
  } catch {
    // The proposal then starts from `notes/` again next time.
  }
  emit('save', place)
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl" data-note-save>
      <DialogHeader>
        <DialogTitle :icon="StickyNote">Where to keep this note</DialogTitle>
        <DialogDescription>The note is a Markdown file in a bucket of the group. Later saves go to the same file.</DialogDescription>
      </DialogHeader>
      <div class="grid gap-3">
        <BucketField
          label="Bucket"
          :model-value="place?.bucket ?? ''"
          :node-id="place?.nodeId"
          :group-id="groupId"
          :keep="writable"
          @update:model-value="(value: string) => { if (!value) place = null }"
          @choose="choose"
        />
        <label class="grid gap-1.5 text-xs font-medium text-muted-foreground">Folder
          <Input v-model="folder" class="font-mono" aria-label="Folder" placeholder="notes/" />
        </label>
        <label class="grid gap-1.5 text-xs font-medium text-muted-foreground">File name
          <Input v-model="name" class="font-mono" aria-label="File name" @keydown.enter="save" />
        </label>
        <p v-if="taken" class="text-sm text-destructive" data-note-taken>A file with this name is there already. Choose another name.</p>
      </div>
      <DialogFooter>
        <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
        <Button :disabled="!target || busy" data-note-save-go @click="save"><Spinner v-if="busy" label="Saving" class="text-current" />Save here</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
