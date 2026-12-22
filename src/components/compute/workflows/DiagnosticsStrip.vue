<script setup lang="ts">
// The problems of the workflow in a bar below the editor, never a side sheet: counts when
// folded, the list when open. A problem with a step or a line jumps there.
import { computed, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { usePagedList } from '@/composables/usePagedList'
import { formatCount } from '@/lib/formatCount'
import type { StudioDiagnostic } from '@/composables/useWorkflowStudio'
import { ChevronDown, ChevronUp, CircleCheck } from '@lucide/vue'

const props = defineProps<{ diagnostics: StudioDiagnostic[]; validating?: boolean; validateError?: string | null; checked?: boolean }>()
const emit = defineEmits<{ (e: 'jump', diagnostic: StudioDiagnostic): void }>()

const errors = computed(() => props.diagnostics.filter((entry) => entry.severity === 'error').length)
const warnings = computed(() => props.diagnostics.filter((entry) => entry.severity === 'warning').length)
const open = defineModel<boolean>('open', { default: false })
// New errors open the bar once; the user's own choice stands after that.
watch(errors, (count, before) => {
  if (count > (before ?? 0)) open.value = true
})

const rank = (entry: StudioDiagnostic) => (entry.severity === 'error' ? 0 : entry.severity === 'warning' ? 1 : 2)
const ordered = computed(() => [...props.diagnostics].sort((left, right) => rank(left) - rank(right)))
const pager = usePagedList(ordered)
const jumpable = (entry: StudioDiagnostic) => Boolean(entry.node || entry.edge || entry.line)
const where = (entry: StudioDiagnostic) => entry.line ? `${entry.file ? `${entry.file}, ` : ''}line ${entry.line}` : entry.node ?? (entry.edge ? 'wire' : '')
const SOURCES = { text: 'Text', check: 'Check', node: 'Node' } as const
</script>

<template>
  <section id="studio-problems" class="surface overflow-hidden" aria-label="Problems">
    <div class="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs">
      <Button variant="ghost" size="sm" class="h-7 px-2 text-xs" :aria-expanded="open" @click="open = !open">
        <ChevronUp v-if="!open" class="size-3.5" />
        <ChevronDown v-else class="size-3.5" />
        Problems
      </Button>
      <Badge v-if="errors" state variant="destructive" size="sm">{{ formatCount(errors) }} {{ errors === 1 ? 'error' : 'errors' }}</Badge>
      <Badge v-if="warnings" state variant="warn" size="sm">{{ formatCount(warnings) }} {{ warnings === 1 ? 'warning' : 'warnings' }}</Badge>
      <span v-if="!diagnostics.length && !validating && !validateError" class="inline-flex items-center gap-1.5 text-muted-foreground" data-no-problems><CircleCheck v-if="checked" class="size-3.5 text-status-ok" aria-hidden="true" />{{ checked ? 'Node check passed' : 'Not checked' }}</span>
      <!-- One state at a time: what the node does now, else what it found. -->
      <span class="flex items-center gap-1.5 text-muted-foreground" :class="diagnostics.length ? 'ml-auto' : ''">
        <template v-if="validating"><Spinner class="size-3" /> Checking on the node</template>
        <span v-else-if="validateError" class="text-status-warn">Node check failed: {{ validateError }}</span>
        <template v-else-if="checked && diagnostics.length">Checked on the node</template>
      </span>
    </div>
    <div v-if="open" class="border-t border-border-subtle">
      <p v-if="!diagnostics.length" class="px-3 py-2 text-xs text-muted-foreground">{{ checked ? 'No problems found' : 'No problems so far' }}</p>
      <ul v-else class="divide-y divide-border-subtle">
        <li v-for="entry in pager.shown.value" :key="entry.key">
          <component
            :is="jumpable(entry) ? 'button' : 'div'"
            :type="jumpable(entry) ? 'button' : undefined"
            class="flex w-full items-start gap-2 px-3 py-1.5 text-left text-xs"
            :class="jumpable(entry) ? 'hover:bg-muted/50' : ''"
            @click="jumpable(entry) && emit('jump', entry)"
          >
            <Badge state :variant="entry.severity === 'error' ? 'destructive' : entry.severity === 'warning' ? 'warn' : 'outline'" size="sm" class="shrink-0">
              {{ entry.severity === 'error' ? 'Error' : entry.severity === 'warning' ? 'Warning' : 'Note' }}
            </Badge>
            <span class="min-w-0 flex-1 text-foreground">{{ entry.message }}</span>
            <span v-if="where(entry)" class="shrink-0 font-mono text-xs text-muted-foreground">{{ where(entry) }}</span>
            <span class="shrink-0 text-xs text-muted-foreground">{{ SOURCES[entry.source] }}</span>
          </component>
        </li>
      </ul>
      <ListPager v-if="pager.paged.value" v-model:page="pager.page.value" v-model:page-size="pager.pageSize.value" :total="pager.total.value" class="border-t border-border-subtle" />
    </div>
  </section>
</template>
