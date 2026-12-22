<script setup lang="ts">
// What approving an applet version changes, in the sections of the workflow review: the warnings of
// the node's diff first, then each section with its added, removed and unchanged lines.
import Notice from '@/components/ui/Notice.vue'
import type { ChangeSection } from '@/lib/applets/changes'
import type { ReviewWarning } from '@/lib/applets/review'

defineProps<{ sections: ChangeSection[]; warnings?: ReviewWarning[]; note?: string }>()
</script>

<template>
  <div class="space-y-3">
    <Notice v-for="warning in warnings ?? []" :key="warning.kind" :tone="warning.kind === 'shared_domains' ? 'error' : 'warning'" :title="warning.title">{{ warning.text }}</Notice>
    <dl class="divide-y divide-border-subtle border-y border-border" data-version-changes>
      <div v-for="section in sections" :key="section.title" class="grid gap-2 py-2.5 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <dt class="text-xs font-medium text-foreground">{{ section.title }}</dt>
        <dd class="space-y-1">
          <p v-for="(line, index) in section.lines" :key="index" class="flex gap-2 text-xs" :class="line.sign === '-' ? 'text-muted-foreground' : 'text-foreground'">
            <span class="w-3 shrink-0 font-semibold" :class="line.sign === '+' ? 'text-emerald-600 dark:text-emerald-400' : line.sign === '-' ? 'text-destructive' : ''" :aria-label="line.sign === '+' ? 'Added' : line.sign === '-' ? 'Removed' : undefined">{{ line.sign }}</span>
            <span class="min-w-0 break-words">{{ line.text }}</span>
          </p>
        </dd>
      </div>
    </dl>
    <p v-if="note" class="text-xs text-muted-foreground">{{ note }}</p>
  </div>
</template>
