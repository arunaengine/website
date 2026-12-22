<script setup lang="ts">
import { computed, ref } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import {
  displayName,
  entityName,
  findEntity,
  propertyLabel,
  rootId,
  type CrateDraft,
  type LiveIssue,
} from '@/lib/crate/editor'
import type { CheckIssue } from '@/lib/crate/issues'
import type { VocabIndex } from '@/lib/profiles/vocabulary'
import { spaced } from '@/lib/utils'
import { ChevronDown, ChevronUp } from '@lucide/vue'

// Everything outstanding in one place: the editor's own advisory checks and what the node answered
// (a rejected preview or write), each with a jump. The bar counts them and opens the list, which
// leads to the next field. The default slot holds the save action, `status` the verdict of the
// node in a word, and `check` the same in full with its button, inside the list.
const props = defineProps<{ draft: CrateDraft; issues: LiveIssue[]; nodeIssues?: CheckIssue[]; calm?: boolean; vocab?: VocabIndex | null }>()
/** `issue`: the key of the entry, so the page can go to its field. */
const emit = defineEmits<{ (e: 'jump', entityId: string, issue?: string): void; (e: 'next'): void }>()

type Tone = 'error' | 'warning' | 'rejected' | 'advisory'

interface Entry {
  key: string
  entityId: string
  tone: Tone
  message: string
  detail?: string
}

const TONE_LABEL: Record<Tone, string> = {
  error: 'Fix',
  warning: 'Consider',
  rejected: 'Node',
  advisory: 'Advisory',
}
const TONE_VARIANT = {
  error: 'destructive',
  warning: 'warn',
  rejected: 'destructive',
  advisory: 'secondary',
} as const

const expanded = ref(false)

const entries = computed<Entry[]>(() => [
  ...props.issues.map((issue) => ({
    key: issue.key,
    entityId: issue.entityId,
    tone: issue.severity,
    message: issue.message,
  })),
  ...(props.nodeIssues ?? []).map((issue) => ({
    key: issue.key,
    entityId: issue.entityId,
    tone: issue.severity === 'violation' ? ('rejected' as const) : ('advisory' as const),
    message: issue.message,
    detail: spaced([issue.code, issue.path]),
  })),
])

const counts = computed(() => {
  const count = (tone: Tone) => entries.value.filter((entry) => entry.tone === tone).length
  return { error: count('error'), warning: count('warning'), rejected: count('rejected'), advisory: count('advisory') }
})
const summary = computed(() => {
  const total = entries.value.length
  if (!total) return 'No open issues'
  // A fresh draft has fields to fill in, not issues; its suggestions wait in the list.
  if (props.calm && counts.value.error) return `${counts.value.error} missing`
  // Nothing here blocks the save, so it is advice and not an issue.
  if (!counts.value.error && !counts.value.rejected) return total === 1 ? '1 suggestion' : `${total} suggestions`
  return total === 1 ? '1 open issue' : `${total} open issues`
})

// The required fields of a fresh dataset by their names, the first three as links in the bar.
const missing = computed(() => {
  const fields = new Map<string, { key: string; entityId: string; label: string }>()
  for (const issue of props.calm ? props.issues : []) {
    if (issue.severity !== 'error' || !issue.property || issue.entityId !== rootId(props.draft) || fields.has(issue.property)) continue
    // "datePublished" reads as "Date published", like the label of its field.
    const words = propertyLabel(props.vocab ?? null, issue.property).replace(/([a-z])([A-Z])/g, (_, end: string, start: string) => `${end} ${start.toLowerCase()}`)
    fields.set(issue.property, { key: issue.key, entityId: issue.entityId, label: words.charAt(0).toUpperCase() + words.slice(1) })
  }
  return [...fields.values()].slice(0, 3)
})

