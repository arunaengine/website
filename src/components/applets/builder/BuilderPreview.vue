<script setup lang="ts">
// The applet's page as it will serve, in a sandboxed frame that runs no script, below the address it
// will have; a sample stands without one. The frame takes the height of what it shows, measured after it drew; a table shows its
// first rows and says how many. Until the page can be drawn a sketch of its kind stands there.
import { computed, nextTick, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { previewHtml } from '@/lib/applets/page'
import { safeHtmlDocument } from '@/lib/htmlDocument'
import { proposedNames } from '@/lib/applets/steps'
import AppletSketch from './AppletSketch.vue'
import { useBuilderPage } from './page'

const { builder, done, host } = useBuilderPage()
const shown = computed(() => done(1))
const address = computed(() => (host.value ? `${builder.draft.slug || 'applet'}.${host.value.domain}` : ''))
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
  <div class="flex flex-col p-5" data-builder-preview>
    <h2 class="mb-4 text-xs font-medium text-muted-foreground">Preview</h2>
    <div class="mx-auto my-auto w-full overflow-hidden rounded-xl border border-border bg-card" :class="shown ? 'shadow-lg' : 'max-w-sm'">
      <p v-if="shown" class="flex h-10 items-center border-b border-border-subtle bg-muted/50 px-3">
        <span class="w-full truncate rounded-md border border-border-subtle bg-card px-2.5 py-1 text-center font-mono text-xs leading-4 text-muted-foreground">{{ address || '\u00a0' }}</span>
      </p>
      <iframe
        v-if="shown"
        ref="frame"
        :srcdoc="html"
        title="Preview of the applet, shown without scripts"
        sandbox="allow-same-origin"
        referrerpolicy="no-referrer"
        scrolling="no"
        :style="height ? { height: `${height}px` } : undefined"
        class="block w-full bg-white"
        @load="measure"
      />
      <AppletSketch v-else :kind="builder.draft.spec.kind ?? 'chart'" />
    </div>
  </div>
</template>
