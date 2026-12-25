<script setup lang="ts">
// A List on the Desk: whole rows of its source with their actions. The window shows as many rows as fit
// and says how many beside its title; its full screen shows all of them, with the pager past ten.
// A List of runs can show the counts of their states as chips that filter it, and the steps of a run.
import { computed, nextTick, provide, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useMediaQuery } from '@vueuse/core'
import FilterChips from '@/components/ui/FilterChips.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import TaskDetailPanel from '@/components/compute/TaskDetailPanel.vue'
import PreviewPane from '@/components/preview/PreviewPane.vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { S3_SOURCE, useS3 } from '@/composables/useS3'
import { referenceForContext, referenceForNode, sessionForReference } from '@/composables/s3/session'
import { getWorkflowRunSnapshot } from '@/lib/api/workflows'
import { progressText } from '@/lib/automations/listing'
import { formatCount } from '@/lib/formatCount'
import { formatNumber } from '@/lib/utils'
import { replacing, useElementWindow } from '../element'
import { evaluate, printExpression, type Row } from '../expression'
import { CHIPS, RUN_SOURCES, chipCounts, chipOf, pickedChip, withChip, withoutState, type ChipKey } from '../elements/list'
import { rowsThatFit, rowsWithFoot } from '../elements/fit'
import { naturalHeight, useBoxSize } from '../measure'
import { thingOf, useSourceRows, type RowThing } from '../sources'
import ElementTools from '../elements/ElementTools.vue'
import StageNote from '../elements/StageNote.vue'
import ListItem from '../ListItem.vue'

const element = useElementWindow('list')
const { win, view, settings } = element
const router = useRouter()
watch(() => view.naming.value.label, (label) => (win.fallback.value = label), { immediate: true })

const result = computed(() => (view.stage.value.stage === 'shown' ? view.stage.value.result : null))
const partial = computed(() => view.stage.value.stage === 'shown' && view.stage.value.partial)
const rows = computed<Row[]>(() => result.value?.sources ?? [])
const unit = computed(() => view.naming.value.unit)
const many = (n: number) => `${formatCount(n)} ${n === 1 ? unit.value[0] : unit.value[1]}`
const runs = computed(() => RUN_SOURCES.includes(view.checked.value?.from ?? ''))

// ---- The chips: the source's rows by state, under every other condition ----
const from = computed(() => view.checked.value?.from ?? null)
const source = useSourceRows(from, win.groupId, computed(() => (typeof settings.value.node === 'string' ? settings.value.node : null)))
const chipsShown = computed(() => runs.value && settings.value.counts === true && Boolean(result.value))
const picked = computed(() => (view.checked.value ? pickedChip(view.checked.value) : null))
const counts = computed(() => {
  const model = view.checked.value
  const fields = view.fields.value
  if (!chipsShown.value || !model || !fields) return null
  return chipCounts(evaluate(withoutState(model), source.rows.value, fields).sources ?? [])
})
// While a node does not answer, a count would be too low, so the chips show none, as the Workflows list does.
const chipOptions = computed(() => {
  const found = counts.value
  const known = !partial.value && found !== null
  // Only sessions end as Stopped; without one the chip says what the Monitor says.
  const stopped = source.rows.value.some((row) => row.state === 'Stopped')
  const total = found ? Object.values(found).reduce((sum, count) => sum + count, 0) : 0
  return [
    { value: '', label: 'All', count: known ? total : undefined },
    ...CHIPS.filter((chip) => !['ended', 'other'].includes(chip.key) || (found?.[chip.key] ?? 0) > 0 || picked.value === chip.key)
      .map((chip) => ({ value: chip.key, label: chip.key === 'ended' && !stopped ? 'Canceled' : chip.label, count: known ? found![chip.key] : undefined })),
  ]
})
// A condition on the state that no chip stands for leaves every chip off.
const chipValue = computed(() => picked.value ?? (view.checked.value?.where.some((condition) => condition.field === 'state') ? 'written' : ''))
// A chip sets the condition on the state; All takes it away. With the panel open it is one more change there.
function pick(key: string) {
  const model = view.checked.value
  if (!model) return
  const next = { ...settings.value, expr: printExpression(withChip(model, (key || null) as ChipKey | null)) }
  if (element.panel.value) element.change(next)
  else win.setSettings(replacing(win.spec.value.settings, next))
}