const groups = computed(() => {
  const grouped = new Map<string, Entry[]>()
  for (const entry of entries.value) {
    grouped.set(entry.entityId, [...(grouped.get(entry.entityId) ?? []), entry])
  }
  return [...grouped.entries()].map(([entityId, list]) => ({
    entityId,
    name: entityId === rootId(props.draft)
      ? entityName(props.draft.entities[0]) || 'This dataset'
      : displayName(findEntity(props.draft, entityId)) || entityId,
    entries: list,
  }))
})

function jump(entityId: string, issue?: string) {
  expanded.value = false
  emit('jump', entityId, issue)
}
</script>

<template>
  <!-- It reaches to the edges of the window; on a phone it stands on the bottom bar. At the right it
       leaves room for the assistant button, which the margin of a wide page holds. -->
  <section class="sticky page-bleed mt-auto bottom-[calc(3.5625rem+max(env(safe-area-inset-bottom),0.5rem))] z-20 border-t border-border-subtle bg-background/95 backdrop-blur md:bottom-0 @min-[60rem]:ml-0 @min-[60rem]:rounded-tl-xl @min-[60rem]:border-l">
    <div v-if="expanded" class="w-full page-x @min-[60rem]:px-5 max-h-48 overflow-y-auto py-3 md:max-h-64">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 pb-1 text-xs">
        <Button v-if="issues.length && !calm" variant="outline" size="sm" class="h-7 px-2.5" title="Go to the next open issue" @click="emit('next')">Next</Button>
        <slot name="check" />
      </div>
      <div v-for="group in groups" :key="group.entityId" class="border-b border-border-subtle py-2 last:border-0">
        <div class="flex items-center gap-3">
          <p class="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{{ group.name }}</p>
          <Button variant="ghost" size="sm" @click="jump(group.entityId)">Open</Button>
        </div>
        <ul class="mt-1 space-y-1">
          <!-- Each entry goes to its field. -->
          <li v-for="entry in group.entries" :key="entry.key">
            <button type="button" class="flex w-full items-start gap-2 rounded-md px-1 py-0.5 text-left hover:bg-muted/50" @click="jump(group.entityId, entry.key)">
              <Badge :variant="calm && entry.tone === 'error' ? 'secondary' : TONE_VARIANT[entry.tone]" size="sm" class="mt-0.5 shrink-0">{{ calm && entry.tone === 'error' ? 'Required' : TONE_LABEL[entry.tone] }}</Badge>
              <span class="min-w-0 flex-1 text-xs text-foreground">
                {{ entry.message }}
                <span v-if="entry.detail" class="ml-1 font-mono text-xs text-muted-foreground">{{ entry.detail }}</span>
              </span>
            </button>
          </li>
        </ul>
      </div>
    </div>

    <div data-tutorial="dataset-issues" class="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 pl-4 pr-20 sm:pl-6 md:pr-16 lg:pl-11 lg:pr-11 @min-[60rem]:pl-5">
      <!-- A fresh draft names the fields it waits for; on a phone they stand below their count. -->
      <div class="flex flex-col gap-x-4 sm:flex-row sm:flex-wrap sm:items-center">
        <button
          type="button"
          class="flex items-center gap-2 rounded-md text-left text-[13px] font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        >
          <component :is="expanded ? ChevronDown : ChevronUp" class="size-3.5 text-muted-foreground" aria-hidden="true" />
          {{ summary }}
        </button>
        <ul v-if="missing.length" class="flex flex-wrap gap-x-4 text-[13px] max-sm:pl-[1.375rem] max-sm:gap-x-3">
          <li v-for="field in missing" :key="field.key"><button type="button" class="font-medium text-primary hover:underline" @click="jump(field.entityId, field.key)">{{ field.label }}</button></li>
        </ul>
      </div>
      <slot name="status" />
      <span class="ml-auto flex min-w-0 flex-1 basis-72 flex-wrap max-sm:basis-auto items-center justify-end gap-2"><slot /></span>
    </div>
  </section>
</template>
