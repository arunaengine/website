<script setup lang="ts">
// The inputs of a workflow as a form built from its JSON Schema: groups, lists, choices, switches,
// numbers, text and data pickers. `part` shows the data inputs and required values, or the optional
// settings by schema section; expert settings stay folded, and each check message shows at its field.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Switch from '@/components/ui/Switch.vue'
import Textarea from '@/components/ui/Textarea.vue'
import SchemaPathField from './SchemaPathField.vue'
import type { PinnedInput } from '@/lib/api/workflows'
import { textLinks } from '@/lib/textLinks'
import { inInputs } from '@/lib/workflows/runFill'
import { fieldKind, isOutputPathField, readFieldText, valueAt, type FieldKind, type FormField, type ValueDiagnostic } from '@/lib/workflows/schemaForm'
import { Plus, X } from '@lucide/vue'

const props = defineProps<{
  form: FormField
  values: Record<string, unknown>
  bindings: Record<string, PinnedInput | PinnedInput[]>
  diagnostics: Map<string, ValueDiagnostic[]>
  /** Only the data inputs and required values, or only the optional settings; both when left out. */
  part?: 'inputs' | 'settings'
  /** Addresses of chosen inputs their bucket no longer lists. */
  gone?: string[]
}>()
const emit = defineEmits<{
  (e: 'set', pointer: string, value: unknown): void
  (e: 'bind', pointer: string, pins: PinnedInput[], many: boolean): void
  (e: 'sheet', pointer: string, files: PinnedInput[]): void
}>()

const PATHS: ReadonlySet<FieldKind> = new Set(['file', 'directory', 'path', 'pattern', 'sample-sheet'])
const expert = ref(false)

type Row = { section?: FormField } & (
  | { type: 'heading'; field: FormField; depth: number }
  | { type: 'group'; field: FormField; depth: number }
  | { type: 'leaf'; field: FormField; depth: number; item: boolean }
  | { type: 'path'; field: FormField; depth: number; many: boolean }
  | { type: 'list'; field: FormField; depth: number }
)

const isItem = (row: Row) => row.type === 'leaf' && row.item
const pathItems = (field: FormField) => field.kind === 'array' && field.items !== undefined && PATHS.has(fieldKind(field.items))

// The form as rows, depth first, so a nested object needs no recursive component.
const rows = computed(() => {
  const found: Row[] = []
  const inPart = (child: FormField) => !props.part || (props.part === 'inputs') === inInputs(child)
  let top: FormField | undefined
  const walk = (field: FormField, depth: number) => {
    let children = depth ? field.children : field.children.filter(inPart)
    // Data inputs list the required ones first, then the optional ones under their own heading.
    if (!depth && props.part === 'inputs') children = [...children.filter((child) => child.required), ...children.filter((child) => !child.required)]
    for (const child of children) {
      if (child.hidden && !child.required && !expert.value) continue
      if (!depth) top = child
      const before = found.length
      if (!depth && props.part === 'inputs' && !child.required && children.some((entry) => entry.required) && !found.some((row) => row.type === 'heading')) {
        found.push({ type: 'heading', field: child, depth })
      }
      if (child.kind === 'object') {
        found.push({ type: 'group', field: child, depth })
        walk(child, depth + 1)
      } else if (pathItems(child)) found.push({ type: 'path', field: child, depth, many: true })
      else if (PATHS.has(child.kind) && !isOutputPathField(child)) found.push({ type: 'path', field: child, depth, many: false })
      else if (child.kind === 'array') {
        found.push({ type: 'list', field: child, depth })
        for (const item of child.children) found.push({ type: 'leaf', field: item, depth: depth + 1, item: true })
      } else found.push({ type: 'leaf', field: child, depth, item: false })
      for (const row of found.slice(before)) row.section = top
    }
  }
  walk(props.form, 0)
  return found
})

// Settings of an nf-core schema fold by their section; fields without one stay open above them.
const groups = computed(() => {
  if (props.part !== 'settings' || !rows.value.some((row) => row.section?.section)) return [{ title: '', description: '', count: 0, rows: rows.value }]
  const found: Array<{ title: string; description: string; count: number; rows: Row[] }> = []
  for (const row of rows.value) {
    const title = row.section?.section ?? ''
    let group = found.find((entry) => entry.title === title)
    if (!group) {
      group = { title, description: row.section?.sectionDescription ?? '', count: 0, rows: [] }
      if (title) found.push(group)
      else found.unshift(group)
    }
    group.rows.push(row)
    if (!row.depth) group.count++
  }
  return found
})
const firstSection = computed(() => groups.value.findIndex((group) => group.title))
const expertCount = computed(() => {
  let count = 0
  const walk = (field: FormField) => field.children.forEach((child) => {
    if (child.hidden && !child.required) count++
    else walk(child)
  })
  props.form.children.filter((child) => !props.part || (props.part === 'inputs') === inInputs(child)).forEach((child) => {
    if (child.hidden && !child.required) count++
    else walk(child)
  })
  return count
})

