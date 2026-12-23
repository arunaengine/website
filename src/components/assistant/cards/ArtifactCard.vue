<script setup lang="ts">
// A stored object the assistant asked to show: the image itself, the text it
// holds, or a download row for bytes the browser cannot render.
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import BucketLink from '@/components/assistant/BucketLink.vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import CodeLines from '@/components/assistant/cards/CodeLines.vue'
import CsvRows from '@/components/assistant/cards/CsvRows.vue'
import SaveMenu from '@/components/assistant/cards/SaveMenu.vue'
import ObjectLink from '@/components/assistant/ObjectLink.vue'
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import Button from '@/components/ui/Button.vue'
import { buttonVariants } from '@/components/ui/button'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { classifyObject } from '@/composables/useObjectPreview'
import { cn, copyToClipboard, errorMessage, formatBytes, isHttpUrl } from '@/lib/utils'
import { decodeStart, readStart } from '@/lib/assistant/contentPreview'
import { firstLines } from '@/lib/assistant/textLines'
import { ARTIFACT_TEXT_CAP } from '@/lib/assistant/types'
import type { ArtifactView } from '@/lib/assistant/types'
import type { LoadedArtifact } from '@/lib/assistant/renderTools'
import { Download, Eye, FileBox, FileImage, FileSpreadsheet, FileText } from '@lucide/vue'

const props = defineProps<{ title: string; caption?: string; artifact: ArtifactView }>()

const TEXT_KINDS = new Set(['text', 'markdown', 'table'])

// The viewers stay in their own chunks, fetched only for the kind a card shows.
const HtmlPreview = defineAsyncComponent(() => import('@/components/preview/HtmlPreview.vue'))
const MarkdownPreview = defineAsyncComponent(() => import('@/components/preview/MarkdownPreview.vue'))

// A restored card holds the object's record but not its bytes; they are read
// again here and shown from `loaded`.
const loaded = ref<LoadedArtifact | null>(null)
const fetched = ref<string | null>(null)
const loading = ref(false)
const failed = ref<string | null>(null)
let readId = 0

const classified = computed(() => classifyObject({ key: props.artifact.name || props.artifact.key, contentType: props.artifact.contentType }))
// An artifact above the byte cap was never fetched, so it stays a download row.
const kind = computed(() =>
  loaded.value?.kind ?? (props.artifact.previewKind === 'download' ? 'download' : classified.value.kind))
const isText = computed(() => TEXT_KINDS.has(kind.value))
// An HTML report is shown as the page it is, never as its markup.
const isHtml = computed(() =>
  isText.value
  && (/\.x?html?$/i.test(props.artifact.name || props.artifact.key)
    || props.artifact.contentType.toLowerCase().startsWith('text/html')))
const delimiter = computed(() => (props.artifact.key.toLowerCase().endsWith('.tsv') ? '\t' : ','))
const url = computed(() => loaded.value?.url ?? props.artifact.url)
// A stored card's address is data; only the tab's own bytes or a web address may be a link.
const downloadHref = computed(() => (url.value.startsWith('blob:') || isHttpUrl(url.value) ? url.value : ''))
const size = computed(() => loaded.value?.size ?? props.artifact.size)
const isDownload = computed(() => kind.value !== 'image' && !isText.value)

// The bytes normally arrive with the card; a card without them reads the URL.
const text = computed(() => (isText.value ? more.value?.text ?? props.artifact.text ?? loaded.value?.text ?? fetched.value : null))
// A long text shows its first lines until the reader asks for the rest; a cut
// read fetches more of the file only then.
const expanded = ref(false)
const more = ref<{ text: string; truncated: boolean } | null>(null)
const readingMore = ref(false)
const truncated = computed(() => more.value?.truncated ?? loaded.value?.truncated ?? props.artifact.truncated ?? false)
const shown = computed(() => (text.value === null || expanded.value ? { text: text.value ?? '', cut: false } : firstLines(text.value)))
// The download row names the size itself; a shown file needs it in the footer.
const previewed = computed(() => !loading.value && !failed.value && (kind.value === 'image' || isText.value))

