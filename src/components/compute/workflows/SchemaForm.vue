<script setup lang="ts">
// The inputs of a workflow as a form built from its JSON Schema: groups, lists, choices, switches,
// numbers, text and data pickers. Branches follow the values, expert parameters stay folded, and
// each message of the node's check shows at the field its RFC 6901 pointer names.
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
import { fieldKind, readFieldText, valueAt, type FieldKind, type FormField, type ValueDiagnostic } from '@/lib/workflows/schemaForm'
import { Plus, X } from '@lucide/vue'

const props = defineProps<{
  form: FormField
  values: Record<string, unknown>
  bindings: Record<string, PinnedInput | PinnedInput[]>
  diagnostics: Map<string, ValueDiagnostic[]>
}>()
const emit = defineEmits<{
  (e: 'set', pointer: string, value: unknown): void
  (e: 'bind', pointer: string, pins: PinnedInput[], many: boolean): void
  (e: 'sheet', pointer: string, files: PinnedInput[]): void
}>()

const PATHS: ReadonlySet<FieldKind> = new Set(['file', 'directory', 'path', 'pattern', 'sample-sheet'])
const expert = ref(false)

type Row =
  | { type: 'group'; field: FormField; depth: number }
  | { type: 'leaf'; field: FormField; depth: number; item: boolean }
  | { type: 'path'; field: FormField; depth: number; many: boolean }
  | { type: 'list'; field: FormField; depth: number }

const isItem = (row: Row) => row.type === 'leaf' && row.item
const pathItems = (field: FormField) => field.kind === 'array' && field.items !== undefined && PATHS.has(fieldKind(field.items))

// The form as rows, depth first, so a nested object needs no recursive component.
const rows = computed(() => {
  const found: Row[] = []
  const walk = (field: FormField, depth: number) => {
    for (const child of field.children) {
      if (child.hidden && !child.required && !expert.value) continue
      if (child.kind === 'object') {
        found.push({ type: 'group', field: child, depth })
        walk(child, depth + 1)
      } else if (pathItems(child)) found.push({ type: 'path', field: child, depth, many: true })
      else if (PATHS.has(child.kind)) found.push({ type: 'path', field: child, depth, many: false })
      else if (child.kind === 'array') {
        found.push({ type: 'list', field: child, depth })
        for (const item of child.children) found.push({ type: 'leaf', field: item, depth: depth + 1, item: true })
      } else found.push({ type: 'leaf', field: child, depth, item: false })
    }
  }
  walk(props.form, 0)
  return found
})
const expertCount = computed(() => {
  let count = 0
  const walk = (field: FormField) => field.children.forEach((child) => {
    if (child.hidden && !child.required) count++
    else walk(child)
  })
  walk(props.form)
  return count
})

const valueOf = (field: FormField) => valueAt(props.values, field.pointer)
const textOf = (field: FormField) => {
  const value = valueOf(field)
  if (value === undefined || value === null) return ''
  return field.kind === 'any' && typeof value !== 'string' ? JSON.stringify(value) : String(value)
}
const messages = (field: FormField) => props.diagnostics.get(field.pointer) ?? []
const formMessages = computed(() => props.diagnostics.get('') ?? [])

