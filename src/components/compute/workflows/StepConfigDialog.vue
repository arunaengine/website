<script setup lang="ts">
// The settings of one node of the workflow, in the shared centered modal. A step has four tabs:
// its parameters, its software environment, its resources and placement, and how it runs and
// caches. A workflow input or output has its own short form. Changes apply on Done.
import { computed, ref, shallowRef, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Badge from '@/components/ui/Badge.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import Select from '@/components/ui/Select.vue'
import Switch from '@/components/ui/Switch.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import Textarea from '@/components/ui/Textarea.vue'
import { languageLabel, listEdamFormats, type EdamFormat } from '@/lib/api/workflows'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { useRemotePicker } from '@/composables/usePicker'
import { useDebounceFn } from '@vueuse/core'
import { COMMON_FORMATS, formatLabel, termId, type EdamHierarchy } from '@/lib/workflows/portCompat'
import {
  connect,
  exposePort,
  inputId,
  isInputNode,
  isOutputNode,
  portType,
  renameInput,
  renameStep,
  SCATTER_MODES,
  unwiredPorts,
  type ComposedModel,
  type ModelInput,
  type ScatterMode,
  type StepSettings,
} from '@/lib/workflows/composedModel'
import { buildForm, readFieldText, setValue, valueAt, withItem, type FormField, type Schema } from '@/lib/workflows/schemaForm'
import type { Json, JsonObject } from '@/lib/workflows/yamlText'
import { FileCode, FileInput, FileOutput, Plus, Wrench, X } from '@lucide/vue'

const props = defineProps<{
  open: boolean
  model: ComposedModel
  nodeId: string | null
  edam?: EdamHierarchy
  formats?: readonly EdamFormat[] | null
  /** Open inputs of steps that run a saved workflow; an input connected to one is asked when started. */
  stageInputs?: ReadonlyArray<{ stage: string; name: string }>
  /** Offers the code of the step, once it is known where that stands. */
  hasCode?: boolean
}>()
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'apply', model: ComposedModel, moved?: { from: string; to: string }): void
  (e: 'ask', stage: string, input: string, key: string): void
  (e: 'remove', id: string): void
  (e: 'code'): void
}>()

const step = computed(() => props.model.steps.find((entry) => entry.id === props.nodeId) ?? null)
const input = computed(() => (props.nodeId && isInputNode(props.nodeId) ? props.model.inputs.find((entry) => entry.id === props.nodeId) ?? null : null))
const output = computed(() => (props.nodeId && isOutputNode(props.nodeId) ? props.model.outputs.find((entry) => entry.id === props.nodeId) ?? null : null))

const tab = ref('parameters')
const stepId = ref('')
const parameters = shallowRef<JsonObject>({})
const parametersText = ref('{}')
const parametersError = ref<string | null>(null)
// Extra arguments, one row each and kept exactly; the step keeps what it read until a row changes.
const extraRows = ref<string[]>([])
const extraStart = ref<string[]>([])
const extraReplaced = ref(false)
const settings = ref<StepSettings>({})
const environment = ref<'container' | 'conda'>('container')
const showHidden = ref(false)
const inputDraft = shallowRef<ModelInput | null>(null)
function patchInput(patch: Partial<ModelInput>) {
  if (inputDraft.value) inputDraft.value = { ...inputDraft.value, ...patch }
}
const inputName = ref('')
const inputNameError = ref<string | null>(null)
const chosenFormats = ref<string[]>([])
const formatSearch = ref('')
// The usual formats lead the list; the node's whole list shows for a search or when asked for.
const browsing = ref(false)
const usualFormats = computed(() => COMMON_FORMATS.filter(([id]) => !chosenFormats.value.some((code) => termId(code) === id)))
const listsFormats = computed(() => browsing.value || Boolean(formatSearch.value.trim()))
const formatsOpen = ref(false)
const FORMAT_ROW = 'flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-[13px] text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const addFormat = (id: string) => (chosenFormats.value = [...chosenFormats.value, id])
const knownFormat = (code: string) => props.formats?.some((row) => row.id === termId(code)) ?? true
// The node searches its formats by the typed words and pages them by cursor, so a choice needs no
// whole list; the list the check knows is read apart from it.
const formatPicker = useRemotePicker<EdamFormat>({
  fetchPage: async (query, cursor, signal) => {
    const page = await listEdamFormats({ q: query || undefined, cursor: cursor ?? undefined, limit: 10 }, await nodeClientReady(null, sessionEpoch.value), signal)
    return { items: page.items, next: page.next_cursor ?? null }
  },
  key: (row) => row.id,
  exclude: (row) => chosenFormats.value.some((code) => termId(code) === row.id),
  scope: () => sessionEpoch.value,
})
const searchFormats = useDebounceFn(() => formatPicker.search(formatSearch.value.trim()), 250)
watch(formatSearch, () => void searchFormats())
const outputDescription = ref('')
// The step output this output publishes, as `<step>/<port>`; empty leaves it unwired.
const outputFrom = ref('')
// Every step output port: the tool card's ports, or for a step without a card the ports its wires use.
const outputSources = computed(() => props.model.steps.flatMap((entry) => {
  const ports = entry.card ? entry.card.outputs.map((port) => port.name) : [...new Set(props.model.edges.filter((edge) => edge.from.node === entry.id).map((edge) => edge.from.port))]
  const kept = output.value?.from?.node === entry.id && !ports.includes(output.value.from.port) ? [output.value.from.port] : []
  return [...ports, ...kept].map((port) => ({ value: `${entry.id}/${port}`, label: `${entry.id} / ${port}` }))
}))
const renameError = ref<string | null>(null)
// A step input port to wire this input into on Done, as `<step>/<port>`; `/<step>/<input>` for a
// step that runs a saved workflow, as a step id never starts with a slash.
const connectTo = ref('')
const defaultText = ref('')
const defaultStart = ref('')
const defaultError = ref<string | null>(null)

