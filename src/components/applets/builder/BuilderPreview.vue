<script setup lang="ts">
// The applet's page as it will serve, in a sandboxed frame that runs no script. The frame takes the
// height of what it shows, measured after it drew; a table shows its first rows and says how many.
import { computed, nextTick, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { previewHtml } from '@/lib/applets/page'
import { safeHtmlDocument } from '@/lib/htmlDocument'
import { proposedNames } from '@/lib/applets/steps'
import { useBuilderPage } from './page'

const { builder, done } = useBuilderPage()
const shown = computed(() => done(1))
const html = computed(() => {
  if (!shown.value) return ''
  const draft = builder.draft
  return safeHtmlDocument(previewHtml(draft.spec, draft.name.trim() || proposedNames(draft.spec)[0] || 'New applet', builder.table.value)).html
})

// Without allow-scripts nothing runs inside; allow-same-origin only lets this page read the height.
const frame = ref<HTMLIFrameElement | null>(null)
const height = ref(0)
const { width } = useElementSize(frame)
function measure() {
  // The page's main column ends where its content ends, whatever height the frame has now.
  const main = frame.value?.contentDocument?.querySelector('main')
  const border = frame.value ? frame.value.offsetHeight - frame.value.clientHeight : 0
  if (main) height.value = Math.ceil(main.getBoundingClientRect().bottom) + border
}
watch(width, () => void nextTick(measure))
</script>

<template>
  <div data-builder-preview>
    <iframe
      v-if="shown"
      ref="frame"
      :srcdoc="html"
      title="Preview of the applet, shown without scripts"
      sandbox="allow-same-origin"
      referrerpolicy="no-referrer"
      scrolling="no"
      :style="height ? { height: `${height}px` } : undefined"
      class="block w-full rounded-md border border-border bg-white"
      @load="measure"
    />
    <p v-else class="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">The preview shows as soon as the data and what people see are chosen.</p>
  </div>
</template>
