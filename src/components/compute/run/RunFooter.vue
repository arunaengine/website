<script setup lang="ts">
// The summary beside the form: what the run still needs or where its results go, the request
// behind it, and Run; on narrow screens Run sits in a bar at the bottom. Run is always
// enabled; with problems it jumps to the first one instead of starting anything.
import IconTile from '@/components/ui/IconTile.vue'
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import { injectCustomRun, outputFolder } from '@/composables/useCustomRun'
import { ArrowRight, Braces, CircleDashed, FileOutput, ListChecks, Play, Star, TriangleAlert } from '@lucide/vue'

/** `error` is why the last Run did not start, shown next to Run. */
const props = defineProps<{ running?: boolean; saved?: boolean; error?: string | null }>()
const emit = defineEmits<{
  (e: 'run'): void
  (e: 'save'): void
  (e: 'show-request'): void
  (e: 'jump', section: string, field: string): void
}>()

const {
  problems,
  inputs,
  outputRows,
  unassignedPaths,
  rememberInputs,
} = injectCustomRun()

const resultFolders = computed(() => [...new Set(outputRows.value.filter((row) => row.bucket.trim()).map(outputFolder))])
// A missing input is a problem above; only paths nothing captures stay a warning.
const unassigned = computed(() => unassignedPaths.value.filter((check) => check.kind !== 'missing-input').length)
// A warning, not a problem: the run may start and simply store nothing.
const noOutputs = computed(() => outputRows.value.length === 0)
// A Run pressed while something is missing starts nothing; the footer says so until it is fixed.
const refused = ref(false)
watch(() => problems.value.length, (count) => { if (!count) refused.value = false })
function press() {
  refused.value = problems.value.length > 0
  emit('run')
}
const refusal = computed(() => `Not started: ${problems.value.length} still needed.`)
</script>

<template>
  <aside class="surface p-5 lg:sticky lg:top-20" aria-labelledby="run-summary-heading">
    <h2 id="run-summary-heading" class="flex items-center gap-2.5 type-card-title">
      <IconTile :icon="problems.length ? ListChecks : Play" :tone="problems.length ? (refused ? 'warn' : 'navy') : 'ok'" size="xs" />{{ problems.length ? `${problems.length} ${problems.length === 1 ? 'field' : 'fields'} missing` : 'Ready to run' }}
    </h2>
    <ul class="mt-3 space-y-2" aria-live="polite">
      <li v-for="problem in problems" :key="problem.text">
        <button type="button" class="group/open flex w-full items-start gap-2 text-left text-sm text-foreground" @click="emit('jump', problem.section, problem.field)">
          <CircleDashed class="mt-0.5 h-4 w-4 shrink-0" :class="refused ? 'text-status-warn' : 'text-muted-foreground'" aria-hidden="true" /><span class="flex-1 group-hover/open:underline">{{ problem.text }}</span><ArrowRight class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        </button>
      </li>
      <li v-if="!problems.length && unassigned" class="flex items-start gap-2 text-sm text-foreground">
        <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0 text-status-warn" aria-hidden="true" />{{ unassigned }} path{{ unassigned === 1 ? '' : 's' }} not captured
      </li>
      <li v-if="noOutputs" class="flex items-start gap-2 text-sm text-foreground">
        <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0 text-status-warn" aria-hidden="true" /><span class="flex-1">Only logs will be saved</span>
        <button type="button" class="shrink-0 text-primary hover:underline" @click="emit('jump', 'section-data', 'run-add-output')">Add output</button>
      </li>
    </ul>
    <p v-if="resultFolders.length" class="mt-2 flex items-start gap-2 text-sm text-foreground">
      <FileOutput class="mt-0.5 h-4 w-4 shrink-0 text-tone-royal" aria-hidden="true" /><span class="min-w-0">Results go to <span class="break-all font-mono text-[13px]">{{ resultFolders.join(', ') }}</span></span>
    </p>
    <div class="mt-4 flex flex-col gap-2 border-t border-border-subtle pt-4">
      <p v-if="props.error" role="alert" class="break-words text-xs text-destructive">{{ props.error }}</p>
      <p v-else-if="refused && problems.length" role="alert" class="text-xs text-destructive">
        {{ refusal }}
        <button type="button" class="underline" @click="emit('jump', problems[0]!.section, problems[0]!.field)">{{ problems[0]!.text }}</button>
      </p>
      <label v-if="inputs.length" class="flex items-center gap-2 text-xs text-foreground">
        <input v-model="rememberInputs" type="checkbox" />Save input defaults
      </label>
      <!-- Pressed too early it names what is missing, so it stays clickable but looks as if it waits. -->
      <Button data-tutorial="run-submit" class="max-lg:hidden" :aria-disabled="problems.length ? 'true' : undefined" :disabled="props.running" @click="press">
        <Play class="size-4" /> {{ props.running ? 'Starting…' : 'Run' }}
      </Button>
      <div class="grid grid-cols-2 gap-2">
        <Button data-tutorial="run-request" variant="ghost" size="sm" @click="emit('show-request')">
          <Braces class="size-3.5" /> Show request
        </Button>
        <Button variant="ghost" size="sm" @click="emit('save')"><Star class="size-3.5" /> Save as template</Button>
      </div>
      <p v-if="saved" role="status" class="text-center text-xs text-muted-foreground">Saved to run templates.</p>
    </div>
  </aside>

  <!-- Narrow screens: Run stays in reach above the mobile navigation, as in RunBar on the launch page. -->
  <div class="fixed inset-x-0 bottom-[calc(3.5625rem+max(env(safe-area-inset-bottom),0.5rem))] z-30 flex items-center gap-3 border-t border-border-subtle bg-background py-3 pl-4 pr-20 md:bottom-0 lg:hidden" data-run-bar>
    <span v-if="props.error" role="alert" class="line-clamp-2 flex-1 text-xs text-destructive" :title="props.error">{{ props.error }}</span>
    <button v-else-if="problems.length" type="button" class="flex min-w-0 flex-1 items-center gap-1.5 text-left text-sm font-medium" :class="refused ? 'text-status-failed' : 'text-primary'" @click="emit('jump', problems[0]!.section, problems[0]!.field)">
      <span class="truncate">Next: {{ problems[0]!.text }}</span><ArrowRight class="size-4 shrink-0" aria-hidden="true" />
    </button>
    <button v-else-if="noOutputs" type="button" class="flex flex-1 items-center gap-2 text-left text-[13px] leading-[18px] text-foreground" @click="emit('jump', 'section-data', 'run-add-output')">
      <TriangleAlert class="size-4 shrink-0 text-status-warn" aria-hidden="true" />Only logs will be saved
    </button>
    <span v-else class="flex-1 text-sm text-muted-foreground">Ready to run</span>
    <Button class="min-w-28" :aria-disabled="problems.length ? 'true' : undefined" :disabled="props.running" @click="press">
      <Play class="size-4" /> {{ props.running ? 'Starting…' : 'Run' }}
    </Button>
  </div>
  <div class="h-20 lg:hidden" aria-hidden="true" />
</template>