watch(() => [props.open, props.nodeId], () => {
  if (!props.open) return
  tab.value = 'parameters'
  renameError.value = null
  parametersError.value = null
  showHidden.value = false
  if (step.value) {
    stepId.value = step.value.id
    parameters.value = { ...(step.value.parameters ?? {}) }
    parametersText.value = JSON.stringify(step.value.parameters ?? {}, null, 2)
    extraRows.value = [...(step.value.extraArgs ?? [])]
    extraStart.value = [...extraRows.value]
    extraReplaced.value = false
    settings.value = { ...step.value.settings }
    environment.value = step.value.settings.conda && !step.value.settings.container ? 'conda' : 'container'
  }
  if (input.value) {
    inputDraft.value = { ...input.value }
    inputName.value = input.value.name
    inputNameError.value = null
    chosenFormats.value = [...input.value.formats]
    connectTo.value = ''
    defaultError.value = null
    defaultText.value = input.value.default === undefined ? '' : typeof input.value.default === 'string' ? input.value.default : JSON.stringify(input.value.default)
    defaultStart.value = defaultText.value
    formatSearch.value = ''
    formatsOpen.value = false
    browsing.value = false
    void formatPicker.search('')
  }
  if (output.value) {
    outputDescription.value = output.value.description ?? ''
    outputFrom.value = output.value.from ? `${output.value.from.node}/${output.value.from.port}` : ''
  }
}, { immediate: true })

// ── Parameters ───────────────────────────────────────────────────────────────

const schema = computed(() => {
  const value = step.value?.card?.parameters
  return value && typeof value === 'object' ? (value as Schema) : null
})
// A list stands before its items, each a row of its own as on the launch page.
type StepField = FormField & { item?: boolean }
const stepFields = (form: FormField): StepField[] => form.children.flatMap((child): StepField[] => {
  if (child.kind === 'object') return stepFields(child)
  return [child, ...child.children.map((item, index) => ({ ...item, title: `${child.title} ${index + 1}`, required: false, hidden: child.hidden, item: true }))]
})
const isList = (field: StepField) => field.kind === 'array' && !field.item
const fields = computed(() => (schema.value ? stepFields(buildForm(schema.value, parameters.value)) : []))
const shownFields = computed(() => fields.value.filter((field) => showHidden.value || !field.hidden))
const hiddenCount = computed(() => fields.value.filter((field) => field.hidden && !field.item).length)
const extraUnread = computed(() => Boolean(step.value && step.value.extraArgs === undefined && step.value.raw.extra_args !== undefined && !extraReplaced.value))
const extraShown = computed(() => Boolean(step.value?.card?.runsCommand || step.value?.raw.extra_args !== undefined))
// A known tool without its own command takes none; its imported ones may only be removed.
const extraAddable = computed(() => !step.value?.card || Boolean(step.value.card.runsCommand))
function setExtra(index: number, value: string) {
  extraRows.value = extraRows.value.map((word, at) => (at === index ? value : word))
}

