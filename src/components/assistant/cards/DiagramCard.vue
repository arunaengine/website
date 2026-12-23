<script setup lang="ts">
// A Mermaid diagram of an answer, drawn as an image in the colors of the portal. A wide flowchart
// stands upright where the room is narrow, so its words stay readable; a saved picture is as written.
import { computed, ref, useId, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import CodeLines from '@/components/assistant/cards/CodeLines.vue'
import SaveMenu from '@/components/assistant/cards/SaveMenu.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { saveBlob } from '@/composables/useKeyedRead'
import { useTheme } from '@/composables/useTheme'
import { diagramName, diagramUrl, drawDiagram, uprightSource, type Diagram } from '@/lib/assistant/diagram'
import { fileStem, pngOf } from '@/lib/charts/picture'
import { Shapes } from '@lucide/vue'

/** `open` while the answer is still being written, when the source is not whole yet. */
const props = defineProps<{ source: string; open?: boolean }>()

/** Below this scale the words of a wide flowchart are too small to read. */
const READABLE = 0.75

const id = `diagram-${useId()}`
const { isDark } = useTheme()
const [box, largeBox] = [ref<HTMLElement | null>(null), ref<HTMLElement | null>(null)]
const [small, large] = [useElementSize(box), useElementSize(largeBox)]
const drawn = ref<Diagram | null>(null)
const upright = ref<Diagram | null>(null)
const failed = ref(false)

watch(() => [props.source, props.open, isDark.value] as const, async ([source, open, dark], _previous, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  if (open || typeof document === 'undefined') return
  failed.value = false
  try {
    const whole = await drawDiagram(id, source, dark)
    const other = uprightSource(source)
    const turned = other ? await drawDiagram(`${id}-upright`, other, dark).catch(() => null) : null
    if (current) [drawn.value, upright.value] = [whole, turned]
  } catch {
    if (current) [drawn.value, upright.value, failed.value] = [null, null, true]
  }
}, { immediate: true })

const fitting = (width: number) => (drawn.value && upright.value && width && width / drawn.value.width < READABLE ? upright.value : drawn.value)
const shown = computed(() => fitting(small.width.value))
const enlarged = computed(() => fitting(large.width.value))
const title = computed(() => diagramName(props.source))
const png = () => pngOf(drawn.value!.svg)
const choices = [
  { label: 'PNG image', run: async () => saveBlob(await png(), `${fileStem(title.value)}.png`) },
  { label: 'SVG image', run: () => saveBlob(new Blob([drawn.value!.svg], { type: 'image/svg+xml' }), `${fileStem(title.value)}.svg`) },
]
const copy = () => navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })])
</script>

<template>
  <CardFrame :icon="Shapes" :title="title" data-diagram>
    <template v-if="failed">
      <div class="p-3"><Notice tone="warning">This diagram could not be drawn. Its text is below.</Notice></div>
      <CodeLines :text="source" />
    </template>
    <div v-else class="graph-ground px-3 py-4">
      <div ref="box" class="grid min-h-24 place-items-center">
        <img v-if="shown" :src="diagramUrl(shown.svg)" :width="shown.width" :height="shown.height" :alt="`${title} of this answer`" class="h-auto max-w-full" />
        <Spinner v-else label="Drawing" show-label />
      </div>
    </div>
    <template v-if="drawn" #large-actions><SaveMenu :choices="choices" :copy="copy" copy-label="Copy the picture" /></template>
    <template v-if="drawn" #large>
      <div class="graph-ground rounded-lg p-6 max-sm:p-3">
        <div ref="largeBox" class="grid min-h-64 place-items-center">
          <img v-if="enlarged" :src="diagramUrl(enlarged.svg)" :alt="`${title} of this answer`" class="w-full object-contain" :class="enlarged === upright ? '' : 'max-h-[70dvh]'" :style="{ maxWidth: `${enlarged.width * (enlarged === upright ? 1 : 1.6)}px` }" />
        </div>
      </div>
    </template>
  </CardFrame>
</template>
