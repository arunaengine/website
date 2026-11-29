<script setup lang="ts">
// The settings of a Number, Table, Chart or List: the source first, its conditions, the kind's own part,
// the sentence "It shows" and the title, with the expression under "More settings". The form and the
// expression are two views of one model; a change in either prints or reads the other.
import { computed, ref, shallowRef, watch } from 'vue'
import { Database, Type } from '@lucide/vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import Textarea from '@/components/ui/Textarea.vue'
import { useAllBuckets } from '@/composables/useAllBuckets'
import { listBucketObjects } from '@/composables/aruna/storage'
import { formatBytes } from '@/lib/utils'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { ELEMENTS, fitModel, readText, useElementView, type ElementSettings } from './element'
import { columnText, conditionText, conditionWords, printExpression, type Fields, type Model } from './expression'
import { withSource } from './edits'
import { SOURCES, TABLE_LIMIT, findBucket, knownFields, knownValues, namingOf, placeOf } from './sources'
import ConditionRows from './elements/ConditionRows.vue'
import { KINDS } from './kinds'
import type { WindowKind } from './types'

// `compact` is the panel at the window: the source, its conditions and the kind's fields, without title and expression.
const props = defineProps<{ kind: WindowKind; settings: ElementSettings; title: string | null; groupId: string | null; compact?: boolean }>()
const emit = defineEmits<{ 'update:settings': [settings: ElementSettings]; 'update:title': [title: string | null] }>()

const element = computed(() => ELEMENTS[props.kind]!)
const view = useElementView(props.kind, computed(() => props.settings), computed(() => props.groupId))
const { shown } = usePortalFeatures()

// The text as typed; the settings keep the last text that reads and fits.
const text = ref(String(props.settings.expr ?? ''))
const problem = ref<string | null>(null)
// "More settings" opens by itself when something there needs a look.
const more = ref(false)
watch(problem, (found) => {
  if (found) more.value = true
})
watch(() => props.settings.expr, (expr) => {
  if (expr === text.value) return
  text.value = String(expr ?? '')
  problem.value = null
})

const model = computed(() => view.checked.value ?? view.model.value)
const fields = computed(() => view.fields.value)
const place = computed(() => (model.value ? placeOf(model.value.from) : null))
const bucket = computed(() => (place.value?.type === 'folder' || place.value?.type === 'file' ? place.value.bucket : null))
const bucketOf = (from: string) => {
  const found = placeOf(from)
  return found.type === 'folder' || found.type === 'file' ? found.bucket : null
}

function store(expr: string, from: string, node: string | null | undefined) {
  problem.value = null
  const sameBucket = bucketOf(from) !== null && bucketOf(from) === bucket.value
  const next: ElementSettings = { ...props.settings, expr, node: node !== undefined ? node : sameBucket ? (props.settings.node ?? null) : null }
  if (!next.node) delete next.node
  emit('update:settings', next)
}

/** A change made in the form: checked where the columns are known, then printed as the expression. */
function apply(next: Model, node?: string | null) {
  const known = knownFields(next.from) ?? (next.from === model.value?.from ? fields.value : null)
  let fitted = next
  if (known) {
    const fit = fitModel(next, props.kind, known, namingOf(next.from, view.groupName.value).label, null)
    if (fit.error !== null) {
      problem.value = fit.error
      return
    }
    fitted = fit.model
  }
  const expr = printExpression(props.kind === 'number' ? { ...fitted, short: true } : fitted)
  text.value = expr
  store(expr, fitted.from, node)
}

/** The expression typed by hand: the form follows once it reads and fits; a mistake says where. */
function typed(value: string) {
  text.value = value
  const read = readText(value)
  if (read.error !== null) {
    problem.value = read.error
    return
  }
  const known = knownFields(read.model.from) ?? (read.model.from === model.value?.from ? fields.value : null)
  if (known) {
    const fit = fitModel(read.model, props.kind, known, namingOf(read.model.from, view.groupName.value).label, value)
    if (fit.error !== null) {
      problem.value = fit.error
      return
    }
  }
  store(value, read.model.from, undefined)
}

// ---- The source ----

