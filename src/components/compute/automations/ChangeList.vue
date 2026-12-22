<script setup lang="ts">
// The changes an approval would grant, grouped, with the warnings to read first.
import { computed } from 'vue'
import Notice from '@/components/ui/Notice.vue'
import type { Automation, AutomationDiff } from '@/lib/api/automations'
import { changeSections } from '@/lib/automations/changes'
import type { Names } from '@/lib/automations/words'

const props = defineProps<{ diff: AutomationDiff; automation: Automation; names?: Names }>()
const changes = computed(() => changeSections(props.diff, props.automation, new Date(), props.names))
</script>

<template>
  <div class="space-y-3">
    <Notice v-if="changes.warnings.length" tone="warning" title="Look at this first." :lines="changes.warnings" />
    <p class="text-xs text-muted-foreground">{{ changes.intro }}</p>
    <dl v-if="changes.sections.length" class="divide-y divide-border-subtle border-y border-border">
      <div v-for="section in changes.sections" :key="section.title" class="grid gap-2 py-2.5 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <dt class="text-xs font-medium text-foreground">{{ section.title }}</dt>
        <dd class="space-y-1">
          <p v-for="(line, index) in section.lines" :key="index" class="flex gap-2 text-xs" :class="line.sign === '-' ? 'text-muted-foreground' : 'text-foreground'">
            <span class="w-3 shrink-0 font-semibold" :class="line.sign === '+' ? 'text-emerald-600 dark:text-emerald-400' : line.sign === '-' ? 'text-destructive' : ''" :aria-label="line.sign === '+' ? 'Added' : line.sign === '-' ? 'Removed' : undefined">{{ line.sign }}</span>
            <span class="min-w-0" :title="line.full">{{ line.text }}</span>
          </p>
          <p v-if="section.note" class="text-xs text-muted-foreground">{{ section.note }}</p>
        </dd>
      </div>
    </dl>
    <p v-else class="text-xs text-muted-foreground">Nothing that needs approval changes.</p>
  </div>
</template>