function setText(field: FormField, text: string | number) {
  emit('set', field.pointer, readFieldText(field.kind, String(text)))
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
function setChoice(field: FormField, index: string) {
  emit('set', field.pointer, index === '' ? undefined : field.choices?.[Number(index)])
}

function addItem(field: FormField) {
  const kind = field.items ? fieldKind(field.items) : 'string'
  const seed = kind === 'boolean' ? false : kind === 'object' ? {} : kind === 'array' ? [] : ''
  emit('set', `${field.pointer}/${field.children.length}`, seed)
}
</script>

<template>
  <div class="space-y-4">
    <Notice v-if="formMessages.length" tone="error" :lines="formMessages.map((entry) => entry.message)" />
    <p v-if="!rows.length" class="text-sm text-muted-foreground">This workflow takes no inputs.</p>
    <div v-for="row in rows" :key="`${row.type}:${row.field.pointer}`" :style="{ marginLeft: `${row.depth * 16}px` }" :data-pointer="row.field.pointer">
      <template v-if="row.type === 'group'">
        <h3 class="border-b border-border pb-1 text-sm font-semibold text-foreground">{{ row.field.title }}</h3>
        <p v-if="row.field.description" class="mt-1 text-xs text-muted-foreground">{{ row.field.description }}</p>
      </template>

      <div v-else class="grid gap-x-6 gap-y-1 sm:grid-cols-[14rem_minmax(0,1fr)] sm:items-start">
        <label :for="`field-${row.field.pointer}`" class="pt-1.5 text-sm text-foreground">
          {{ row.field.title }}<span v-if="row.field.required && !isItem(row)" class="text-destructive" aria-hidden="true"> *</span>
          <span v-if="row.field.title !== row.field.name && !isItem(row)" class="block font-mono text-[11px] text-muted-foreground">{{ row.field.name }}</span>
        </label>
        <div class="min-w-0 space-y-1">
          <SchemaPathField
            v-if="row.type === 'path'"
            :field="row.field"
            :pins="bindings[row.field.pointer]"
            :value="valueOf(row.field)"
            :many="row.many"
            :invalid="messages(row.field).length > 0"
            @bind="(pins: PinnedInput[], many: boolean) => emit('bind', row.field.pointer, pins, many)"
            @text="(text: string) => emit('set', row.field.pointer, text || undefined)"
            @sheet="(files: PinnedInput[]) => emit('sheet', row.field.pointer, files)"
          />
          <div v-else-if="row.type === 'list'" class="flex items-center gap-2">
            <span class="text-xs text-muted-foreground">{{ row.field.children.length }} {{ row.field.children.length === 1 ? 'item' : 'items' }}</span>
            <Button variant="outline" size="sm" @click="addItem(row.field)"><Plus class="size-3.5" /> Add item</Button>
          </div>
          <div v-else class="flex items-start gap-2">
            <div class="min-w-0 flex-1">
              <label v-if="row.field.kind === 'boolean'" class="flex items-center gap-2 pt-1.5 text-sm">
                <Switch :id="`field-${row.field.pointer}`" :checked="valueOf(row.field) === true" :aria-label="row.field.title" @update:checked="(on: boolean) => emit('set', row.field.pointer, on)" />
                {{ valueOf(row.field) === true ? 'On' : valueOf(row.field) === false ? 'Off' : 'Not set' }}
              </label>
              <Select
                v-else-if="row.field.kind === 'choice'"
                :model-value="choiceIndex(row.field)"
                :options="choiceOptions(row.field)"
                :aria-label="row.field.title"
                :invalid="messages(row.field).length ? 'error' : undefined"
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
                @update:model-value="(text: string | number) => setText(row.field, text)"
              />
              <Input
                v-else
                :id="`field-${row.field.pointer}`"
                :model-value="textOf(row.field)"
                :inputmode="row.field.kind === 'integer' || row.field.kind === 'number' ? 'decimal' : undefined"
                :placeholder="row.field.default !== undefined ? String(row.field.default) : undefined"
                :aria-label="row.field.title"
                :invalid="messages(row.field).length ? 'error' : undefined"
                class="h-8 text-sm"
                @update:model-value="(text: string | number) => setText(row.field, text)"
              />
            </div>
            <IconButton v-if="isItem(row)" :label="`Remove ${row.field.title}`" @click="emit('set', row.field.pointer, undefined)"><X class="size-3.5" /></IconButton>
          </div>
          <p v-if="row.field.description && !isItem(row)" class="text-xs text-muted-foreground">{{ row.field.description }}</p>
          <p v-for="(entry, index) in messages(row.field)" :key="index" class="text-xs" :class="entry.severity === 'warning' ? 'text-amber-700 dark:text-amber-300' : 'text-destructive'">
            {{ entry.message }} <span class="font-mono text-[11px] opacity-70">{{ row.field.pointer || '/' }}</span>
          </p>
        </div>
      </div>
    </div>
    <Button v-if="expertCount" variant="ghost" size="sm" :aria-expanded="expert" @click="expert = !expert">
      {{ expert ? 'Hide expert parameters' : `Show ${expertCount} expert ${expertCount === 1 ? 'parameter' : 'parameters'}` }}
    </Button>
  </div>
</template>
