<script setup lang="ts">
// One run of an install with its outcome and log lines; a run that needs attention can be resolved
// here as done or not done, once.
import { computed, ref, watch } from 'vue'
import { FileInput, FileOutput, ScrollText } from '@lucide/vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DetailList from '@/components/ui/DetailList.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { pluginClient, useLoaded, usePersonName } from './usePlugins'
import { sessionEpoch } from '@/composables/aruna/state'
import { readRun, resolveRun, type RunView } from '@/lib/api/plugins'
import { refusalText, runState, triggerWord, uncertain } from '@/lib/plugins/words'
import { toneVariant } from '@/lib/stateBadge'
import { formatDateTime, truncateMiddle } from '@/lib/utils'

const props = defineProps<{ open: boolean; installId: string; runId: string }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'done', tone: 'success' | 'warning' | 'error', text: string): void }>()
const personName = usePersonName()

const loaded = useLoaded(() => (props.open && props.runId ? [props.installId, props.runId] as const : null), ([install, run], client) => readRun(install, run, client))
const run = computed<RunView | null>(() => loaded.value.value)
const busy = ref<boolean | null>(null)
const unconfirmed = ref(false)
const problem = ref('')
watch(() => props.open, () => {
  unconfirmed.value = false
  problem.value = ''
})

const facts = computed(() => {
  const found = run.value
  if (!found) return []
  const rows = [
    { key: 'id', label: 'Run ID', value: truncateMiddle(found.id, 8, 6), mono: true },
    { label: 'Started', value: formatDateTime(found.created_ms) },
    { label: 'Finished', value: found.finished_ms ? formatDateTime(found.finished_ms) : 'Not yet' },
    { label: 'Attempts', value: String(found.attempts) },
    { label: 'Install revision', value: String(found.revision) },
    { label: 'Started by', value: found.trigger === 'manual' ? personName(found.started_by) : triggerWord(found.event?.kind ?? found.trigger) },
  ]
  if (found.event) rows.push({ key: 'resource', label: 'Resource', value: truncateMiddle(found.event.resource, 8, 6), mono: true }, { label: 'Changed by', value: personName(found.event.actor) })
  return rows
})
const log = computed(() => (run.value?.log ?? []).map((line) => `${formatDateTime(line.at_ms)}  ${line.level.toUpperCase()}  ${line.message}`).join('\n'))

async function resolve(done: boolean) {
  if (busy.value !== null) return
  busy.value = done
  const epoch = sessionEpoch.value
  try {
    await resolveRun(props.installId, props.runId, done, await pluginClient())
    if (epoch !== sessionEpoch.value) return
    emit('done', 'success', done ? 'Resolved the run as done. It is marked completed.' : 'Resolved the run as not done. It is marked failed.')
    emit('update:open', false)
  } catch (cause) {
    if (epoch !== sessionEpoch.value) return
    if (uncertain(cause)) unconfirmed.value = true
    else problem.value = refusalText(cause)
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <DetailDialog :open="open" fit content-class="max-w-3xl" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <h2 class="text-base font-semibold text-foreground">Run {{ truncateMiddle(runId, 6, 4) }}</h2>
      <p class="mt-0.5 text-xs text-muted-foreground">{{ run ? triggerWord(run.event?.kind ?? run.trigger) : 'Reading the run' }}</p>
    </template>
    <SectionSkeleton v-if="loaded.state.value === 'loading'" :lines="4" :header="false" />
    <ErrorPanel v-else-if="loaded.state.value === 'error'" :message="`${loaded.error.value} The node that runs this plugin keeps its runs.`" @retry="loaded.reload" />
    <div v-else-if="run" class="space-y-4 text-sm">
      <div><Badge :variant="toneVariant(runState(run.state).tone)" size="sm">{{ runState(run.state).label }}</Badge></div>
      <DetailList :items="facts" class="lg:grid-cols-3">
        <template #id><span :title="run.id">{{ truncateMiddle(run.id, 8, 6) }}</span><CopyButton :value="run.id" label="Copy the run ID" class="ml-1" /></template>
      </DetailList>
      <Notice v-if="run.message" :tone="run.state === 'succeeded' ? 'info' : 'warning'">{{ run.message }}</Notice>
      <section v-if="run.input" class="space-y-1.5" aria-label="Input">
        <h3 class="flex items-center gap-1.5 text-sm font-semibold"><FileInput class="size-4 text-muted-foreground" aria-hidden="true" />Input</h3>
        <pre class="whitespace-pre-wrap break-all rounded-md border border-border bg-muted/40 p-3 font-mono text-xs">{{ run.input }}</pre>
      </section>
      <section v-if="run.output" class="space-y-1.5" aria-label="Output">
        <h3 class="flex items-center gap-1.5 text-sm font-semibold"><FileOutput class="size-4 text-muted-foreground" aria-hidden="true" />Output</h3>
        <pre class="whitespace-pre-wrap break-all rounded-md border border-border bg-muted/40 p-3 font-mono text-xs">{{ run.output }}</pre>
      </section>
      <section class="space-y-1.5" aria-label="Log">
        <h3 class="flex items-center gap-1.5 text-sm font-semibold"><ScrollText class="size-4 text-muted-foreground" aria-hidden="true" />Log</h3>
        <pre v-if="log" class="whitespace-pre-wrap break-all rounded-md border border-border bg-muted/40 p-3 font-mono text-xs">{{ log }}</pre>
        <p v-else class="text-xs text-muted-foreground">No log lines.</p>
      </section>
      <Notice v-if="problem" tone="error">{{ problem }}</Notice>
      <Notice v-if="unconfirmed" tone="warning" title="Not confirmed">The node did not confirm the decision. Nothing is sent again by itself; read the runs to see where it stands.</Notice>
    </div>
    <template #footer>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <span v-if="run?.state === 'needs-attention' && !unconfirmed" class="mr-auto text-xs text-muted-foreground">The plugin cannot tell whether its effects happened. Check, then say what you found.</span>
        <Button variant="outline" size="sm" @click="emit('update:open', false)">Close</Button>
        <template v-if="run?.state === 'needs-attention' && !unconfirmed">
          <Button variant="outline" size="sm" :disabled="busy !== null" @click="resolve(false)"><Spinner v-if="busy === false" class="size-3.5" /> It did not happen</Button>
          <Button size="sm" :disabled="busy !== null" @click="resolve(true)"><Spinner v-if="busy === true" class="size-3.5" /> It happened</Button>
        </template>
      </div>
    </template>
  </DetailDialog>
</template>