const frame = ref<InstanceType<typeof CardFrame> | null>(null)
const icon = computed(() => (kind.value === 'image' ? FileImage : kind.value === 'table' ? FileSpreadsheet : isText.value ? FileText : FileBox))
const link = computed(() => ({ bucket: props.artifact.bucket, objectKey: props.artifact.key, nodeId: props.artifact.nodeId, name: props.artifact.name, size: size.value }))
// What the large view has more room for: a picture, a page, a table or a text that was read.
const enlargeable = computed(() => previewed.value && (kind.value === 'image' ? Boolean(url.value) : text.value !== null))
const save = () => {
  const anchor = document.createElement('a')
  anchor.href = downloadHref.value
  anchor.download = props.artifact.name
  anchor.rel = 'noopener'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
}

// A stored card that has neither its URL nor its text reads the object again.
const needsObject = computed(() =>
  !props.artifact.url && props.artifact.previewKind !== 'download' && !(isText.value && props.artifact.text !== undefined))

function release(target: LoadedArtifact | null) {
  if (target?.url.startsWith('blob:')) URL.revokeObjectURL(target.url)
}

async function readText(target: string) {
  const id = ++readId
  loading.value = true
  failed.value = null
  fetched.value = null
  try {
    const response = await fetch(target, { headers: { Range: `bytes=0-${ARTIFACT_TEXT_CAP - 1}` } })
    if (!response.ok) throw new Error(`This file could not be read (HTTP ${response.status}).`)
    const bytes = await readStart(response, ARTIFACT_TEXT_CAP)
    if (id !== readId) return
    fetched.value = decodeStart(bytes, bytes.length < ARTIFACT_TEXT_CAP)
  } catch (cause) {
    if (id === readId) failed.value = errorMessage(cause)
  } finally {
    if (id === readId) loading.value = false
  }
}

// The same read path and byte cap as the show_artifact tool.
async function readObject() {
  const id = ++readId
  loading.value = true
  failed.value = null
  try {
    const { loadArtifact } = await import('@/composables/useAssistantChat')
    const result = await loadArtifact({
      bucket: props.artifact.bucket,
      key: props.artifact.key,
      versionId: props.artifact.versionId,
      nodeId: props.artifact.nodeId,
      endpointUrl: props.artifact.endpointUrl,
      contentType: props.artifact.contentType || undefined,
      filename: props.artifact.name || undefined,
      size: props.artifact.size,
    })
    if (id !== readId) {
      release(result)
      return
    }
    loaded.value = result
  } catch (cause) {
    if (id === readId) failed.value = errorMessage(cause)
  } finally {
    if (id === readId) loading.value = false
  }
}

async function toggleMore() {
  expanded.value = !expanded.value
  if (!expanded.value || !truncated.value || more.value || readingMore.value) return
  const id = readId
  readingMore.value = true
  try {
    const { loadArtifact } = await import('@/composables/useAssistantChat')
    const result = await loadArtifact({
      bucket: props.artifact.bucket,
      key: props.artifact.key,
      versionId: props.artifact.versionId,
      nodeId: props.artifact.nodeId,
      endpointUrl: props.artifact.endpointUrl,
      contentType: props.artifact.contentType || undefined,
      filename: props.artifact.name || undefined,
      size: props.artifact.size,
    }, ARTIFACT_TEXT_CAP)
    if (id === readId && result.text !== undefined) more.value = { text: result.text, truncated: Boolean(result.truncated) }
  } catch (cause) {
    if (id === readId) failed.value = errorMessage(cause)
  } finally {
    readingMore.value = false
  }
}

watch(
  () => [props.artifact.url, props.artifact.text, props.artifact.previewKind] as const,
  () => {
    ++readId
    release(loaded.value)
    loaded.value = null
    fetched.value = null
    more.value = null
    failed.value = null
    loading.value = false
    if (needsObject.value) void readObject()
    else if (isText.value && props.artifact.text === undefined && props.artifact.url) void readText(props.artifact.url)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  ++readId
  release(loaded.value)
})
</script>

