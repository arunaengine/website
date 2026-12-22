<script setup lang="ts">
// How a tool reaches a table bucket's Iceberg REST catalog: the node's catalog address, the
// bucket as warehouse, a bearer token for the catalog and an S3 key for the table files.
// No secret is shown here; keys are made in their own dialog and shown once there.
import { Database, Plus } from '@lucide/vue'
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DetailList from '@/components/ui/DetailList.vue'
import Notice from '@/components/ui/Notice.vue'
import CreateCredentialDialog from '@/components/data/CreateCredentialDialog.vue'
import { nodeClient } from '@/composables/aruna/state'
import { endpointForNode } from '@/composables/s3/endpoints'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { catalogBase } from '@/lib/api/tables'

const props = defineProps<{ open: boolean; bucket: string; nodeId: string | null }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const realmNodes = useRealmNodes()
const keyOpen = ref(false)

// Clients add `/v1` to the catalog URI themselves.
const catalogUri = computed(() => {
  try {
    return new URL(catalogBase(nodeClient(props.nodeId)), window.location.origin).href.replace(/\/v1$/, '')
  } catch {
    return null
  }
})
const s3Endpoint = computed(() => endpointForNode(props.nodeId))
const details = computed(() => [
  { label: 'Catalog URI', value: catalogUri.value ?? 'Not published by the node', mono: Boolean(catalogUri.value) },
  { label: 'Warehouse', value: props.bucket, mono: true },
  { label: 'S3 endpoint', value: s3Endpoint.value ?? 'Not published by the node', mono: Boolean(s3Endpoint.value) },
  { label: 'Node', value: realmNodes.displayName(props.nodeId ?? realmNodes.localNodeId.value ?? '') },
])

const snippets = computed(() => {
  const uri = catalogUri.value ?? '<catalog uri>'
  const s3 = s3Endpoint.value ?? '<s3 endpoint>'
  const host = s3.replace(/^https?:\/\//, '')
  return [
    {
      name: 'PyIceberg',
      code: `from pyiceberg.catalog.rest import RestCatalog

catalog = RestCatalog("aruna", **{
    "uri": "${uri}",
    "warehouse": "${props.bucket}",
    "token": "<bearer token>",
    "s3.endpoint": "${s3}",
    "s3.access-key-id": "<access key>",
    "s3.secret-access-key": "<secret key>",
    "s3.region": "us-east-1",
})`,
    },
    {
      name: 'DuckDB',
      // DuckDB reads and writes the files with the S3 secret given here: the catalog hands out
      // no credentials, creates no staged table, keeps one namespace level, commits one table at a
      // time and removes table files itself.
      code: `INSTALL httpfs; LOAD httpfs;
INSTALL iceberg; LOAD iceberg;
CREATE SECRET aruna_s3 (TYPE s3, KEY_ID '<access key>', SECRET '<secret key>',
  ENDPOINT '${host}', URL_STYLE 'path', REGION 'us-east-1'${s3.startsWith('http://') ? ', USE_SSL false' : ''});
CREATE SECRET aruna_catalog (TYPE iceberg, TOKEN '<bearer token>');
ATTACH '${props.bucket}' AS lake (TYPE iceberg, ENDPOINT '${uri}', SECRET aruna_catalog,
  ACCESS_DELEGATION_MODE 'none', STAGE_CREATE_TABLES false,
  SUPPORT_NESTED_NAMESPACES false, PURGE_REQUESTED false,
  DISABLE_MULTI_TABLE_COMMIT true, REMOVE_FILES_ON_DELETE false);`,
    },
    {
      name: 'Spark',
      code: `--conf spark.sql.catalog.aruna=org.apache.iceberg.spark.SparkCatalog
--conf spark.sql.catalog.aruna.type=rest
--conf spark.sql.catalog.aruna.uri=${uri}
--conf spark.sql.catalog.aruna.warehouse=${props.bucket}
--conf spark.sql.catalog.aruna.token=<bearer token>
--conf spark.sql.catalog.aruna.io-impl=org.apache.iceberg.aws.s3.S3FileIO
--conf spark.sql.catalog.aruna.s3.endpoint=${s3}
--conf spark.sql.catalog.aruna.s3.path-style-access=true
--conf spark.sql.catalog.aruna.s3.access-key-id=<access key>
--conf spark.sql.catalog.aruna.s3.secret-access-key=<secret key>
--conf spark.sql.catalog.aruna.client.region=us-east-1`,
    },
  ]
})
</script>

<template>
  <Dialog :open="props.open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="Database">Connect to the catalog</DialogTitle>
        <DialogDescription>Tools create, change and read the tables of {{ bucket }} through this Iceberg REST catalog.</DialogDescription>
      </DialogHeader>

      <DetailList :items="details" />
      <Notice>
        The token is a bearer token of your account. The table files are read and written over S3
        with an access key for this node.
      </Notice>

      <section v-for="snippet in snippets" :key="snippet.name" class="min-w-0">
        <div class="flex items-center justify-between gap-2">
          <h3 class="type-label">{{ snippet.name }}</h3>
          <CopyButton :value="snippet.code" :label="`Copy the ${snippet.name} lines`" />
        </div>
        <pre class="mt-1 overflow-x-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-[12px] leading-relaxed text-foreground">{{ snippet.code }}</pre>
      </section>

      <div v-if="realmNodes.isLocalNode(props.nodeId)" class="flex justify-end">
        <Button variant="outline" @click="keyOpen = true"><Plus class="size-3.5" /> New token or key</Button>
      </div>
    </DialogContent>
  </Dialog>
  <CreateCredentialDialog v-if="realmNodes.isLocalNode(props.nodeId)" v-model:open="keyOpen" />
</template>
