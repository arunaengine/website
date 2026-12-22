<script setup lang="ts">
// Where new datasets of a group store their files. Group admins can change it;
// members see it read only. Non-members get no location and see nothing.
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { Folder, HardDrive, MapPin, Package } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import FactTile from '@/components/ui/FactTile.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StorageLocationFields from '@/components/metadata/StorageLocationFields.vue'
import { useAruna } from '@/composables/useAruna'
import { apiErrorMessage, type GroupDetailResponse } from '@/lib/api'
import { defaultStorageBucket, folderRoute } from '@/lib/crate/dataIdentity'

// `reload` changes after the group storage or its rules changed.
const props = defineProps<{ group: GroupDetailResponse; canAdmin: boolean; reload?: number }>()
const emit = defineEmits<{ (e: 'changed', group: GroupDetailResponse): void }>()
const { setGroupLocation, getBucketRouting, getGroupRouting, listGroupBackends } = useAruna()

const open = ref(false)
const choice = ref({ bucket: '', prefix: '' })
// The save on its way: the generated group bucket or the chosen place.
const busy = ref<'generated' | 'choice' | null>(null)
const error = ref<string | null>(null)

const location = computed(() => props.group.dataset_location ?? null)
const generated = computed(() => defaultStorageBucket(props.group.group_id))
const isGenerated = computed(() => location.value?.bucket === generated.value && !location.value.prefix)

// Where the files are stored: the longest rule of the bucket that covers the
// dataset prefix, else the group default. Only the storage name is shown.
const stored = ref('')
let loadSeq = 0
watch(
  () => [props.group.group_id, location.value?.bucket, location.value?.prefix, props.reload] as const,
  async ([groupId, bucket, prefix], before) => {
    const seq = ++loadSeq
    // A reload keeps the line until its answer; another group or location starts empty.
    if (!before || before[0] !== groupId || before[1] !== bucket || before[2] !== prefix) stored.value = ''
    if (!bucket) return
    try {
      const [bucketRules, group, list] = await Promise.all([
        getBucketRouting(bucket),
        getGroupRouting(groupId),
        listGroupBackends(groupId),
      ])
      if (seq !== loadSeq) return
      const covering = bucketRules.rules
        .filter((rule) => !rule.exact && (prefix ?? '').startsWith(rule.key_prefix))
        .sort((x, y) => y.key_prefix.length - x.key_prefix.length)
      const target = covering.length ? covering[0].target : group.default_target
      let line = ''
      if (!target) line = 'This node'
      else if (target.backend_id) {
        const backend = list.backends.find((entry) => entry.backend_id === target.backend_id)
        if (backend) line = backend.disabled ? `${backend.name}, disabled` : backend.name
      }
      stored.value = line
    } catch {
      // Without the rules the line stays hidden.
      if (seq === loadSeq) stored.value = ''
    }
  },
  { immediate: true },
)

function edit() {
  choice.value = { ...(location.value ?? { bucket: generated.value, prefix: '' }) }
  error.value = null
  open.value = true
}

// null restores the generated group bucket.
async function save(target: { bucket: string; prefix: string } | null) {
  if (busy.value) return
  const groupId = props.group.group_id
  busy.value = target ? 'choice' : 'generated'
  error.value = null
  try {
    const updated = await setGroupLocation(groupId, target)
    if (groupId !== props.group.group_id) return
    open.value = false
    emit('changed', updated)
  } catch (failure) {
    if (groupId === props.group.group_id) error.value = apiErrorMessage(failure)
  } finally {
    busy.value = null
  }
}

function saveChoice() {
  const bucket = choice.value.bucket || generated.value
  void save({ bucket, prefix: choice.value.prefix.trim() })
}
</script>

<template>
  <section v-if="location">
    <SectionHeading title="Dataset location" :icon="MapPin" :level="3" info="Where new datasets of the group store their files. A change does not move existing datasets.">
      <template v-if="canAdmin" #actions><Button variant="outline" size="sm" @click="edit">Edit</Button></template>
    </SectionHeading>
    <dl class="surface grid gap-x-4 gap-y-5 px-5 py-4 sm:grid-cols-3">
      <FactTile :icon="Package" label="Bucket"><RouterLink :to="folderRoute(location.bucket, '', group.group_id)" class="break-all text-primary hover:underline">{{ location.bucket }}</RouterLink><span v-if="isGenerated" class="block type-secondary font-normal">Generated group bucket</span></FactTile>
      <FactTile :icon="Folder" label="Folder"><span class="break-all">{{ location.prefix || 'Whole bucket' }}</span></FactTile>
      <FactTile v-if="stored" :icon="HardDrive" label="Storage">{{ stored }}</FactTile>
    </dl>

    <Dialog :open="open" @update:open="(value: boolean) => (open = value)">
      <DialogContent class="max-w-2xl">
        <DialogHeader>
          <DialogTitle :icon="MapPin">Change the dataset location</DialogTitle>
          <DialogDescription>
            New datasets store their files in this bucket and folder, each in its own folder named after the dataset id.
            The bucket must exist on this node, belong to this group and allow writing.
          </DialogDescription>
        </DialogHeader>
        <StorageLocationFields v-model="choice" :group-id="group.group_id" prefix-placeholder="folder/" />
        <Notice>
          Existing datasets and their files stay where they are. Only datasets created after saving use the new location.
        </Notice>
        <Notice v-if="error" tone="error">{{ error }}</Notice>
        <DialogFooter class="sm:justify-between">
          <Button variant="ghost" size="sm" :disabled="busy !== null" :aria-busy="busy === 'generated'" @click="save(null)">
            <Spinner v-if="busy === 'generated'" label="Saving the location" class="text-current" /> Use generated bucket
          </Button>
          <div class="flex gap-2">
            <Button variant="outline" size="sm" :disabled="busy !== null" @click="open = false">Cancel</Button>
            <Button size="sm" :disabled="busy !== null" :aria-busy="busy === 'choice'" @click="saveChoice">
              {{ busy === 'choice' ? 'Saving' : 'Save' }}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>
</template>
