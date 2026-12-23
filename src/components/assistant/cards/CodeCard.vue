<script setup lang="ts">
// A code, query or config block the assistant asked to show. A long one shows its start; the large
// view has all of it.
import { computed, ref } from 'vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import CodeLines from '@/components/assistant/cards/CodeLines.vue'
import SaveMenu from '@/components/assistant/cards/SaveMenu.vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import type { CodeView } from '@/lib/assistant/types'
import { formatCount } from '@/lib/formatCount'
import { copyToClipboard } from '@/lib/utils'
import { Code } from '@lucide/vue'

const props = defineProps<{ view: CodeView }>()

/** A block up to this many lines shows whole; a longer one shows its first ones. */
const WHOLE = 24
const FIRST = 16

const frame = ref<InstanceType<typeof CardFrame> | null>(null)
const lines = computed(() => props.view.code.replace(/\n$/, '').split('\n'))
const cut = computed(() => lines.value.length > WHOLE)
const shown = computed(() => (cut.value ? lines.value.slice(0, FIRST).join('\n') : props.view.code))
</script>

<template>
  <CardFrame ref="frame" :icon="Code" :title="view.title" :meta="view.language">
    <template #actions><CopyButton :value="view.code" label="Copy the code" class="size-7!" /></template>
    <p v-if="view.caption" class="border-b border-border-subtle px-3 py-2 text-foreground/85">{{ view.caption }}</p>
    <CodeLines :text="shown" :language="view.language" />
    <template v-if="cut" #footer><Button variant="outline" size="sm" @click="frame?.enlarge()">All {{ formatCount(lines.length) }} lines</Button></template>
    <template #large-actions><SaveMenu :choices="[]" :copy="() => copyToClipboard(view.code)" copy-label="Copy the code" /></template>
    <template #large>
      <p v-if="view.caption" class="mb-3 text-foreground/85">{{ view.caption }}</p>
      <div class="overflow-hidden rounded-lg border border-border-subtle"><CodeLines :text="view.code" :language="view.language" /></div>
    </template>
  </CardFrame>
</template>
