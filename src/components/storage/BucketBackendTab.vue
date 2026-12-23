<script setup lang="ts">
// Which storage backend behind a node receives new uploads to this bucket. Each node keeps its own
// copy, so each node has its own rules. Above them stands where an upload goes that no folder rule
// takes: the rule for the whole bucket, else the group default, else the node's own storage.
import { computed, ref, toRef, watch } from 'vue'
import { RouterLink } from 'vue-router'
import BucketRoutingSection from '@/components/data/BucketRoutingSection.vue'
import BucketStores from '@/components/storage/BucketStores.vue'
import SettingRow from '@/components/storage/SettingRow.vue'
import Button from '@/components/ui/Button.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Select from '@/components/ui/Select.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { useAruna } from '@/composables/useAruna'
import { useLinkedStorage } from '@/composables/useLinkedStorage'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { GroupBackendResponse, RoutingTarget, StorageRoutingRule } from '@/lib/api'
import { uploadPlace } from '@/lib/storage'
import { Folder, HardDrive, Upload } from '@lucide/vue'

// `nodeId`: the bucket's node, null for this one. `members`: the nodes of a distributed bucket.
const props = defineProps<{ bucket: string; groupId: string | null; nodeId?: string | null; members?: string[] | null }>()

const { getGroupRouting, listGroupBackends } = useAruna()
const realmNodes = useRealmNodes()

// The node whose rules are shown: one member of a distributed bucket at a time, else the bucket's node.
const chosen = ref('')
const choices = computed(() => (props.members ?? []).map((id) => ({ value: id, label: realmNodes.displayName(id) })))
watch(
  () => [props.members?.join(','), props.nodeId],
  () => {
    const members = props.members ?? []
    const preferred = members.find((id) => realmNodes.isLocalNode(id)) ?? members.find((id) => id === props.nodeId)
    chosen.value = members.includes(chosen.value) ? chosen.value : (preferred ?? members[0] ?? '')
  },
  { immediate: true },
)
const node = computed(() => {
  const id = props.members?.length ? chosen.value : props.nodeId
  return id && !realmNodes.isLocalNode(id) ? id : null
})
const groupTarget = ref<RoutingTarget | null>(null)
const backends = ref<GroupBackendResponse[]>([])
const loaded = ref(false)
const failed = ref(false)
// Undefined until the node answered, null when it did not name the rules.
const stored = ref<StorageRoutingRule[] | null>()

// Only the answer for the group and node still shown is kept.
let groupRuns = 0
async function loadGroupDefault() {
  const run = ++groupRuns
  loaded.value = false
  failed.value = false
  groupTarget.value = null
  backends.value = []
  if (!props.groupId) {
    loaded.value = true
    return
  }
  await Promise.all([
    getGroupRouting(props.groupId, node.value)
      .then((response) => {
        if (run === groupRuns) groupTarget.value = response.default_target ?? null
      })
      .catch(() => {
        if (run === groupRuns) failed.value = true
      }),
    listGroupBackends(props.groupId, node.value)
      .then((response) => {
        if (run === groupRuns) backends.value = response.backends
      })
      .catch(() => undefined),
  ])
  if (run === groupRuns) loaded.value = true
}

watch(() => [props.groupId, node.value], () => void loadGroupDefault(), { immediate: true })
watch(() => [props.bucket, node.value], () => (stored.value = undefined))

const destination = computed(() => uploadPlace(stored.value, failed.value ? undefined : groupTarget.value, backends.value, realmNodes.displayName(node.value ?? realmNodes.localNodeId.value)))
// The links are kept by this node, so a bucket of another node shows none here.
const { lines } = useLinkedStorage(toRef(props, 'bucket'), computed(() => (node.value ? null : props.groupId)))
const folders = computed(() => lines.value.filter((line) => line.link.key_prefix))
const settled = computed(() => loaded.value && stored.value !== undefined)
</script>

<template>
  <section>
    <SectionHeading title="New uploads" :icon="Upload" info="A rule of this bucket comes first, else the group default applies. Each node of a bucket has its own rules.">
      <template #actions>
        <Select v-if="choices.length" v-model="chosen" :options="choices" aria-label="Node whose storage rules are shown" class="h-8 w-48 text-xs" />
        <Button v-if="props.groupId" variant="outline" size="sm" as-child>
          <RouterLink :to="{ name: 'group', params: { id: props.groupId }, query: { tab: 'storage' } }">Group storage</RouterLink>
        </Button>
      </template>
    </SectionHeading>
    <div class="surface">
      <SettingRow v-for="line in folders" :key="line.link.import_id" label="Linked folder" :icon="Folder" class="border-b border-border-subtle">
        <span class="break-all font-mono text-[13px] text-foreground">{{ line.link.key_prefix }}</span>
        <span>{{ line.storage }}</span>
      </SettingRow>
      <SettingRow :label="folders.length ? 'Other uploads' : 'All uploads'" :icon="folders.length ? Upload : HardDrive">
        <Skeleton v-if="!settled" class="h-4 w-48" />
        <template v-else><span class="text-foreground">{{ destination.place }}</span> <span>{{ destination.source }}</span></template>
      </SettingRow>
      <BucketRoutingSection open :bucket="props.bucket" :group-id="props.groupId" :node-id="node" class="border-t border-border-subtle" @stored="(rules: StorageRoutingRule[] | null) => (stored = rules)" />
    </div>
  </section>
  <BucketStores v-if="props.groupId" :bucket="props.bucket" :group-id="props.groupId" :node-id="node" />
</template>
