<script setup lang="ts">
import Tabs from '@/components/ui/Tabs.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import ConnectorDialog from '@/components/groups/ConnectorDialog.vue'
import StorageFeatureLink from '@/components/distributed/StorageFeatureLink.vue'
import AddDataShell from '@/components/data/add/AddDataShell.vue'
import UploadTab from '@/components/data/add/UploadTab.vue'
import ConnectorTab from '@/components/data/add/ConnectorTab.vue'
import DatabasesTab from '@/components/data/add/DatabasesTab.vue'
import CollectionTab from '@/components/data/add/CollectionTab.vue'
import OtherBucketsTab from '@/components/data/add/OtherBucketsTab.vue'
import ListImportTab from '@/components/data/add/ListImportTab.vue'
import { useConnectorSource, type ConnectorStagingRow } from '@/components/data/add/useConnectorSource'
import { useOtherBuckets } from '@/components/data/add/useOtherBuckets'
import { useBuilderBasket } from '@/composables/useBuilderBasket'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import type { BucketSearchHit, StagingReferenceEntry } from '@/lib/api'
import { mockEnabled } from '@/lib/distributedMock'
import { mockBucket } from '@/lib/distributedMockData'
import { computed, ref, toRef, watch } from 'vue'
import { Boxes, CloudDownload, Database, Library, ListChecks, Upload } from '@lucide/vue'

// The ONE "Add data" entry point: a basket dialog for local files/folders
// (persistent upload queue) and connector entries (batch staging), plus an
// "Other buckets" source that imports objects from any bucket in the realm
// through sync relationships (copy once or reference).
const props = defineProps<{
  open: boolean
  bucket: string
  /** The node holding the bucket; empty for this node. */
  nodeId?: string | null
  prefix: string
  groupId: string | null
  /** Keys visible in the parent's current listing, for overwrite warnings. */
  existingKeys?: ReadonlySet<string>
  existingReferences?: readonly StagingReferenceEntry[]
  /** The tab the dialog opens on. */
  tab?: string
  /** A link the list import starts from. */
  link?: string
}>()
const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'staged'): void
  // A sync relationship was created from the Other buckets tab.
  (e: 'sync-created'): void
}>()

const existingKeys = computed<ReadonlySet<string>>(() => props.existingKeys ?? new Set())

const basket = useBuilderBasket({
  bucket: toRef(props, 'bucket'),
  prefix: toRef(props, 'prefix'),
  groupId: toRef(props, 'groupId'),
  nodeId: toRef(props, 'nodeId'),
  existingKeys,
})

const connectorSource = useConnectorSource({
  open: toRef(props, 'open'),
  groupId: toRef(props, 'groupId'),
  prefix: toRef(props, 'prefix'),
  existingReferences: toRef(props, 'existingReferences'),
})

const otherBuckets = useOtherBuckets({
  open: toRef(props, 'open'),
  bucket: toRef(props, 'bucket'),
  prefix: toRef(props, 'prefix'),
  nodeId: toRef(props, 'nodeId'),
})

const { groupSel, registerOpen, onConnectorSaved } = connectorSource

const { shown } = usePortalFeatures()
// Whole collections register into a bucket stored on several nodes (node mock).
const collection = computed(() => mockEnabled() && Boolean(mockBucket(props.bucket)))
const firstTab = () => ((props.tab === 'connector' || props.tab === 'list') && !shown('connectors') ? 'local' : props.tab ?? 'local')
const tab = ref(firstTab())
// Each opening starts on the tab asked for, as the dialog stays mounted.
watch(() => props.open, (open) => {
  if (open && props.tab) tab.value = firstTab()
})

// A chosen database is the source of the Other buckets tab.
function chooseDatabase(name: string, nodeId: string, groupId: string) {
  otherBuckets.pickSearchHit({ bucket: name, node_id: nodeId, arn: '', group_id: groupId, created_at: '' } satisfies BucketSearchHit)
  tab.value = 'other'
}

function addConnectorRows(rows: ConnectorStagingRow[]) {
  basket.addStaging('connector', rows)
}

function onImportsCreated() {
  emit('sync-created')
  emit('staged')
}
</script>

<template>
  <AddDataShell
    :open="props.open"
    :bucket="bucket"
    :prefix="prefix"
    :group-id="groupId"
    :basket="basket"
    :existing-keys="existingKeys"
    :basket-shown="tab !== 'list' && tab !== 'databases'"
    @update:open="(v: boolean) => emit('update:open', v)"
    @staged="emit('staged')"
  >
    <Tabs v-model="tab">
      <TabsList>
        <TabsTrigger value="local"><Upload class="mr-1 h-3.5 w-3.5" /> Local files</TabsTrigger>
        <TabsTrigger v-if="shown('connectors')" value="connector"><CloudDownload class="mr-1 h-3.5 w-3.5" /> From connector</TabsTrigger>
        <TabsTrigger v-if="shown('connectors')" value="list"><ListChecks class="mr-1 h-3.5 w-3.5" /> From a list</TabsTrigger>
        <TabsTrigger value="other"><Boxes class="mr-1 h-3.5 w-3.5" /> Other buckets</TabsTrigger>
        <TabsTrigger value="databases"><Library class="mr-1 h-3.5 w-3.5" /> Databases</TabsTrigger>
        <TabsTrigger v-if="collection" value="collection"><Database class="mr-1 h-3.5 w-3.5" /> Whole collection</TabsTrigger>
      </TabsList>

      <TabsContent value="local" class="space-y-3">
        <UploadTab @add="(files: File[]) => basket.addUploads(files)" />
      </TabsContent>

      <TabsContent v-if="shown('connectors')" value="connector" class="space-y-3">
        <ConnectorTab
          :source="connectorSource"
          @add="addConnectorRows"
          @navigate="emit('update:open', false)"
        />
      </TabsContent>

      <TabsContent v-if="shown('connectors')" value="list" class="space-y-3">
        <ListImportTab :bucket="bucket" :prefix="prefix" :node-id="nodeId" :source="connectorSource" :link="link" @started="emit('staged')" />
      </TabsContent>

      <TabsContent value="other" class="space-y-3">
        <OtherBucketsTab
          :imports="otherBuckets"
          :bucket="bucket"
          :prefix="prefix"
          @created="onImportsCreated"
        />
      </TabsContent>
      <TabsContent value="databases" class="space-y-3">
        <DatabasesTab :bucket="bucket" @choose="chooseDatabase" />
      </TabsContent>

      <TabsContent v-if="collection" value="collection" class="space-y-3">
        <CollectionTab :bucket="bucket" />
      </TabsContent>
    </Tabs>
    <StorageFeatureLink question="elsewhere" />

    <template #dialogs>
      <ConnectorDialog v-model:open="registerOpen" :group-id="groupSel" @saved="onConnectorSaved" />
    </template>
  </AddDataShell>
</template>