const groupRef = computed(() => props.groupId ?? '')
const buckets = useAllBuckets(ref(''), groupRef, computed(() => Boolean(props.groupId)))
// Only the group's own buckets: a public bucket of another group is no source of this one.
const groupBuckets = computed(() => buckets.hits.value.filter((hit) => hit.group_id === props.groupId))
const sourceOptions = computed(() => {
  const named = SOURCES.filter((source) => source.feature === null || shown(source.feature)).map((source) => ({ value: source.name, label: source.label(view.groupName.value) }))
  const files = groupBuckets.value.map((hit) => ({ value: `${hit.bucket}/`, label: `Files in the bucket ${hit.bucket}` }))
  const all = [...named, ...files]
  const current = sourceValue.value
  if (current && !all.some((option) => option.value === current)) all.push({ value: current, label: current.endsWith('/') ? `Files in the bucket ${current.slice(0, -1)}` : namingOf(current, view.groupName.value).label })
  return all
})
const sourceValue = computed(() => (bucket.value ? `${bucket.value}/` : (model.value?.from ?? '')))

const reseated = (next: Model, known: Fields | null) => element.value.reseat?.(next, known, props.settings) ?? next

// The conditions the last change of source left out, said in one line until the source changes again.
const dropped = ref('')
function moved(value: string): Model {
  const before = model.value!
  const next = withSource(before, value, knownFields(value), knownValues(value))
  const gone = before.where.filter((condition) => !next.where.some((kept) => conditionText(kept) === conditionText(condition)))
  const said = gone.map((condition) => conditionWords(condition, view.naming.value)).join(', and ')
  dropped.value = !gone.length ? '' : gone.length === 1 ? `The condition ${said} is left out, as the new source cannot meet it.` : `The conditions ${said} are left out, as the new source cannot meet them.`
  return next
}

function pickSource(value: string) {
  if (!model.value) return
  const hit = groupBuckets.value.find((entry) => `${entry.bucket}/` === value)
  apply(reseated(moved(value), knownFields(value)), hit ? hit.node_id : null)
}

// The folders and table files at the current place of a bucket, to narrow the source to one of them.
const folder = computed(() => {
  if (place.value?.type === 'folder') return place.value.prefix
  if (place.value?.type === 'file') return place.value.key.slice(0, place.value.key.lastIndexOf('/') + 1)
  return null
})
const entries = shallowRef<{ folders: string[]; files: string[]; more: boolean } | null>(null)
const bucketNode = ref<string | null>(null)
let listing = 0
watch([bucket, folder, () => props.settings.node, () => props.groupId], async ([name, at, node, group]) => {
  const run = ++listing
  entries.value = null
  if (!name || at === null || !group) return
  try {
    const holder = typeof node === 'string' && node ? node : await findBucket(name, group)
    if (run !== listing) return
    bucketNode.value = holder
    if (!holder) return
    const page = await listBucketObjects(name, { prefix: at || undefined, delimiter: '/', limit: 200 }, holder)
    if (run !== listing) return
    entries.value = {
      folders: page.prefixes,
      files: page.objects.map((item) => item.key).filter((key) => /\.(tsv|tab|csv)$/i.test(key)),
      more: Boolean(page.next_cursor),
    }
  } catch {
    if (run === listing) entries.value = { folders: [], files: [], more: false }
  }
}, { immediate: true })

const tail = (path: string) => path.replace(/\/$/, '').split('/').pop() ?? path
const placeOptions = computed(() => {
  if (!bucket.value || folder.value === null) return []
  const at = folder.value
  const up = at.replace(/[^/]+\/$/, '')
  return [
    { value: `${bucket.value}/${at}`, label: at ? `All files in ${at}` : 'All files in the bucket' },
    ...(at ? [{ value: `${bucket.value}/${up}`, label: up ? `Up to ${up}` : 'Up to the whole bucket' }] : []),
    ...(entries.value?.folders ?? []).map((prefix) => ({ value: `${bucket.value}/${prefix}`, label: `${tail(prefix)}/` })),
    ...(entries.value?.files ?? []).map((key) => ({ value: `${bucket.value}/${key}`, label: `Rows of ${tail(key)}` })),
    ...(place.value?.type === 'file' && !(entries.value?.files ?? []).includes(place.value.key) ? [{ value: model.value!.from, label: `Rows of ${tail(place.value.key)}` }] : []),
  ]
})
function pickPlace(value: string) {
  if (model.value) apply(reseated(moved(value), knownFields(value)), bucketNode.value)
}

// What was read: rows of a file and its size limit, a node that did not answer, a read that stopped early.
const readLine = computed(() => {
  if (!model.value || problem.value) return ''
  if (view.state.value === 'loading') return 'Reading the source.'
  if (view.state.value === 'partial' && view.missing.value.length) return `${view.missing.value.join(', ')} did not answer, so some rows are missing.`
  const note = view.note.value ?? ''
  return place.value?.type === 'file' ? `${note} Files up to ${formatBytes(TABLE_LIMIT)} are read.`.trim() : note
})
const columnsHint = computed(() => (fields.value && model.value ? `Columns of ${namingOf(model.value.from, view.groupName.value).label.replace(/^./, (c) => c.toLowerCase())}: ${Object.keys(fields.value).map(columnText).join(', ')}` : ''))
</script>

