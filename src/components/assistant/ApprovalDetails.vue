<script setup lang="ts">
// All of one approval in a centered dialog: every fact, every file, the whole content, and the call as
// the assistant sent it. It is only for reading; the answer is given on the card.
import { computed, ref } from 'vue'
import ApprovalFacts from '@/components/assistant/ApprovalFacts.vue'
import ApprovalFiles from '@/components/assistant/ApprovalFiles.vue'
import ContentPeek from '@/components/assistant/ContentPeek.vue'
import ToolCallCard from '@/components/assistant/ToolCallCard.vue'
import { thingIcon } from '@/components/assistant/things'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import ListPager from '@/components/ui/ListPager.vue'
import PageTile from '@/components/ui/PageTile.vue'
import type { ApprovalText } from '@/lib/assistant/approvalText'
import { MOST_LINES, peekLines } from '@/lib/assistant/peekLines'
import type { ApprovalRequest } from '@/lib/assistant/types'
import { formatCount } from '@/lib/formatCount'

const props = defineProps<{ text: ApprovalText; request: ApprovalRequest; raised?: boolean }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const page = ref(1)
const pageSize = ref(10)
const files = computed(() => props.text.files.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const hidden = computed(() => (props.text.content ? peekLines(props.text.content).hidden : 0))
</script>

<template>
  <!-- The window of the assistant floats above the ground of every dialog, so one of its own dims it too. -->
  <Teleport v-if="raised" to="section[data-assistant-layer]"><div class="absolute -inset-px z-10 rounded-[inherit] bg-black/50 backdrop-blur-sm" aria-hidden="true" @click="emit('close')" /></Teleport>
  <DetailDialog open fit :content-class="raised ? 'max-w-3xl z-[var(--z-assistant-modal)]' : 'max-w-3xl'" @update:open="(open: boolean) => { if (!open) emit('close') }">
    <template #header>
      <div class="flex items-center gap-3">
        <PageTile :tone="text.danger ? 'danger' : 'neutral'"><component :is="thingIcon(text.about.thing)" class="size-5" /></PageTile>
        <div class="min-w-0">
          <DialogTitle>{{ text.about.action }}</DialogTitle>
          <DialogDescription :class="text.about.name ? '' : 'sr-only'">{{ text.about.name ? `“${text.about.name}”` : 'Everything this approval is about' }}</DialogDescription>
        </div>
      </div>
    </template>
    <div class="space-y-6 text-[13px] leading-[18px]" data-approval-details>
      <ApprovalFacts v-if="text.facts.length" :facts="text.facts" />
      <ul v-if="text.changes.length" class="space-y-1.5"><li v-for="(line, index) in text.changes" :key="index" class="break-words text-foreground">{{ line }}</li></ul>
      <section v-if="text.files.length" class="overflow-hidden rounded-lg border border-border-subtle">
        <h4 class="type-label border-b border-border-subtle px-3 py-2">{{ text.filesLabel }}</h4>
        <ApprovalFiles :files="files" whole class="px-3 py-3" />
        <ListPager v-if="text.files.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="text.files.length" class="border-t border-border-subtle" />
      </section>
      <section v-if="text.content" class="overflow-hidden rounded-lg border border-border-subtle">
        <h4 class="type-label border-b border-border-subtle px-3 py-2">{{ text.content.title }}</h4>
        <ContentPeek :content="text.content" />
        <p v-if="hidden" class="border-t border-border-subtle px-3 py-2 text-muted-foreground">The first {{ formatCount(MOST_LINES) }} lines. {{ formatCount(hidden) }} more are not shown.</p>
      </section>
      <section>
        <h4 class="type-label mb-2">The call as sent</h4>
        <ToolCallCard :call="request" />
      </section>
    </div>
  </DetailDialog>
</template>