const valueOf = (field: FormField) => valueAt(props.values, field.pointer)
const textOf = (field: FormField) => {
  const value = valueOf(field)
  if (value === undefined || value === null) return ''
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}
const messages = (field: FormField) => props.diagnostics.get(field.pointer) ?? []
// A required value nobody chose yet is a state of the form, not a fault of the field.
const faults = (field: FormField) => messages(field).filter((entry) => entry.keyword !== 'required')
const formMessages = computed(() => (props.part === 'inputs' ? [] : props.diagnostics.get('') ?? []))

function setText(field: FormField, text: string | number, item: boolean) {
  // A record or a list inside a list is typed as JSON, like a value without a type.
  const value = readFieldText(field.kind === 'object' || field.kind === 'array' ? 'any' : field.kind, String(text))
  // An item without text keeps its row; only Remove takes it away.
  emit('set', field.pointer, item && value === undefined ? '' : value)
}

const choiceOptions = (field: FormField) => [
  ...(field.required ? [] : [{ value: '', label: 'Not set' }]),
  ...(field.choices ?? []).map((choice, index) => ({ value: String(index), label: choice === null ? 'None' : String(choice) })),
]
const choiceIndex = (field: FormField) => {
  const value = valueOf(field)
  const index = (field.choices ?? []).findIndex((choice) => choice === value)
  return index < 0 ? '' : String(index)
}
// The shared Select renders its visible combobox inside the Radix root.
function labelChoice(element: unknown, field: FormField) {
  if (field.kind !== 'choice' || typeof HTMLElement === 'undefined' || !(element instanceof HTMLElement)) return
  const trigger = element.querySelector('button[role=combobox]')
  if (trigger) trigger.id = `field-${field.pointer}`
}
function setChoice(field: FormField, index: string) {
  emit('set', field.pointer, index === '' ? undefined : field.choices?.[Number(index)])
}

function addItem(field: FormField) {
  const kind = field.items ? fieldKind(field.items) : 'string'
  const seed = field.items?.default !== undefined ? field.items.default : (kind === 'boolean' ? false : kind === 'object' ? {} : kind === 'array' ? [] : '')
  // The whole list is set: a place in a list that has no value yet would make an object of it.
  const items = valueOf(field)
  emit('set', field.pointer, [...(Array.isArray(items) ? items : []), seed])
}
</script>