<template>
  <div class="grid grid-cols-[minmax(0,1fr)]" :class="compact ? 'gap-3' : 'gap-5'" data-element-settings>
    <section class="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div v-if="!compact">
        <h3 class="flex items-center gap-2 text-sm font-semibold"><Database class="size-4 text-muted-foreground" aria-hidden="true" />Where the rows come from</h3>
        <p class="text-xs text-muted-foreground">The source, and which of its rows count.</p>
      </div>
      <p v-if="!model" class="text-sm text-muted-foreground">The form follows once the expression can be read.</p>
      <template v-else>
        <label class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium">
          Source
          <Select :model-value="sourceValue" :options="sourceOptions" aria-label="Source" data-field="source" @update:model-value="pickSource" />
        </label>
        <label v-if="placeOptions.length" class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium">
          Folder or file
          <Select :model-value="model.from" :options="placeOptions" aria-label="Folder or file" data-field="place" @update:model-value="pickPlace" />
          <span v-if="entries?.more" class="text-xs font-normal text-muted-foreground">The first 200 entries of this folder are offered. Type another path in the expression.</span>
        </label>
        <p v-if="dropped" class="text-xs text-muted-foreground" role="status" data-dropped>{{ dropped }}</p>
        <p v-if="readLine" class="text-xs text-muted-foreground" data-read-line>{{ readLine }}</p>
        <div v-if="fields" class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <span class="text-sm font-medium">Only where</span>
          <ConditionRows :model="model" :fields="fields" :naming="view.naming.value" @change="apply" />
        </div>
      </template>
    </section>

    <section v-if="model && fields" class="grid grid-cols-[minmax(0,1fr)] gap-3" :class="compact ? '' : 'border-t pt-4'">
      <div v-if="!compact">
        <h3 class="flex items-center gap-2 text-sm font-semibold"><component :is="KINDS[kind].icon" class="size-4 text-muted-foreground" aria-hidden="true" />{{ element.heading[0] }}</h3>
        <p class="text-xs text-muted-foreground">{{ element.heading[1] }}</p>
      </div>
      <component
        :is="element.fields"
        :model="model"
        :fields="fields"
        :naming="view.naming.value"
        :settings="settings"
        @change="apply"
        @options="(patch: Record<string, unknown>) => emit('update:settings', { ...settings, ...patch })"
      />
    </section>

    <p v-if="view.sentence.value" class="grid grid-cols-[minmax(0,1fr)] gap-0.5 border-t text-sm" :class="compact ? 'pt-3' : 'pt-4'">
      <span class="text-xs font-medium text-muted-foreground">It shows</span>
      <span data-say>{{ view.sentence.value }}</span>
    </p>
    <p v-if="compact && problem" class="text-xs text-destructive" data-expression-message>{{ problem }}</p>

    <section v-if="!compact" class="grid grid-cols-[minmax(0,1fr)] gap-1.5 border-t pt-4">
      <h3 class="flex items-center gap-2 text-sm font-semibold"><Type class="size-4 text-muted-foreground" aria-hidden="true" />Title</h3>
      <Input
        :model-value="title ?? ''"
        :placeholder="view.sentence.value || KINDS[kind].name"
        aria-label="Title"
        data-field="title"
        @update:model-value="(value: string | number) => emit('update:title', String(value).trim() ? String(value) : null)"
      />
      <span class="text-xs text-muted-foreground">Leave it empty to use the sentence under It shows.</span>
    </section>

    <details v-if="!compact" class="group border-t pt-4" :open="more" data-more @toggle="more = ($event.target as HTMLDetailsElement).open">
      <summary class="cursor-pointer text-sm font-semibold">More settings ({{ element.options ? 'options and the expression' : 'the expression' }})</summary>
      <div class="mt-3 grid gap-3">
        <component :is="element.options" v-if="element.options" :settings="settings" @change="(patch: Record<string, unknown>) => emit('update:settings', { ...settings, ...patch })" />
        <label class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium">
          Expression, the same as the form
          <Textarea :model-value="text" rows="5" spellcheck="false" :invalid="problem ? 'error' : undefined" aria-label="Expression" data-field="expression" @update:model-value="typed" />
        </label>
        <p class="text-xs" :class="problem ? 'text-destructive' : 'text-muted-foreground'" data-expression-message>{{ problem ?? columnsHint }}</p>
      </div>
    </details>
  </div>
</template>