// ---- As many rows as fit ----
const preview = computed(() => win.spec.value.id === 'preview')
const bounded = computed(() => !preview.value && !win.focused.value)
const root = ref<HTMLElement | null>(null)
const area = ref<HTMLElement | null>(null)
/** The rows a window shows that nobody sized. */
const OWN_ROWS = 10
const box = useBoxSize(area)
/** Rows drawn at most while the window measures them; a window never holds more. */
const MEASURED = 60
/** The height of the foot line, in px. */
const FOOT = 32
const fitted = ref(MEASURED)
const measuring = ref(false)
// A window too low for one row under the chips leaves the chips out first.
const chipsLeft = ref(false)
let measure = 0
watch([() => rows.value.length, box.width, box.height, bounded, () => settings.value.steps, chipsShown, result], async () => {
  if (!bounded.value) return
  const run = ++measure
  measuring.value = true
  fitted.value = MEASURED
  chipsLeft.value = false
  const heights = async () => {
    await nextTick()
    if (run !== measure || !area.value) return null
    // The lower edge of each row, from the top of the first.
    const items = [...area.value.querySelectorAll<HTMLElement>('[data-list-row]')]
    const top = items[0]?.offsetTop ?? 0
    return items.map((item) => item.offsetTop - top + item.offsetHeight)
  }
  let found = await heights()
  if (found?.length) {
    const rest = found.length > OWN_ROWS ? FOOT : 0
    const own = root.value!.clientHeight - area.value!.clientHeight + found[Math.min(found.length, OWN_ROWS) - 1]! + rest
    win.natural.value = Number.isFinite(own) ? own : null
  } else if (run === measure && result.value) win.natural.value = naturalHeight(root.value)
  if (found && chipsShown.value && found.length && rowsThatFit(area.value!.clientHeight, found).scroll) {
    chipsLeft.value = true
    found = await heights()
  }
  if (!found) return
  // The foot of a cut list is not there yet: the way to all runs, or on a narrow window how many show.
  fitted.value = rowsWithFoot(area.value!.clientHeight, found, !foot.value && !recordError.value && (runs.value || !beside.value) ? FOOT : 0).rows
  measuring.value = false
}, { flush: 'post' })
const page = ref(1)
const pageSize = ref(10)
watch(() => settings.value.expr, () => (page.value = 1))
const shown = computed(() => {
  if (preview.value) return rows.value.slice(0, 5)
  if (!bounded.value) return rows.value.length > 10 ? rows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value) : rows.value
  return rows.value.slice(0, Math.min(fitted.value, MEASURED))
})
const cut = computed(() => (bounded.value || preview.value) && !measuring.value && shown.value.length < rows.value.length)
// "3 of 6 runs" beside the title; where the title row has no room for it, the foot says it.
const wide = useMediaQuery('(min-width: 640px)')
/** The least width of a window, in px, whose title row has room for the count beside the title. */
const ROOMY = 420
const beside = computed(() => wide.value && box.width.value >= ROOMY)
const count = computed(() => (cut.value ? `${formatNumber(shown.value.length)} of ${many(rows.value.length)}` : ''))
watch([count, beside], () => (win.subtitle.value = count.value && beside.value ? count.value : null), { immediate: true })
const foot = computed(() => {
  const found = result.value
  if (!found || !found.rows.length) return ''
  const limited = found.count > found.rows.length ? `The first ${formatCount(found.rows.length)} of ${many(found.count)}.` : ''
  return [count.value && !beside.value ? `${count.value}` : '', limited].filter(Boolean).join(' ')
})
const partialLine = computed(() => (view.missing.value.length ? `${view.missing.value.join(', ')} did not answer. These are the rows of the nodes that answered.` : (view.note.value ?? 'Not every row could be read.')))

// ---- Steps of runs in progress ----
const snapshots = shallowRef(new Map<string, string>())
let stepsRead = 0
let lastResult: typeof result.value = null
let lastEpoch = sessionEpoch.value
const stepRuns = computed(() => (settings.value.steps === true && runs.value ? shown.value.map(thingOf).filter((thing): thing is Extract<RowThing, { kind: 'run' }> => thing?.kind === 'run' && ['queued', 'planning', 'running'].includes(thing.run.state)) : []))
watch([result, () => stepRuns.value.map((thing) => `${thing.run.run_id}:${thing.run.state}`).join(), sessionEpoch], async () => {
  const epoch = sessionEpoch.value
  const refreshed = result.value !== lastResult || epoch !== lastEpoch
  // Other rows in view, as while the window is measured, leave a refresh that runs alone.
  const run = refreshed ? ++stepsRead : stepsRead
  if (epoch !== lastEpoch) snapshots.value = new Map()
  lastResult = result.value
  lastEpoch = epoch
  const wanted = refreshed ? stepRuns.value : stepRuns.value.filter((thing) => !snapshots.value.has(`${thing.run.run_id}:${thing.run.state}`))
  for (const thing of wanted) {
    try {
      const snapshot = await getWorkflowRunSnapshot(thing.run.run_id, await nodeClientReady(thing.nodeId, epoch))
      if (run !== stepsRead || epoch !== sessionEpoch.value) return
      const steps = snapshot.steps ?? []
      if (!steps.length) continue
      // The node lists only the steps that have started, so their number is no total.
      const done = steps.filter((step) => step.state === 'succeeded').length
      snapshots.value = new Map(snapshots.value).set(`${thing.run.run_id}:${thing.run.state}`, `${formatNumber(done)} ${done === 1 ? 'step' : 'steps'} completed`)
    } catch {
      // The steps stay unsaid; the run's own page shows them.
    }
  }
}, { immediate: true })
function stepsOf(row: Row): string | null {
  if (settings.value.steps !== true || !runs.value || chipOf(row.state) !== 'progress') return null
  const thing = thingOf(row)
  if (thing?.kind === 'start') return progressText(thing.start)
  if (thing?.kind === 'run') return snapshots.value.get(`${thing.run.run_id}:${thing.run.state}`) ?? null
  return null
}