<template>
  <div class="space-y-4">
    <Notice v-if="formMessages.length" tone="error" :lines="formMessages.map((entry) => entry.message)" />
    <p v-if="!rows.length" class="text-sm text-muted-foreground">{{ part === 'settings' ? 'This workflow has no settings.' : 'This workflow takes no inputs.' }}</p>
    <component
      :is="group.title ? 'details' : 'div'"
      v-for="(group, index) in groups"
      :key="group.title"
      :open="group.title ? index === firstSection : undefined"
      :class="group.title ? 'rounded-md border border-border' : undefined"
      :data-section="group.title || undefined"
    >
    <summary v-if="group.title" class="cursor-pointer px-3 py-2 text-sm font-semibold text-foreground">
      {{ group.title }} <span class="text-xs font-normal text-muted-foreground">{{ group.count }} {{ group.count === 1 ? 'setting' : 'settings' }}</span>
      <span v-if="group.description" class="block text-xs font-normal text-muted-foreground">{{ group.description }}</span>
    </summary>
    <div :class="group.title ? 'space-y-4 border-t border-border-subtle px-3 py-3' : 'space-y-4'">
    <div v-for="row in group.rows" :key="`${row.type}:${row.field.pointer}`" :style="{ marginLeft: `${row.depth * 16}px` }" :data-pointer="row.type === 'heading' ? undefined : row.field.pointer">
      <h3 v-if="row.type === 'heading'" class="border-b border-border-subtle pb-1 pt-2 text-sm font-semibold text-foreground">Optional inputs</h3>
      <template v-else-if="row.type === 'group'">
        <h3 class="border-b border-border-subtle pb-1 text-sm font-semibold text-foreground">{{ row.field.title }}</h3>
        <p v-if="row.field.description" class="mt-1 text-xs text-muted-foreground">{{ row.field.description }}</p>
      </template>

      <div v-else class="grid gap-x-6 gap-y-2 sm:grid-cols-[11.5rem_minmax(0,1fr)] sm:items-start">
        <label :for="`field-${row.field.pointer}`" class="pt-1.5 text-sm font-medium text-foreground">
          {{ row.field.title }}
          <span v-if="!isItem(row)" class="ml-1 text-xs font-normal text-muted-foreground">{{ row.field.required ? 'Required' : 'Optional' }}</span>
        </label>
        <div class="min-w-0 space-y-1">
          <SchemaPathField
            v-if="row.type === 'path'"
            :field="row.field"
            :pins="bindings[row.field.pointer]"
            :value="valueOf(row.field)"
            :many="row.many"
            :invalid="faults(row.field).length > 0"
            :gone="gone"
            @bind="(pins: PinnedInput[], many: boolean) => emit('bind', row.field.pointer, pins, many)"
            @text="(text: string) => emit('set', row.field.pointer, text || undefined)"
            @sheet="(files: PinnedInput[]) => emit('sheet', row.field.pointer, files)"
          />
          <div v-else-if="row.type === 'list'" class="flex items-center gap-2">
            <span class="text-xs text-muted-foreground">{{ row.field.children.length }} {{ row.field.children.length === 1 ? 'item' : 'items' }}</span>
            <Button variant="outline" size="sm" @click="addItem(row.field)"><Plus class="size-3.5" /> Add item</Button>
          </div>
          <div v-else class="flex items-start gap-2">
            <div class="min-w-0 flex-1" :ref="(el) => labelChoice(el, row.field)">
              <label v-if="row.field.kind === 'boolean'" class="flex items-center gap-2 pt-1.5 text-sm">
                <Switch :id="`field-${row.field.pointer}`" :checked="valueOf(row.field) === true" :aria-label="row.field.title" @update:checked="(on: boolean) => emit('set', row.field.pointer, on)" />
                {{ valueOf(row.field) === true ? 'On' : valueOf(row.field) === false ? 'Off' : 'Not set' }}
              </label>
              <Select
                v-else-if="row.field.kind === 'choice'"
                :id="`field-${row.field.pointer}`"
                :model-value="choiceIndex(row.field)"
                :options="choiceOptions(row.field)"
                :aria-label="row.field.title"
                :invalid="faults(row.field).length ? 'error' : undefined"
                placeholder="Choose"
                class="h-8 text-sm"
                @update:model-value="(index: string) => setChoice(row.field, index)"
              />
              <Textarea
                v-else-if="row.field.kind === 'any'"
                :id="`field-${row.field.pointer}`"
                :model-value="textOf(row.field)"
                class="min-h-16 font-mono text-xs"
                :aria-label="row.field.title"
                @update:model-value="(text: string | number) => setText(row.field, text, isItem(row))"
              />
              <Input
                v-else
                :id="`field-${row.field.pointer}`"
                :model-value="textOf(row.field)"
                :inputmode="row.field.kind === 'integer' || row.field.kind === 'number' ? 'decimal' : undefined"
                :placeholder="row.field.default !== undefined ? String(row.field.default) : isOutputPathField(row.field) ? 'results' : undefined"
                :aria-label="row.field.title"
                :invalid="faults(row.field).length ? 'error' : undefined"
                class="h-8 text-sm"
                @update:model-value="(text: string | number) => setText(row.field, text, isItem(row))"
              />
            </div>
            <IconButton v-if="isItem(row)" :label="`Remove ${row.field.title}`" @click="emit('set', row.field.pointer, undefined)"><X class="size-3.5" /></IconButton>
          </div>
          <!-- A sample sheet says how to fill it under its input instead. -->
          <p v-if="row.field.description && !isItem(row) && row.type !== 'path' && row.field.kind !== 'sample-sheet'" class="text-xs text-muted-foreground">{{ row.field.description }}</p>
          <p v-if="isOutputPathField(row.field)" class="text-xs text-muted-foreground" data-output-folder>
            Relative folder inside the run's Results location (leave as "results" unless the pipeline expects a specific subfolder).
          </p>
          <details v-if="row.field.helpText && !isItem(row)" class="text-xs">
            <summary class="cursor-pointer text-primary">More details</summary>
            <p class="mt-1 whitespace-pre-line text-muted-foreground" data-help>
              <template v-for="(part, index) in textLinks(row.field.helpText)" :key="index">
                <a v-if="part.href" :href="part.href" target="_blank" rel="noopener noreferrer" class="text-primary underline">{{ part.text }}</a>
                <template v-else>{{ part.text }}</template>
              </template>
            </p>
          </details>
          <p v-for="(entry, index) in faults(row.field)" :key="index" class="text-xs" :class="entry.severity === 'warning' ? 'text-status-warn' : 'text-destructive'">
            {{ entry.message }}
          </p>
        </div>
      </div>
    </div>
    </div>
    </component>
    <Button v-if="expertCount" variant="ghost" size="sm" :aria-expanded="expert" @click="expert = !expert">
      {{ expert ? 'Fewer settings' : `More settings (${expertCount})` }}
    </Button>
  </div>
</template>
