<script setup lang="ts">
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Switch from '@/components/ui/Switch.vue'
import BucketSearchBox from '@/components/data/BucketSearchBox.vue'
import ObjectBrowserPanel from '@/components/data/ObjectBrowserPanel.vue'
import { stateVariant } from '@/lib/stateBadge'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { ArrowLeftRight, X } from '@lucide/vue'
import { OTHER_MODE_OPTIONS, type OtherBuckets, type OtherMode } from './useOtherBuckets'

const props = defineProps<{ imports: OtherBuckets; bucket: string; prefix: string }>()
const emit = defineEmits<{ (e: 'created'): void }>()

const { writesDisabled } = useConnectivity()
const {
  realmNodes,
  sourceBucket,
  sourceNodeId,
  sourceSearch,
  otherDefaultMode,
  otherRows,
  otherBusy,
  otherPendingCount,
  pickSearchHit,
  addOtherSelection,
  removeOtherRow,
  otherTargetPrefix,
  offerPlaintext,
  plaintextOffered,
  plaintextChosen,
} = props.imports

async function createOtherRelationships() {
  if (await props.imports.createOtherRelationships()) emit('created')
}
</script>

<template>
  <p class="text-xs text-muted-foreground">
    Copy (once) copies the files now. Reference shows them here without copying.
  </p>

  <div>
    <label class="text-xs font-medium text-foreground">Source bucket</label>
    <div class="mt-1">
      <BucketSearchBox
        v-model="sourceSearch"
        mode="picker"
        :exclude-local-bucket="bucket"
        placeholder="Find a bucket on any node…"
        @select="pickSearchHit"
      />
    </div>
  </div>

  <template v-if="sourceBucket">
    <div class="flex flex-wrap items-center gap-2 text-xs">
      <span class="font-medium text-foreground">Browsing</span>
      <span class="font-mono">{{ sourceBucket }}</span>
      <span v-if="sourceNodeId" :title="sourceNodeId" class="text-xs font-normal text-muted-foreground">
        on {{ realmNodes.displayName(sourceNodeId) }}
      </span>
      <div class="ml-auto flex items-center gap-1.5">
        <label class="text-xs text-muted-foreground">Add as</label>
        <Select v-model="otherDefaultMode" :options="OTHER_MODE_OPTIONS" class="h-8 w-36 text-xs" />
      </div>
    </div>
    <ObjectBrowserPanel :bucket="sourceBucket" :node-id="sourceNodeId" selectable @add="addOtherSelection" />
  </template>

  <section v-if="otherRows.length" class="overflow-hidden rounded-md border border-border">
    <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-muted/20 px-3 py-2">
      <div class="flex items-center gap-2">
        <ArrowLeftRight class="h-4 w-4 text-primary" />
        <h3 class="text-sm font-semibold text-foreground">Imports</h3>
        <Badge variant="outline" size="count">{{ otherRows.length }}</Badge>
      </div>
      <Button
        size="sm"
        :disabled="!otherPendingCount || otherBusy || writesDisabled"
        :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
        @click="createOtherRelationships"
      >
        <Spinner v-if="otherBusy" label="Importing" class="text-current" />
        Import {{ otherPendingCount || '' }}
      </Button>
    </header>
    <ul class="divide-y divide-border-subtle">
      <li v-for="row in otherRows" :key="row.id" class="space-y-1 px-3 py-2">
        <div class="flex items-center gap-2 text-xs">
          <span v-if="row.isPrefix" class="shrink-0 text-xs font-normal text-muted-foreground">folder</span>
          <span class="min-w-0 truncate font-mono" :title="`${row.bucket}/${row.sourcePrefix}`">
            {{ row.bucket }}/{{ row.sourcePrefix }}
          </span>
          <span v-if="row.nodeId" :title="row.nodeId" class="shrink-0 text-xs font-normal text-muted-foreground">
            on {{ realmNodes.displayName(row.nodeId) }}
          </span>
          <div class="ml-auto flex shrink-0 items-center gap-1.5">
            <Select
              v-if="row.state === 'ready' || row.state === 'error'"
              :model-value="row.mode"
              :options="OTHER_MODE_OPTIONS"
              class="h-7 w-32 text-xs"
              :aria-label="`Import mode for ${row.sourcePrefix}`"
              @update:model-value="(v: string) => (row.mode = v as OtherMode)"
            />
            <span v-else class="text-xs font-normal text-muted-foreground">{{ row.mode === 'once' ? 'Copy (once)' : 'Reference' }}</span>
            <Spinner v-if="row.state === 'creating'" label="Creating the import" class="text-primary" />
            <Badge state v-else-if="row.state === 'done'" :variant="stateVariant('done')" size="sm">Created</Badge>
            <Badge state v-else-if="row.state === 'error'" :variant="stateVariant('failed')" size="sm">Failed</Badge>
            <Button
              v-if="row.state !== 'creating'"
              variant="ghost"
              size="icon-sm"
              aria-label="Remove import"
              @click="removeOtherRow(row.id)"
            >
              <X class="size-3.5" />
            </Button>
          </div>
        </div>
        <p class="truncate text-xs text-muted-foreground" :title="`${bucket}/${otherTargetPrefix(row)}`">
          into {{ bucket }}/{{ otherTargetPrefix(row) }}
        </p>
        <p v-if="row.state === 'done'" class="text-xs text-muted-foreground">
          Progress shows in the bucket settings under Sources and transfers.
        </p>
        <label
          v-if="offerPlaintext(row) && (row.state === 'ready' || row.state === 'error')"
          class="flex items-center gap-2 text-xs text-foreground"
        >
          <Switch
            :checked="row.plaintext"
            aria-label="Store the copy unencrypted"
            @update:checked="(v: boolean) => (row.plaintext = v)"
          />
          Store the copy unencrypted
        </label>
        <p v-if="row.error" class="text-xs text-destructive">{{ row.error }}</p>
      </li>
    </ul>
    <p v-if="plaintextOffered" class="border-t border-border-subtle px-3 py-1.5 text-xs text-muted-foreground">
      Some sources are encrypted. Storing a copy unencrypted is needed when this bucket is not encrypted, and only key
      holders of the source bucket may choose it.
    </p>
    <Notice v-if="plaintextChosen" tone="warning" class="m-3">
      The copies marked to be stored unencrypted are written into {{ bucket }} without encryption. Anyone who may read
      this bucket can read them without a key.
    </Notice>
    <p class="border-t border-border-subtle px-3 py-1.5 text-xs text-muted-foreground">
      Each import becomes a sync relationship; created ones appear under the bucket's sync status.
    </p>
  </section>
</template>
