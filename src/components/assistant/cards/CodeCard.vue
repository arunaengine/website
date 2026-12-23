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
import { languageName } from '@/lib/codeLanguage'
import { formatCount } from '@/lib/formatCount'
import { copyToClipboard } from '@/lib/utils'
import { Code } from '@lucide/vue'

/** `quiet`: a block of the written answer, with its language as the title; `open` while it is written. */
const props = defineProps<{ view: CodeView; quiet?: boolean; open?: boolean }>()

/** A block up to this many lines shows whole; a longer one shows its first ones. */
const WHOLE = 24
const FIRST = 16

const frame = ref<InstanceType<typeof CardFrame> | null>(null)
const lines = computed(() => props.view.code.replace(/\n$/, '').split('\n'))
const cut = computed(() => lines.value.length > WHOLE)
// A block that grows line by line keeps the lines it already showed.
const shown = computed(() => (cut.value ? lines.value.slice(0, props.quiet ? WHOLE : FIRST).join('\n') : props.view.code))
// Numbers help to talk about a script; a command or a plain text needs none. Colors come once it is whole.
const numbered = computed(() => !props.quiet || !['', 'text', 'txt', 'plaintext', 'shell'].includes(props.view.language))
const language = computed(() => (props.open ? '' : props.view.language))
// "Text" and "Code" say nothing beside the title.
const named = computed(() => { const name = languageName(props.view.language); return props.quiet || ['Text', 'Code'].includes(name) ? undefined : name })
</script>

<template>
  <CardFrame ref="frame" :quiet="quiet" :icon="Code" :title="view.title" :meta="named">
    <template #actions><CopyButton :value="view.code" label="Copy the code" class="size-7!" /></template>
    <p v-if="view.caption" class="border-b border-border-subtle px-3 py-2 text-foreground/85">{{ view.caption }}</p>
    <CodeLines :text="shown" :language="language" :plain="!numbered" />
    <template v-if="cut" #footer><Button variant="outline" size="sm" @click="frame?.enlarge()">All {{ formatCount(lines.length) }} lines</Button></template>
    <template v-if="!quiet || cut" #large-actions><SaveMenu :choices="[]" :copy="() => copyToClipboard(view.code)" copy-label="Copy the code" /></template>
    <template v-if="!quiet || cut" #large>
      <p v-if="view.caption" class="mb-3 text-foreground/85">{{ view.caption }}</p>
      <div class="overflow-hidden rounded-lg border border-border-subtle"><CodeLines :text="view.code" :language="language" :plain="!numbered" /></div>
    </template>
  </CardFrame>
</template>
