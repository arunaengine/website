<script setup lang="ts">
// What happens when an S3 bucket is full, as a picture: one box for each S3 bucket in the order they
// take new files, how full it is and what comes next.
import Badge from '@/components/ui/Badge.vue'
import Progress from '@/components/ui/Progress.vue'
import type { FlowStep } from '@/lib/bucketLimits'
import { ArrowRight } from '@lucide/vue'

defineProps<{ steps: FlowStep[]; note: string }>()
</script>

<template>
  <div data-testid="bucket-flow">
    <ol class="flex flex-col gap-1.5 sm:flex-row sm:items-stretch">
      <template v-for="(step, index) in steps" :key="step.name">
        <li v-if="index" class="flex shrink-0 items-center justify-center text-muted-foreground" aria-hidden="true"><ArrowRight class="size-4 max-sm:rotate-90" /></li>
        <li class="flex min-w-0 flex-1 flex-col gap-2 rounded-lg border bg-card p-3" :class="step.later ? 'border-dashed border-border' : 'border-border-subtle'">
          <p class="break-all font-mono text-xs leading-[18px]" :class="step.later ? 'text-muted-foreground' : 'text-foreground'">{{ step.name }}</p>
          <Progress v-if="step.share !== null" :value="step.share * 100" :label="`${step.name} filled`" />
          <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-[18px] text-muted-foreground">
            <Badge v-if="step.open" size="sm">New files</Badge>
            <span>{{ step.text }}</span>
          </p>
        </li>
      </template>
    </ol>
    <p class="mt-2 text-xs leading-[18px] text-muted-foreground">{{ note }}</p>
  </div>
</template>
