<script setup lang="ts">
// Two texts the assistant asked to compare. The card shows the changes with the lines around them, the
// large view both texts whole.
import { computed, ref } from 'vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import DiffLines from '@/components/assistant/cards/DiffLines.vue'
import Button from '@/components/ui/Button.vue'
import { diffRows, foldRows } from '@/lib/assistant/diffRows'
import type { DiffView } from '@/lib/assistant/types'
import { ArrowRight, GitCompare } from '@lucide/vue'

const props = defineProps<{ view: DiffView }>()

/** The most lines the card shows before it leaves the rest to the large view. */
const MOST = 24

const frame = ref<InstanceType<typeof CardFrame> | null>(null)
const rows = computed(() => diffRows(props.view.before, props.view.after))
const added = computed(() => rows.value.filter((row) => row.kind === 'add').length)
const removed = computed(() => rows.value.filter((row) => row.kind === 'remove').length)
const cut = computed(() => foldRows(rows.value).length > MOST)
</script>

<template>
  <CardFrame ref="frame" :icon="GitCompare" :title="view.title">
    <template #actions>
      <span class="flex gap-1.5 pr-1 text-xs font-semibold tabular-nums" :title="`${added} added, ${removed} removed`"><span class="text-status-ok">+{{ added }}</span><span class="text-status-failed">-{{ removed }}</span></span>
    </template>
    <p class="flex flex-wrap items-center gap-x-1.5 border-b border-border-subtle px-3 py-2 text-xs text-muted-foreground">
      <span class="break-all">{{ view.beforeLabel }}</span><ArrowRight class="size-3 shrink-0" aria-hidden="true" /><span class="break-all font-medium text-foreground">{{ view.afterLabel }}</span>
    </p>
    <p v-if="!added && !removed" class="px-3 py-4 text-center text-muted-foreground">{{ view.truncated ? 'No differences in the first part; only the start was compared.' : 'Both are the same' }}</p>
    <template v-else>
      <DiffLines :before="view.before" :after="view.after" folded :most="MOST" />
      <p v-if="view.truncated" class="border-t border-border-subtle px-3 py-1.5 text-xs text-muted-foreground">Only the start of each text was compared.</p>
    </template>
    <template v-if="cut" #footer><Button variant="outline" size="sm" @click="frame?.enlarge()">{{ view.truncated ? 'More changes' : 'All changes' }}</Button></template>
    <template #large><div class="@container overflow-hidden rounded-lg border border-border-subtle"><DiffLines :before="view.before" :after="view.after" /><p v-if="view.truncated" class="border-t border-border-subtle px-3 py-1.5 text-xs text-muted-foreground">Only the start of each text was compared.</p></div></template>
  </CardFrame>
</template>
