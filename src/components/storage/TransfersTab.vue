<script setup lang="ts">
// Everything that copies data into or out of this bucket: syncs and staging jobs,
// each listed by its own source, with one Add menu. Linked storage lives in the group.
import { computed, ref, watch } from 'vue'
import AddDataDialog from '@/components/data/AddDataDialog.vue'
import SyncBucketDialog from '@/components/data/SyncBucketDialog.vue'
import SettingRow from '@/components/storage/SettingRow.vue'
import StagingJobRows from '@/components/storage/StagingJobRows.vue'
import SyncsTab from '@/components/storage/SyncsTab.vue'
import TransferAdd from '@/components/storage/TransferAdd.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { featureEnabled } from '@/lib/config'
import { ArrowLeftRight } from '@lucide/vue'

const OWN_ONLY = 'Syncs of other people are not listed'

// `ownerNodes`: the nodes that run the bucket's staging jobs, null for this node; null while unknown.
// `focusSync` names a sync a link points at, such as one from a notification.
const props = defineProps<{
  bucket: string
  nodeId: string | null
  ownerNodes?: (string | null)[] | null
  groupId: string | null
  focusSync?: string | null
  /** A viewer of the group reads the transfers and adds none. */
  readsOnly?: boolean
}>()

const stagingEnabled = featureEnabled('stagingJobs')
const { shown } = usePortalFeatures()
const mayStage = computed(() => stagingEnabled && shown('connectors'))

const kind = ref('all')
const KINDS = [
  { value: 'all', label: 'All' },
  { value: 'syncs', label: 'Syncs' },
  { value: 'staging', label: 'Staging' },
]
const filterable = computed(() => stagingEnabled)
const shows = (value: string) => kind.value === 'all' || kind.value === value

// Remounting the lists reloads them all at once.
const reloadKey = ref(0)
const counts = ref<Record<string, number | null>>({})
const allEmpty = computed(() => {
  const known = ['syncs', ...(stagingEnabled ? ['staging'] : [])]
  return known.every((key) => counts.value[key] === 0)
})

// Another bucket or scope starts with every count unknown again.
watch(
  () => [props.bucket, props.nodeId, props.groupId],
  () => (counts.value = {}),
)

function setCount(key: string, count: number | null) {
  counts.value = { ...counts.value, [key]: count }
}

function reload() {
  counts.value = {}
  reloadKey.value += 1
}

const syncOpen = ref(false)
const stagingOpen = ref(false)
</script>

<template>
  <section class="space-y-3" aria-label="My transfers">
    <!-- Without transfers the whole section is one row, like the other settings that are not set. -->
    <div v-if="kind === 'all' && allEmpty" class="surface">
      <SettingRow label="My transfers" :icon="ArrowLeftRight">
        <template #hint><InfoHint :label="OWN_ONLY" name="About My transfers" /></template>
        None
        <template #action>
          <RefreshButton :busy="false" sr-label="Reload the transfers" class="max-sm:order-last" @click="reload" />
          <TransferAdd v-if="!readsOnly" :staging="mayStage" @sync="syncOpen = true" @stage="stagingOpen = true" />
        </template>
      </SettingRow>
    </div>
    <SectionHeading v-else title="My transfers" :icon="ArrowLeftRight" :info="OWN_ONLY">
      <template #actions>
        <OptionToggle v-if="filterable" v-model="kind" :options="KINDS" aria-label="Which transfers to show" />
        <RefreshButton :busy="false" sr-label="Reload the transfers" @click="reload" />
        <TransferAdd v-if="!readsOnly" :staging="mayStage" @sync="syncOpen = true" @stage="stagingOpen = true" />
      </template>
    </SectionHeading>

    <SyncsTab
      v-if="shows('syncs')"
      :key="`syncs-${reloadKey}`"
      :bucket="bucket"
      :node-id="nodeId"
      embedded
      :quiet="kind === 'all' || readsOnly"
      :focus="focusSync ?? null"
      @new-sync="syncOpen = true"
      @count="(count: number | null) => setCount('syncs', count)"
    />
    <StagingJobRows
      v-if="stagingEnabled && shows('staging') && ownerNodes !== null"
      :key="`staging-${reloadKey}`"
      :bucket="bucket"
      :nodes="ownerNodes ?? [nodeId]"
      :quiet="kind === 'all'"
      @count="(count: number | null) => setCount('staging', count)"
    />

    <SyncBucketDialog
      v-model:open="syncOpen"
      :source-bucket="bucket"
      source-prefix=""
      :source-node-id="nodeId"
      @created="reload"
    />
    <AddDataDialog
      v-if="stagingEnabled"
      v-model:open="stagingOpen"
      :bucket="bucket"
      :node-id="nodeId"
      prefix=""
      :group-id="groupId"
      tab="connector"
      @staged="reload"
    />
  </section>
</template>
