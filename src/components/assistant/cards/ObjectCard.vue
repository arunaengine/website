<script setup lang="ts">
// A stored file the assistant asked to show: where it lives, how big it is, when it changed and how it
// starts, linked into the data browser.
import { computed, defineAsyncComponent, ref } from 'vue'
import BucketLink from '@/components/assistant/BucketLink.vue'
import CardFact from '@/components/assistant/cards/CardFact.vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import CodeLines from '@/components/assistant/cards/CodeLines.vue'
import CsvRows from '@/components/assistant/cards/CsvRows.vue'
import ObjectLink from '@/components/assistant/ObjectLink.vue'
import { buttonVariants } from '@/components/ui/button'
import CopyButton from '@/components/ui/CopyButton.vue'
import type { ObjectView } from '@/lib/assistant/types'
import { cn, formatBytes, formatDateTime, relativeTime } from '@/lib/utils'
import { Eye, FileText } from '@lucide/vue'

// The Markdown renderer loads only with a preview that needs it.
const MarkdownPreview = defineAsyncComponent(() => import('@/components/preview/MarkdownPreview.vue'))

const props = defineProps<{ view: ObjectView }>()

const frame = ref<InstanceType<typeof CardFrame> | null>(null)
const path = computed(() => `${props.view.bucket}/${props.view.key}`)
const name = computed(() => props.view.key.split('/').pop() || props.view.key)
const link = computed(() => ({ bucket: props.view.bucket, objectKey: props.view.key, name: name.value, size: props.view.size, nodeId: props.view.nodeId }))
const tabs = computed(() => (props.view.preview?.language === 'tsv' ? '\t' : ','))
</script>

<template>
  <CardFrame ref="frame" :icon="FileText" :title="name">
    <template #title><ObjectLink v-bind="link" class="break-all hover:text-primary hover:underline" :title="`Open ${path}`">{{ name }}</ObjectLink></template>
    <template #actions>
      <CopyButton :value="path" label="Copy the object path" class="size-7!" />
      <ObjectLink v-bind="link" :class="cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-7 gap-1.5 px-2.5')" title="Open the file viewer"><Eye class="size-3.5" aria-hidden="true" /> Open</ObjectLink>
    </template>
    <div class="space-y-3 px-3 py-3">
      <p v-if="view.caption" class="text-foreground/85">{{ view.caption }}</p>
      <p class="hash min-w-0 break-all" :title="path">
        <BucketLink :bucket="view.bucket" class="text-primary hover:underline" :title="`Open the bucket ${view.bucket}`">{{ view.bucket }}</BucketLink>/<ObjectLink v-bind="link" class="text-primary hover:underline" :title="`Open ${path}`">{{ view.key }}</ObjectLink>
      </p>
      <dl v-if="view.size !== undefined || view.contentType || view.lastModified" class="flex flex-wrap gap-x-7 gap-y-3">
        <CardFact v-if="view.size !== undefined" label="Size"><span class="tabular-nums">{{ formatBytes(view.size) }}</span></CardFact>
        <CardFact v-if="view.contentType" label="Type">{{ view.contentType }}</CardFact>
        <CardFact v-if="view.lastModified" label="Changed"><span :title="formatDateTime(view.lastModified)">{{ relativeTime(view.lastModified) }}</span></CardFact>
      </dl>
    </div>
    <template v-if="view.preview">
      <div class="border-t border-border-subtle" :class="view.preview.kind === 'markdown' ? 'p-3' : ''">
        <CsvRows v-if="view.preview.kind === 'table'" :text="view.preview.text" :delimiter="tabs" @enlarge="frame?.enlarge()" />
        <MarkdownPreview v-else-if="view.preview.kind === 'markdown'" :text="view.preview.text" />
        <CodeLines v-else :text="view.preview.text" :language="view.preview.language" />
      </div>
      <p v-if="view.preview.truncated" class="border-t border-border-subtle px-3 py-2 text-xs text-muted-foreground">
        The start of the file. <ObjectLink v-bind="link" class="font-medium text-primary hover:underline">Open the whole file</ObjectLink>
      </p>
    </template>
    <template v-if="view.preview && view.preview.kind !== 'markdown'" #large>
      <p v-if="view.preview.truncated" class="mb-3 text-xs text-muted-foreground">The start of the file. <ObjectLink v-bind="link" class="font-medium text-primary hover:underline">Open the whole file</ObjectLink></p>
      <CsvRows v-if="view.preview.kind === 'table'" :text="view.preview.text" :delimiter="tabs" large />
      <div v-else class="overflow-hidden rounded-lg border border-border-subtle"><CodeLines :text="view.preview.text" :language="view.preview.language" /></div>
    </template>
  </CardFrame>
</template>