// ---- What a row opens in place ----
const { targets } = useRealmNodes()
const { metadataAtPath, getRun } = useAruna()
const task = ref<{ id: string; apiBase: string | undefined } | null>(null)
function details(id: string, nodeId: string | null) {
  task.value = { id, apiBase: nodeId ? (targets.value.find((target) => target.nodeId === nodeId)?.apiBase ?? undefined) : undefined }
}
const file = ref<Extract<RowThing, { kind: 'file' }> | null>(null)
// The preview of a file reads through a session of the file's node and the Desk's group.
const storage = useS3()
const previewReference = (nodeId?: string | null) => referenceForNode(nodeId ?? null, win.groupId.value ?? '')
provide(S3_SOURCE, {
  ...storage,
  activeSession: computed(() => {
    if (!file.value) return storage.activeSession.value
    const known = referenceForContext(file.value.nodeId, win.groupId.value ?? '')
    return known ? sessionForReference(known) : null
  }),
  headObject: async (bucket, key, nodeId, versionId) => storage.headObject(bucket, key, nodeId, versionId, await previewReference(nodeId)),
  getObjectText: async (bucket, key, nodeId, versionId) => storage.getObjectText(bucket, key, nodeId, versionId, await previewReference(nodeId)),
  getObjectBlob: async (bucket, key, nodeId, versionId) => storage.getObjectBlob(bucket, key, nodeId, versionId, await previewReference(nodeId)),
  downloadUrl: async (bucket, key, nodeId, versionId, filename) => storage.downloadUrl(bucket, key, nodeId, versionId, filename, await previewReference(nodeId)),
})
const recordError = ref<string | null>(null)
// The record is looked up only when asked for, as the runs list finds it.
async function openRecord(id: string) {
  recordError.value = null
  try {
    const record = (await metadataAtPath(`runs/${id}`))?.document_id ?? (await getRun(id)).run_crate
    if (record) void router.push({ name: 'dataset', params: { id: record } })
    else recordError.value = 'This run has no run record yet.'
  } catch {
    recordError.value = 'The run record could not be found.'
  }
}
</script>

<template>
  <div ref="root" class="flex h-full min-h-0 min-w-0 flex-col" data-list>
    <template v-if="result">
      <Notice v-if="partial" tone="warning" class="m-3 mb-0 shrink-0" data-partial>{{ partialLine }}</Notice>
      <div v-if="chipsShown && counts && !chipsLeft" class="shrink-0 border-b border-border-subtle px-3 py-2.5" data-chips>
        <FilterChips :model-value="chipValue" :options="chipOptions" :aria-label="`Filter ${unit[1]} by state`" @update:model-value="pick" />
      </div>
      <p v-if="!rows.length" class="px-4 py-3 text-sm" data-empty>
        <span class="font-medium">{{ partial ? `The nodes that answered have no ${unit[1]} that match.` : `No ${unit[1]} match.` }}</span>
        <span class="block text-xs text-muted-foreground">{{ chipsShown ? 'Choose another state above, or change the conditions in the settings.' : 'Change the conditions in the settings.' }}</span>
      </p>
      <div v-else ref="area" class="min-h-0 min-w-0" :class="bounded ? (measuring ? 'flex-1 overflow-hidden' : 'flex-1 overflow-y-auto') : ''">
        <ul class="min-w-0" data-rows>
          <ListItem
            v-for="(row, index) in shown"
            :key="index"
            :row="row"
            :thing="thingOf(row)"
            :fields="view.fields.value ?? {}"
            :naming="view.naming.value"
            :steps="stepsOf(row)"
            @details="details"
            @preview="(thing) => (file = thing)"
            @record="openRecord"
          />
        </ul>
      </div>
      <ListPager v-if="!bounded && !preview && rows.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="rows.length" class="shrink-0" />
      <div v-if="foot || recordError || (runs && cut)" class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs">
        <p v-if="foot || recordError" :class="recordError ? 'text-destructive' : 'text-muted-foreground'" data-foot>{{ recordError ?? foot }}</p>
        <RouterLink v-if="runs && cut" :to="{ name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-runs' }" class="ml-auto text-primary hover:underline" data-all-runs>Open Monitor</RouterLink>
      </div>
    </template>
    <StageNote v-else-if="view.stage.value.stage !== 'shown'" :stage="view.stage.value" />
  </div>
  <ElementTools :element="element" />
  <TaskDetailPanel v-if="task" :task-id="task.id" :api-base="task.apiBase" :open="Boolean(task)" @update:open="(open: boolean) => !open && (task = null)" @resolved="(id: string) => task && (task = { ...task, id })" />
  <PreviewPane v-if="file" :open="Boolean(file)" :bucket="file.bucket" :object-key="file.key" :name="file.key.split('/').pop() ?? file.key" :node-id="file.nodeId" @update:open="(open: boolean) => !open && (file = null)" />
</template>
