<script setup lang="ts">
// Where a new note is kept, asked at its first save: a bucket of the group the person may write in,
// a folder and a file name. The last place used comes first, otherwise a folder `notes/`.
import { computed, ref, watch } from 'vue'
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
import { useAruna } from '@/composables/useAruna'
import { listBuckets } from '@/composables/useBucketCount'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { ownRolesWrite } from '@/lib/groupAdmin'
import { isHiddenBucket } from '@/lib/workspaces'
import { folderKey, proposeName, type NotePlace } from './note'

const props = defineProps<{ open: boolean; groupId: string; text: string; taken: boolean; busy: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean]; save: [place: NotePlace] }>()

const { searchBuckets, sessionEpoch, userInfo, apiBaseUrl } = useAruna()
const { isTarget, displayName } = useRealmNodes()
const buckets = ref<{ bucket: string; nodeId: string }[] | null>(null)
const failed = ref(false)
const partial = ref(false)
const chosen = ref('')
const folder = ref('notes/')
const name = ref('')
let generation = 0

const lastKey = computed(() => `aruna.workbench.notePlace:${apiBaseUrl.value}:${userInfo.value?.user.user_id ?? ''}:${props.groupId}`)
const realmId = computed(() => userInfo.value?.realm.realm_id ?? '')
const roles = computed(() => userInfo.value?.groups.find((group) => group.group_id === props.groupId)?.roles ?? [])
const pathOf = (nodeId: string, bucket: string, key: string) => `/${realmId.value}/g/${props.groupId}/data/${nodeId}/${bucket}/${key}`

function lastPlace(): { nodeId: string; bucket: string; folder: string } | null {
  try {
    return JSON.parse(window.localStorage.getItem(lastKey.value) ?? 'null')
  } catch {
    return null
  }
}

async function load() {
  const run = ++generation
  const epoch = sessionEpoch.value
  const group = props.groupId
  const current = () => run === generation && epoch === sessionEpoch.value && group === props.groupId
  buckets.value = null
  failed.value = false
  partial.value = false
  try {
    const listing = await listBuckets(searchBuckets, group, current)
    if (!current()) return
    partial.value = !listing.complete
    // Offered where the person may write the folder `notes/` at least; the node decides at the save.
    buckets.value = listing.hits
      .filter((hit) => !isHiddenBucket(hit.bucket) && isTarget(hit.node_id) && ownRolesWrite(roles.value, pathOf(hit.node_id, hit.bucket, 'notes/x')))
      .map((hit) => ({ bucket: hit.bucket, nodeId: hit.node_id }))
    const last = lastPlace()
    const again = last && buckets.value.find((entry) => entry.bucket === last.bucket && entry.nodeId === last.nodeId)
    const first = again ?? buckets.value[0]
    chosen.value = first ? `${first.nodeId}/${first.bucket}` : ''
    folder.value = again && last ? last.folder : 'notes/'
  } catch {
    if (current()) {
      failed.value = true
      buckets.value = []
    }
  }
}

watch(() => props.open, (open) => {
  if (!open) return
  name.value = proposeName(props.text, new Date())
  void load()
}, { immediate: true })

const options = computed(() => (buckets.value ?? []).map((entry) => ({ value: `${entry.nodeId}/${entry.bucket}`, label: `${entry.bucket}, ${displayName(entry.nodeId)}` })))
const target = computed<NotePlace | null>(() => {
  const found = buckets.value?.find((entry) => `${entry.nodeId}/${entry.bucket}` === chosen.value)
  const file = name.value.trim()
  if (!found || !file || file.includes('/')) return null
  return { nodeId: found.nodeId, bucket: found.bucket, key: `${folderKey(folder.value)}${file}` }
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
    <DialogContent class="max-w-lg" data-note-save>
      <DialogHeader>
        <DialogTitle>Where to keep this note</DialogTitle>
        <DialogDescription>The note is a Markdown file in a bucket of the group. Later saves go to the same file.</DialogDescription>
      </DialogHeader>
      <p v-if="buckets === null" class="flex items-center gap-2 text-sm text-muted-foreground"><Spinner label="Listing buckets" /> Listing buckets…</p>
      <Notice v-else-if="failed" tone="error">The buckets could not be listed. Try again in a moment.</Notice>
      <p v-else-if="!buckets.length" class="text-sm text-muted-foreground" data-note-nowhere>{{ partial ? 'Some nodes did not answer, and no bucket you may write in was found on the others.' : 'You may not write in any bucket of this group.' }}</p>
      <div v-else class="grid gap-3">
        <label class="grid gap-1.5 text-xs font-medium text-muted-foreground">Bucket
          <Select v-model="chosen" :options="options" aria-label="Bucket" />
        </label>
        <label class="grid gap-1.5 text-xs font-medium text-muted-foreground">Folder
          <Input v-model="folder" class="font-mono" aria-label="Folder" placeholder="notes/" />
        </label>
        <label class="grid gap-1.5 text-xs font-medium text-muted-foreground">File name
          <Input v-model="name" class="font-mono" aria-label="File name" @keydown.enter="save" />
        </label>
        <p v-if="partial" class="text-xs text-muted-foreground">Some nodes did not answer, so their buckets are not offered.</p>
        <p v-if="taken" class="text-sm text-destructive" data-note-taken>A file with this name is there already. Choose another name.</p>
      </div>
      <DialogFooter>
        <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
        <Button v-if="buckets?.length" :disabled="!target || busy" data-note-save-go @click="save"><Spinner v-if="busy" label="Saving" class="text-current" />Save here</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
