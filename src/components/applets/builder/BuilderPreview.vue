<script setup lang="ts">
// The applet's page as it will serve, in a sandboxed frame without scripts. Before there is something
// to show, one line says when it comes.
import { computed, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import { FIRST_ROWS, previewHtml } from '@/lib/applets/page'
import { safeHtmlDocument } from '@/lib/htmlDocument'
import { proposedNames } from '@/lib/applets/steps'
import { useBuilderPage } from './page'

const { builder, done } = useBuilderPage()
const box = ref<HTMLElement | null>(null)
const { width } = useElementSize(box)
const shown = computed(() => done(1))
const html = computed(() => {
  if (!shown.value) return ''
  const draft = builder.draft
  return safeHtmlDocument(previewHtml(draft.spec, draft.name.trim() || proposedNames(draft.spec)[0] || 'New applet', builder.table.value)).html
})
// The frame cannot be measured, so it takes the height the page needs; nothing scrolls inside it.
const height = computed(() => {
  const spec = builder.draft.spec
  if (spec.kind === 'form') return 190 + 72 * ((spec.form?.fields.length ?? 0) + (spec.form?.files ?? 1))
  if (spec.kind === 'table') return 230 + 33 * Math.min(FIRST_ROWS, builder.table.value?.rows.length ?? 0)
  // The chart is drawn 640 by 300 and scales with the page, which is 32 pixels narrower than the frame.
  const chart = (Math.min(960, Math.max(320, width.value) - 32) - 26) * (300 / 640)
  return Math.round(190 + chart + (spec.filters.length ? 64 : 0) + (spec.chart?.split ? 32 : 0))
})
</script>

<template>
  <div ref="box" data-builder-preview>
    <iframe v-if="shown" :srcdoc="html" title="Preview of the applet, shown without scripts" sandbox="" referrerpolicy="no-referrer" :style="{ height: `${height}px` }" scrolling="no" class="w-full rounded-md border border-border bg-white" />
    <p v-else class="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">The preview shows as soon as the data and what people see are chosen.</p>
  </div>
</template>