<template>
  <CardFrame ref="frame" :icon="icon" :title="title">
    <template #title><ObjectLink v-bind="link" class="break-all hover:text-primary hover:underline" :title="`Open ${artifact.bucket}/${artifact.key}`">{{ title }}</ObjectLink></template>
    <template #actions>
      <ObjectLink v-bind="link" :class="cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-7 gap-1.5 px-2.5')" title="Open the file viewer"><Eye class="size-3.5" aria-hidden="true" /> Open</ObjectLink>
    </template>
    <p v-if="caption" class="border-b border-border-subtle px-3 py-2 text-foreground/85">{{ caption }}</p>

    <div v-if="loading" class="px-3 py-6"><Spinner label="Loading the file…" show-label /></div>

    <button v-else-if="kind === 'image' && !failed" type="button" class="grid w-full cursor-zoom-in place-items-center bg-muted/40 p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" :aria-label="`Open ${artifact.name} large`" @click="frame?.enlarge()">
      <img :src="url" :alt="artifact.name" class="max-h-80 max-w-full rounded object-contain" />
    </button>

    <template v-else-if="isText && !failed">
      <template v-if="text !== null">
        <div v-if="isHtml" class="p-3"><HtmlPreview :text="text" :name="artifact.name" /></div>
        <CsvRows v-else-if="kind === 'table'" :text="shown.text" :delimiter="delimiter" @enlarge="frame?.enlarge()" />
        <div v-else-if="kind === 'markdown'" class="p-3"><MarkdownPreview :text="shown.text" /></div>
        <CodeLines v-else :text="shown.text" :language="classified.language" />
        <div v-if="!isHtml && (shown.cut || expanded || truncated)" class="border-t border-border-subtle px-3 py-2">
          <Button variant="outline" size="sm" class="h-7 text-xs" :disabled="readingMore" @click="toggleMore">
            {{ readingMore ? 'Reading…' : expanded ? 'Show less' : 'Show more' }}
          </Button>
        </div>
      </template>
    </template>

    <div v-else class="space-y-3 px-3 py-3">
      <Notice v-if="failed" tone="error">{{ failed }}</Notice>
      <div class="flex min-h-9 items-center gap-2.5">
        <ObjectIcon :name="artifact.name" class="size-5" />
        <span class="min-w-0 flex-1 break-all font-medium text-foreground">{{ artifact.name }}</span>
        <span v-if="size !== undefined" class="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">{{ formatBytes(size) }}</span>
        <a v-if="downloadHref && isDownload" :href="downloadHref" :download="artifact.name" :class="cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-7')"><Download class="size-3.5" aria-hidden="true" /> Download</a>
        <ObjectLink v-else v-bind="link" :class="cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-7')" title="Open the file viewer"><Eye class="size-3.5" aria-hidden="true" /> Open</ObjectLink>
      </div>
    </div>

    <p class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-t border-border-subtle px-3 py-2 text-xs text-muted-foreground">
      <span class="hash min-w-0 flex-1 break-all">
        <BucketLink :bucket="artifact.bucket" class="text-primary hover:underline" :title="`Open the bucket ${artifact.bucket}`">{{ artifact.bucket }}</BucketLink>/<ObjectLink v-bind="link" class="text-primary hover:underline">{{ artifact.key }}</ObjectLink>
      </span>
      <span v-if="previewed && size !== undefined" class="whitespace-nowrap tabular-nums">{{ formatBytes(size) }}</span>
    </p>

    <template v-if="enlargeable" #large-actions>
      <SaveMenu :choices="downloadHref ? [{ label: 'Download', run: save }] : []" :copy="text === null ? undefined : () => copyToClipboard(text ?? '')" copy-label="Copy the text" />
    </template>
    <template v-if="enlargeable" #large>
      <p v-if="caption" class="mb-3 text-foreground/85">{{ caption }}</p>
      <p v-if="isText && !isHtml && truncated" class="mb-3 text-xs text-muted-foreground">The start of the file. <ObjectLink v-bind="link" class="font-medium text-primary hover:underline">Open the whole file</ObjectLink></p>
      <div v-if="kind === 'image'" class="grid place-items-center rounded-lg bg-muted/40 p-4"><img :src="url" :alt="artifact.name" class="max-h-[70dvh] max-w-full object-contain" /></div>
      <HtmlPreview v-else-if="isHtml" :text="text ?? ''" :name="artifact.name" />
      <CsvRows v-else-if="kind === 'table'" :text="text ?? ''" :delimiter="delimiter" large />
      <MarkdownPreview v-else-if="kind === 'markdown'" :text="text ?? ''" />
      <div v-else class="overflow-hidden rounded-lg border border-border-subtle"><CodeLines :text="text ?? ''" :language="classified.language" /></div>
    </template>
  </CardFrame>
</template>