function fieldText(field: FormField): string {
  const value = valueAt(parameters.value, field.pointer)
  if (value === undefined || value === null) return ''
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function setField(field: FormField, value: unknown) {
  parameters.value = setValue(parameters.value, field.pointer, value) as JsonObject
}

function removeItem(field: StepField) {
  setField(field, undefined)
  // The list and then its groups, once empty, go back to how the step had them: absent or null.
  const empty = (value: unknown) => typeof value === 'object' && value !== null && !Object.keys(value).length
  for (let at = field.pointer.slice(0, field.pointer.lastIndexOf('/')); at; at = at.slice(0, at.lastIndexOf('/'))) {
    const had = valueAt(step.value?.parameters ?? {}, at)
    if (!empty(valueAt(parameters.value, at)) || (had !== undefined && had !== null)) return
    parameters.value = setValue(parameters.value, at, had) as JsonObject
  }
}

function setParameter(field: StepField, text: string) {
  // A record or a list inside a list is typed as JSON. An item without text keeps its row.
  const value = readFieldText(field.kind === 'object' || field.kind === 'array' ? 'any' : field.kind, text)
  setField(field, field.item && value === undefined ? '' : value)
}

function choiceOptions(field: StepField) {
  return [...(field.item ? [] : [{ value: '', label: field.default !== undefined ? `Default (${String(field.default)})` : 'Not set' }]),
    ...(field.choices ?? []).map((choice, index) => ({ value: String(index), label: String(choice) }))]
}

function choiceValue(field: FormField): string {
  const at = (field.choices ?? []).findIndex((choice) => choice === valueAt(parameters.value, field.pointer))
  return at >= 0 ? String(at) : ''
}

const PLACEHOLDERS: Partial<Record<FormField['kind'], string>> = {
  file: 'Path or address of a file',
  directory: 'Path or address of a folder',
  path: 'Path of a file or folder',
  pattern: 'Glob, like *.fastq.gz',
  'sample-sheet': 'Path of a CSV or TSV sample sheet',
}

// ── Ports ────────────────────────────────────────────────────────────────────

const stepPorts = computed(() => (step.value ? unwiredPorts(props.model).filter((entry) => entry.step === step.value!.id).map((entry) => entry.port) : []))
function exposeStep(port: string) {
  const exposed = step.value ? exposePort(props.model, step.value.id, port) : null
  if (exposed) emit('apply', exposed.model)
}
// Unwired ports of the type of this input, any type for a JSON input.
const targets = computed(() => {
  const type = inputDraft.value?.type
  return unwiredPorts(props.model)
    .filter((entry) => !type || type === 'json' || portType(entry.port) === type)
    .map((entry) => ({ value: `${entry.step}/${entry.port.name}`, label: `${entry.step}/${entry.port.name}` }))
    .concat((props.stageInputs ?? []).map((entry) => ({ value: `/${entry.stage}/${entry.name}`, label: `${entry.stage} / ${entry.name}` })))
})
const isFile = computed(() => inputDraft.value?.type === 'file')

// The default as the Type reads it: a number, a switch, JSON, or text.
function readDefault(text: string): { value?: Json; error?: string } {
  const type = inputDraft.value?.type
  if (text.trim() === '') return {}
  if (type === 'integer' || type === 'number') {
    const value = readFieldText(type, text)
    return typeof value === 'number' ? { value } : { error: type === 'integer' ? 'Use a whole number.' : 'Use a number.' }
  }
  if (type === 'json') {
    try {
      return { value: JSON.parse(text) as Json }
    } catch {
      return { error: 'The default is not valid JSON.' }
    }
  }
  return { value: text }
}

// ── Settings ─────────────────────────────────────────────────────────────────

function numberOf(value: string | number): number | undefined {
  const text = String(value).trim()
  if (!text) return undefined
  const number = Number(text)
  return Number.isFinite(number) && number >= 0 ? number : undefined
}

function setNumber(key: keyof StepSettings, value: string | number) {
  settings.value = { ...settings.value, [key]: numberOf(value) }
}

function setText(key: 'container' | 'conda' | 'node' | 'site', value: string | number) {
  const text = String(value).trim()
  settings.value = { ...settings.value, [key]: text || undefined }
}

const SCATTER_LABELS: Record<ScatterMode, string> = {
  none: 'No scatter',
  dot: 'Dot product: items side by side',
  flat_cross: 'Flat cross product: every pair, one list',
  nested_cross: 'Nested cross product: every pair, nested lists',
}
const SCATTER_OPTIONS = [{ value: '', label: 'Decided by the wires' }, ...SCATTER_MODES.map((mode) => ({ value: mode, label: SCATTER_LABELS[mode] }))]
const ENVIRONMENTS = [{ value: 'container', label: 'Container' }, { value: 'conda', label: 'Conda' }]
const INPUT_TYPES = ['file', 'directory', 'string', 'integer', 'number', 'boolean'].map((type) => ({ value: type, label: type }))

// ── Applying ─────────────────────────────────────────────────────────────────

function applyStep(): ComposedModel | null {
  if (!step.value) return null
  let next = props.model
  if (!schema.value) {
    try {
      const parsed = JSON.parse(parametersText.value || '{}')
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Parameters are a JSON object.')
      parameters.value = parsed
    } catch (cause) {
      parametersError.value = cause instanceof Error ? cause.message : 'Parameters are a JSON object.'
      tab.value = 'parameters'
      return null
    }
  }
  // The environment shown is the one kept; the other is cleared.
  const kept: StepSettings = { ...settings.value, ...(environment.value === 'container' ? { conda: undefined } : { container: undefined }) }
  const cleaned = Object.fromEntries(Object.entries(kept).filter(([, value]) => value !== undefined)) as StepSettings
  const extraChanged = extraReplaced.value || JSON.stringify(extraRows.value) !== JSON.stringify(extraStart.value)
  const extraArgs = extraChanged ? [...extraRows.value] : step.value.extraArgs
  next = {
    ...next,
    steps: next.steps.map((entry) => (entry.id === step.value!.id ? { ...entry, parameters: Object.keys(parameters.value).length ? parameters.value : undefined, extraArgs, settings: cleaned } : entry)),
  }
  const wanted = stepId.value.trim()
  if (wanted !== step.value.id) {
    const renamed = renameStep(next, step.value.id, wanted)
    if (!renamed) {
      renameError.value = 'Use a new id without a slash.'
      return null
    }
    next = renamed
  }
  return next
}

function applyInput(): ComposedModel | null {
  const draft = inputDraft.value
  if (!draft) return null
  const name = inputName.value.trim()
  const taken = props.model.inputs.some((entry) => entry.id !== draft.id && entry.name === name)
  inputNameError.value = !name ? 'Name the input.' : name.includes('/') ? 'Use a name without a slash.' : taken ? 'Another input has this name.' : null
  if (inputNameError.value) return null
  // An untouched default stays exactly as it was read.
  const read = draft.type === 'boolean' || defaultText.value === defaultStart.value ? { value: draft.default } : readDefault(defaultText.value)
  defaultError.value = read.error ?? null
  if (defaultError.value) return null
  const kept = { ...draft, default: read.value, formats: [...chosenFormats.value] }
  const next = { ...props.model, inputs: props.model.inputs.map((entry) => (entry.id === draft.id ? kept : entry)) }
  const renamed = renameInput(next, draft.id, name)
  if (!renamed || !connectTo.value || connectTo.value.startsWith('/')) return renamed
  const at = connectTo.value.indexOf('/')
  const wired = connect(renamed, { node: inputId(name), port: name }, { node: connectTo.value.slice(0, at), port: connectTo.value.slice(at + 1) })
  return 'refused' in wired ? renamed : wired.model
}

function applyOutput(): ComposedModel | null {
  if (!output.value) return null
  const description = outputDescription.value.trim() || undefined
  const at = outputFrom.value.indexOf('/')
  const from = at > 0 ? { node: outputFrom.value.slice(0, at), port: outputFrom.value.slice(at + 1) } : null
  return { ...props.model, outputs: props.model.outputs.map((entry) => (entry.id === output.value!.id ? { ...entry, description, from } : entry)) }
}

function done() {
  const next = step.value ? applyStep() : input.value ? applyInput() : applyOutput()
  if (!next) return
  // A renamed step or input keeps its place on the canvas.
  const moved = step.value && stepId.value.trim() !== step.value.id ? { from: step.value.id, to: stepId.value.trim() }
    : input.value && inputName.value.trim() !== input.value.name ? { from: input.value.id, to: inputId(inputName.value.trim()) } : undefined
  const asked = input.value && connectTo.value.startsWith('/') ? connectTo.value.slice(1) : ''
  emit('apply', next, moved)
  if (asked) emit('ask', asked.slice(0, asked.indexOf('/')), asked.slice(asked.indexOf('/') + 1), inputName.value.trim())
  emit('update:open', false)
}

/** A part that still carries its default name reads "Input", not "Input input". */
const named = (kind: string, name: string) => (name.toLowerCase() === kind.toLowerCase() ? kind : `${kind} ${name}`)
const title = computed(() => {
  if (step.value) return `Step ${step.value.id}`
  if (input.value) return named('Input', input.value.name)
  return output.value ? named('Output', output.value.name) : 'Node'
})
</script>

<template>
  <DetailDialog :open="open" :fit="!step" :content-class="step ? undefined : 'max-w-2xl'" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <DialogTitle :icon="step ? Wrench : input ? FileInput : FileOutput" class="truncate" :class="step ? '' : 'leading-[2.75rem]'">{{ title }}</DialogTitle>
      <DialogDescription v-if="step" class="mt-1 truncate font-mono text-xs text-muted-foreground">
        {{ step.tool }}<template v-if="step.version">@{{ step.version }}</template>
        <template v-if="step.card?.language"> · {{ languageLabel(step.card.language) }}</template>
      </DialogDescription>
    </template>
    <template v-if="hasCode" #actions><Button variant="outline" size="sm" @click="emit('code')"><FileCode class="size-3.5" /> Open code</Button></template>

    <div v-if="step" class="space-y-4">
      <label class="block max-w-sm space-y-1 text-xs font-medium text-foreground">
        Step id
        <Input v-model="stepId" class="font-mono" :invalid="renameError ? 'error' : undefined" />
        <span v-if="renameError" class="block text-xs font-normal text-destructive">{{ renameError }}</span>
      </label>

      <Tabs v-model="tab">
        <TabsList>
          <TabsTrigger value="parameters">Parameters</TabsTrigger>
          <TabsTrigger value="environment">Environment</TabsTrigger>
          <TabsTrigger value="resources">Resources and placement</TabsTrigger>
          <TabsTrigger value="execution">Execution and caching</TabsTrigger>
        </TabsList>

        <TabsContent value="parameters" class="mt-4 space-y-3">
          <div v-if="stepPorts.length" class="space-y-1.5 text-xs" data-open-ports>
            <p class="font-medium text-foreground">Inputs without a wire</p>
            <ul class="divide-y divide-border-subtle rounded-md border border-border">
              <li v-for="port in stepPorts" :key="port.name" class="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                <span class="min-w-0"><span class="font-mono text-foreground">{{ port.name }}</span> <span class="text-muted-foreground">{{ portType(port) }}</span></span>
                <Button variant="outline" size="sm" @click="exposeStep(port.name)">Expose as workflow input</Button>
              </li>
            </ul>
          </div>
          <template v-if="schema">
            <p v-if="!shownFields.length" class="text-xs text-muted-foreground">This tool has no parameters.</p>
            <div class="grid gap-3 md:grid-cols-2">
              <component
                :is="isList(field) || field.item ? 'div' : 'label'"
                v-for="field in shownFields"
                :key="field.pointer"
                class="block space-y-1 text-xs font-medium text-foreground"
                :class="isList(field) || field.item ? 'md:col-span-2' : undefined"
              >
                <span class="flex items-center gap-1.5">
                  <span class="font-mono">{{ field.title }}</span>
                  <span v-if="field.required" class="text-xs font-normal text-muted-foreground">required</span>
                  <IconButton v-if="field.item" :label="`Remove ${field.title}`" @click="removeItem(field)"><X class="size-3.5" /></IconButton>
                </span>
                <span v-if="isList(field)" class="flex items-center gap-2">
                  <span class="font-normal text-muted-foreground">{{ field.children.length }} {{ field.children.length === 1 ? 'item' : 'items' }}</span>
                  <Button variant="outline" size="sm" @click="setField(field, withItem(parameters, field))"><Plus class="size-3.5" /> Add item</Button>
                </span>
                <Select
                  v-else-if="field.kind === 'choice'"
                  :model-value="choiceValue(field)"
                  :options="choiceOptions(field)"
                  :aria-label="field.title"
                  placeholder="Choose"
                  @update:model-value="(value: string) => setField(field, value === '' ? undefined : field.choices?.[Number(value)])"
                />
                <span v-else-if="field.kind === 'boolean'" class="flex items-center gap-2 font-normal">
                  <Switch :checked="valueAt(parameters, field.pointer) === true" :aria-label="field.title" @update:checked="(value: boolean) => setField(field, value)" />
                  {{ valueAt(parameters, field.pointer) === true ? 'On' : 'Off' }}
                </span>
                <Input
                  v-else
                  :aria-label="field.title"
                  :model-value="fieldText(field)"
                  :placeholder="PLACEHOLDERS[field.kind] ?? (field.default !== undefined ? `Default ${String(field.default)}` : undefined)"
                  :class="['file', 'directory', 'path', 'pattern', 'sample-sheet'].includes(field.kind) ? 'font-mono' : undefined"
                  @update:model-value="(value: string | number) => setParameter(field, String(value))"
                />
                <span v-if="field.description && !field.item" class="block text-xs font-normal text-muted-foreground">{{ field.description }}</span>
              </component>
            </div>
            <Button v-if="hiddenCount" variant="ghost" size="sm" @click="showHidden = !showHidden">
              {{ showHidden ? 'Hide expert parameters' : `Show ${hiddenCount} expert parameters` }}
            </Button>
          </template>
          <template v-else>
            <p class="text-xs text-muted-foreground">The tool names no parameter schema. Enter the parameters as JSON.</p>
            <Textarea v-model="parametersText" class="min-h-40 font-mono text-xs" :invalid="parametersError ? 'error' : undefined" />
            <Notice v-if="parametersError" tone="error">{{ parametersError }}</Notice>
          </template>
          <div v-if="extraShown" class="max-w-xl space-y-1.5 text-xs" data-extra-args>
            <p class="font-medium text-foreground">Extra arguments</p>
            <template v-if="extraUnread">
              <Notice tone="warning">The text holds extra_args that is not a list of texts.</Notice>
              <Button variant="outline" size="sm" @click="extraReplaced = true; extraRows = []">{{ extraAddable ? 'Replace with a list' : 'Remove extra_args' }}</Button>
            </template>
            <template v-else>
              <ul v-if="extraRows.length" class="space-y-1.5" aria-label="Extra arguments">
                <li v-for="(word, index) in extraRows" :key="index" class="flex items-start gap-2">
                  <Textarea v-if="extraAddable" :model-value="word" rows="1" class="min-h-9 flex-1 py-1.5 font-mono text-xs" :aria-label="`Extra argument ${index + 1}`" @update:model-value="(value: string) => setExtra(index, value)" />
                  <span v-else class="min-w-0 flex-1 whitespace-pre-wrap break-words rounded-md border border-border px-3 py-1.5 font-mono" :aria-label="`Extra argument ${index + 1}`">{{ word }}</span>
                  <IconButton :label="`Remove extra argument ${index + 1}`" @click="extraRows = extraRows.filter((_, at) => at !== index)"><X class="size-3.5" /></IconButton>
                </li>
              </ul>
              <p v-else class="text-muted-foreground">No extra arguments.</p>
              <template v-if="extraAddable">
                <Button variant="outline" size="sm" @click="extraRows = [...extraRows, '']"><Plus class="size-3.5" /> Add argument</Button>
                <p class="text-xs text-muted-foreground">Each row is one argument after the command of the tool, kept exactly as typed. A row may hold several lines.</p>
              </template>
              <p v-else-if="extraRows.length" class="text-xs text-muted-foreground">This tool takes no extra arguments. Remove them before it runs.</p>
            </template>
          </div>
        </TabsContent>

        <TabsContent value="environment" class="mt-4 space-y-3">
          <OptionToggle v-model="environment" :options="ENVIRONMENTS" aria-label="Environment" />
          <label v-if="environment === 'container'" class="block max-w-xl space-y-1 text-xs font-medium text-foreground">
            Container image
            <Input :model-value="settings.container ?? ''" class="font-mono" :placeholder="step.card?.image ?? 'quay.io/biocontainers/samtools:1.20'" @update:model-value="(value: string | number) => setText('container', value)" />
            <span class="block text-xs font-normal text-muted-foreground">Empty keeps the image the tool names.</span>
          </label>
          <label v-else class="block max-w-xl space-y-1 text-xs font-medium text-foreground">
            Conda packages or environment file
            <Textarea :model-value="settings.conda ?? ''" class="min-h-28 font-mono text-xs" placeholder="bioconda::samtools=1.20" @update:model-value="(value: string) => setText('conda', value)" />
          </label>
        </TabsContent>

        <TabsContent value="resources" class="mt-4">
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label class="space-y-1 text-xs font-medium text-foreground">CPUs<Input type="number" min="0" :model-value="settings.cpus ?? ''" @update:model-value="(value: string | number) => setNumber('cpus', value)" /></label>
            <label class="space-y-1 text-xs font-medium text-foreground">Memory, GiB<Input type="number" min="0" step="0.5" :model-value="settings.memoryGib ?? ''" @update:model-value="(value: string | number) => setNumber('memoryGib', value)" /></label>
            <label class="space-y-1 text-xs font-medium text-foreground">Disk, GiB<Input type="number" min="0" :model-value="settings.diskGib ?? ''" @update:model-value="(value: string | number) => setNumber('diskGib', value)" /></label>
            <label class="space-y-1 text-xs font-medium text-foreground">GPUs<Input type="number" min="0" :model-value="settings.gpus ?? ''" @update:model-value="(value: string | number) => setNumber('gpus', value)" /></label>
            <label class="space-y-1 text-xs font-medium text-foreground">Walltime, minutes<Input type="number" min="0" :model-value="settings.walltimeMinutes ?? ''" @update:model-value="(value: string | number) => setNumber('walltimeMinutes', value)" /></label>
            <label class="space-y-1 text-xs font-medium text-foreground">Retries<Input type="number" min="0" :model-value="settings.retries ?? ''" @update:model-value="(value: string | number) => setNumber('retries', value)" /></label>
            <label class="space-y-1 text-xs font-medium text-foreground">
              Node
              <Input :model-value="settings.node ?? ''" class="font-mono" placeholder="Any node" @update:model-value="(value: string | number) => setText('node', value)" />
              <NodeLabel v-if="settings.node" :node-id="settings.node" size="sm" />
            </label>
            <label class="space-y-1 text-xs font-medium text-foreground">Site<Input :model-value="settings.site ?? ''" placeholder="Any site" @update:model-value="(value: string | number) => setText('site', value)" /></label>
          </div>
          <p class="mt-3 text-xs text-muted-foreground">Empty fields keep what the tool asks for. Node and site are placement hints.</p>
        </TabsContent>

        <TabsContent value="execution" class="mt-4 space-y-4">
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="space-y-1 text-xs font-medium text-foreground">
              Scatter
              <Select :model-value="settings.scatter ?? ''" :options="SCATTER_OPTIONS" aria-label="Scatter" @update:model-value="(value: string) => (settings = { ...settings, scatter: (value || undefined) as ScatterMode | undefined })" />
            </label>
            <label class="space-y-1 text-xs font-medium text-foreground">
              Parallel tasks
              <Input type="number" min="1" :model-value="settings.parallelism ?? ''" placeholder="No limit" @update:model-value="(value: string | number) => setNumber('parallelism', value)" />
            </label>
          </div>
          <div class="flex items-start gap-3">
            <Switch :checked="settings.network === true" aria-label="Network access" @update:checked="(value: boolean) => (settings = { ...settings, network: value ? true : undefined })" />
            <div class="text-xs">
              <p class="font-medium text-foreground">Network access</p>
              <p class="text-muted-foreground">Off by default. Without network access, the results are reused when the inputs repeat.</p>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>

    <div v-else-if="input && inputDraft" class="grid gap-x-4 gap-y-4 sm:grid-cols-2">
      <label class="space-y-1 text-xs font-medium text-foreground">
        Name<Input v-model="inputName" aria-label="Name" @update:model-value="inputNameError = null" />
        <span v-if="inputNameError" class="block font-normal text-destructive" data-field-problem>{{ inputNameError }}</span>
      </label>
      <label class="space-y-1 text-xs font-medium text-foreground">Type<Select :model-value="inputDraft.type" :options="INPUT_TYPES" aria-label="Type" @update:model-value="(value: string) => patchInput({ type: value })" /></label>
      <div class="space-y-1 text-xs font-medium text-foreground" :class="targets.length ? '' : 'sm:col-span-2'" data-default>
        <span>Default value</span>
        <span v-if="inputDraft.type === 'boolean'" class="flex items-center gap-2 font-normal">
          <Switch :checked="inputDraft.default === true" aria-label="Default value" @update:checked="(value: boolean) => patchInput({ default: value })" />
          {{ inputDraft.default === true ? 'On' : inputDraft.default === false ? 'Off' : 'Not set' }}
        </span>
        <Textarea v-else-if="inputDraft.type === 'json'" v-model="defaultText" class="font-mono text-xs" aria-label="Default value" :invalid="defaultError ? 'error' : undefined" @update:model-value="defaultError = null" />
        <Input
          v-else
          v-model="defaultText"
          aria-label="Default value"
          :inputmode="inputDraft.type === 'integer' || inputDraft.type === 'number' ? 'decimal' : undefined"
          :class="inputDraft.type === 'file' || inputDraft.type === 'directory' ? 'font-mono' : undefined"
          placeholder="No default"
          :invalid="defaultError ? 'error' : undefined"
          @update:model-value="defaultError = null"
        />
        <span v-if="defaultError" class="block font-normal text-destructive" data-field-problem>{{ defaultError }}</span>
      </div>
      <label v-if="targets.length" class="space-y-1 text-xs font-medium text-foreground">
        Connect to step input
        <Select :model-value="connectTo" :options="[{ value: '', label: 'Not now' }, ...targets]" aria-label="Connect to step input" @update:model-value="(value: string) => (connectTo = value)" />
      </label>
      <div class="divide-y divide-border-subtle rounded-lg border border-border-subtle text-[13px] font-medium text-foreground sm:col-span-2">
        <label class="flex cursor-pointer items-center justify-between gap-4 px-3 py-2.5">Required<Switch :checked="inputDraft.required" aria-label="Required" @update:checked="(value: boolean) => patchInput({ required: value })" /></label>
        <label class="flex cursor-pointer items-center justify-between gap-4 px-3 py-2.5">Multiple values<Switch :checked="inputDraft.list" aria-label="Multiple values" @update:checked="(value: boolean) => patchInput({ list: value })" /></label>
        <label v-if="isFile" class="flex cursor-pointer items-center justify-between gap-4 px-3 py-2.5">Paired files per sample<Switch :checked="inputDraft.pair" aria-label="A pair" @update:checked="(value: boolean) => patchInput({ pair: value })" /></label>
      </div>
      <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">Description<Textarea :model-value="inputDraft.description ?? ''" @update:model-value="(value: string) => patchInput({ description: value || undefined })" /></label>
      <div v-if="isFile" class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">
        <span>Formats</span>
        <ul v-if="chosenFormats.length" class="flex flex-wrap gap-1.5" aria-label="Chosen formats">
          <li v-for="code in chosenFormats" :key="code" data-format>
            <Badge :variant="knownFormat(code) ? 'secondary' : 'warn'" class="gap-1.5 font-normal">
              <span>{{ formatLabel(code, edam) }}</span>
              <span v-if="formatLabel(code, edam) !== termId(code)" class="font-mono text-xs text-muted-foreground">{{ termId(code) }}</span>
              <span v-if="!knownFormat(code)">Not known to this node</span>
              <button type="button" class="rounded-full hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :aria-label="`Remove ${formatLabel(code, edam)}`" @click="chosenFormats = chosenFormats.filter((entry) => entry !== code)"><X class="size-3" /></button>
            </Badge>
          </li>
        </ul>
        <Input v-model="formatSearch" type="search" :placeholder="chosenFormats.length ? 'Add a format' : 'Any format'" aria-label="Search formats" :aria-expanded="formatsOpen" @focus="formatsOpen = true" />
        <div v-if="formatsOpen || formatSearch.trim()" class="overflow-hidden rounded-lg border border-border bg-card font-normal" data-formats>
          <ul v-if="!listsFormats" class="grid grid-cols-2 p-1 sm:grid-cols-3" aria-label="Usual formats">
            <li v-for="[id, label] in usualFormats" :key="id"><button type="button" :class="FORMAT_ROW" :aria-label="`Add ${label}`" @click="addFormat(id)">{{ label }}</button></li>
          </ul>
          <template v-else>
            <p v-if="formatPicker.state.value === 'failed'" class="px-3 py-2 text-destructive">The node's formats could not be searched.</p>
            <p v-else-if="formatPicker.state.value === 'ready' && !formatPicker.items.value.length && !formatPicker.hasNext.value" class="px-3 py-2 text-muted-foreground">No format matches.</p>
            <ul v-if="formatPicker.items.value.length" class="p-1" aria-label="Formats of the node" :aria-busy="formatPicker.state.value === 'loading'">
              <li v-for="row in formatPicker.items.value" :key="row.id"><button type="button" :class="FORMAT_ROW" :aria-label="`Add ${row.label}`" @click="addFormat(row.id)">{{ row.label }}<span class="ml-auto font-mono text-xs text-muted-foreground">{{ row.id }}</span></button></li>
            </ul>
          </template>
          <div v-if="!listsFormats || formatPicker.hasPrevious.value || formatPicker.hasNext.value" class="flex items-center justify-end gap-2 border-t border-border-subtle px-2 py-1.5 text-muted-foreground">
            <Button v-if="!listsFormats" variant="ghost" size="sm" class="h-7 px-2" @click="browsing = true">All formats</Button>
            <template v-else>
              <span>Page {{ formatPicker.page.value }}</span>
              <Button variant="outline" size="sm" :disabled="!formatPicker.hasPrevious.value" @click="formatPicker.previousPage()">Previous</Button>
              <Button variant="outline" size="sm" :disabled="!formatPicker.hasNext.value" @click="formatPicker.nextPage()">Next</Button>
            </template>
          </div>
        </div>
      </div>
    </div>

    <div v-else-if="output" class="space-y-3">
      <label v-if="outputSources.length" class="block space-y-1 text-xs font-medium text-foreground">
        From step output
        <Select :model-value="outputFrom" :options="[{ value: '', label: 'Not wired' }, ...outputSources]" aria-label="From step output" @update:model-value="(value: string) => (outputFrom = value)" />
      </label>
      <p v-else class="text-xs text-muted-foreground">Add a step first, then choose which of its outputs this output publishes.</p>
      <p v-if="!outputFrom" class="text-xs text-destructive" data-field-problem>An output that is not wired cannot be saved.</p>
      <label class="block space-y-1 text-xs font-medium text-foreground">Description<Textarea v-model="outputDescription" /></label>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <Button v-if="nodeId" variant="ghost" class="-ml-3 text-destructive" @click="emit('remove', nodeId); emit('update:open', false)">
          Remove {{ step ? 'step' : input ? 'input' : 'output' }}
        </Button>
        <div class="ml-auto flex gap-2">
          <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
          <Button @click="done">Done</Button>
        </div>
      </div>
    </template>
  </DetailDialog>
</template>
