<script setup lang="ts">
// The inputs of the workflow a step runs, each with where its value comes from: asked when someone
// starts it, a fixed value, the trigger event, or an earlier step. It writes the step's values_json
// and keeps every key it does not show, so the raw JSON below it never loses anything.
import { computed } from 'vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Switch from '@/components/ui/Switch.vue'
import Textarea from '@/components/ui/Textarea.vue'
import { bindingOf, bindingValue, readValues, type Binding, type Source } from '@/lib/automations/bindings'
import { readFieldText, type FormField } from '@/lib/workflows/schemaForm'

const props = defineProps<{
  valuesJson: string
  /** The workflow's top-level inputs; null while they are not known. */
  fields: FormField[] | null
  /** Why the inputs are not known, or that they are being read. */
  note?: string
  /** Keys the triggers put into their events. */
  events: string[]
  /** Earlier steps whose outputs may be handed over. */
  stages: string[]
}>()
const emit = defineEmits<{ (e: 'update:valuesJson', value: string): void }>()

const values = computed(() => readValues(props.valuesJson))
const required = computed(() => props.fields?.filter((field) => field.required) ?? [])
const optional = computed(() => props.fields?.filter((field) => !field.required) ?? [])
const known = computed(() => new Set(props.fields?.map((field) => field.name) ?? []))
const others = computed(() => Object.keys(values.value ?? {}).filter((key) => !known.value.has(key)))

const SOURCES = computed(() => [
  { value: 'unset', label: 'Not set' },
  { value: 'ask', label: 'Ask when started' },
  { value: 'value', label: 'Value' },
  ...(props.events.length ? [{ value: 'trigger', label: 'From trigger event' }] : []),
  ...(props.stages.length ? [{ value: 'stage', label: 'From earlier step' }] : []),
])
const options = (list: readonly string[]) => list.map((entry) => ({ value: entry, label: entry }))

const bindingFor = (field: FormField) => bindingOf(values.value?.[field.name], props.events)
function write(field: FormField, binding: Binding) {
  if (!values.value) return
  const next = { ...values.value }
  const value = bindingValue(binding)
  if (value === undefined) delete next[field.name]
  else next[field.name] = value
  emit('update:valuesJson', Object.keys(next).length ? JSON.stringify(next, null, 2) : '{}')
}
function setSource(field: FormField, source: string) {
  const key = field.name.replace(/\W/g, '_')
  const start: Record<Source, Binding> = {
    unset: { source: 'unset' },
    ask: { source: 'ask', key },
    value: { source: 'value', value: field.default ?? (field.kind === 'boolean' ? false : '') },
    trigger: { source: 'trigger', key: props.events[0] },
    stage: { source: 'stage', stage: props.stages[0], output: field.name },
  }
  write(field, start[source as Source] ?? start.unset)
}

const isText = (field: FormField) => !['boolean', 'choice', 'any', 'object', 'array'].includes(field.kind)
const textOf = (value: unknown) => (value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value))
function setText(field: FormField, text: string) {
  write(field, { source: 'value', value: readFieldText(field.kind, text) ?? '' })
}
function setJson(field: FormField, text: string) {
  let value: unknown = text
  try {
    value = JSON.parse(text)
  } catch {
    // Kept as text until it reads as JSON; the node's check names it.
  }
  write(field, { source: 'value', value })
}
const choiceOptions = (field: FormField) => (field.choices ?? []).map((choice, index) => ({ value: String(index), label: String(choice) }))
const choiceIndex = (field: FormField, value: unknown) => {
  const index = (field.choices ?? []).findIndex((choice) => choice === value)
  return index < 0 ? '' : String(index)
}
const anyOptionalSet = computed(() => optional.value.some((field) => values.value?.[field.name] !== undefined))
</script>

<template>
  <div class="space-y-3" data-stage-inputs>
    <p v-if="note" class="text-xs text-muted-foreground">{{ note }}</p>
    <Notice v-else-if="!values" tone="warning">The raw JSON below is not valid, or not in braces. Fix it to use the inputs here.</Notice>
    <template v-else-if="fields">
      <p v-if="!fields.length" class="text-xs text-muted-foreground">This workflow takes no inputs.</p>
      <template v-for="group in [{ list: required, folded: false }, { list: optional, folded: true }]" :key="String(group.folded)">
        <component :is="group.folded ? 'details' : 'div'" v-if="group.list.length" :open="group.folded ? anyOptionalSet : undefined" class="space-y-2">
          <summary v-if="group.folded" class="cursor-pointer text-xs font-medium text-foreground">{{ group.list.length }} optional {{ group.list.length === 1 ? 'input' : 'inputs' }}</summary>
          <div v-for="field in group.list" :key="field.name" class="grid gap-x-3 gap-y-1 pt-2 sm:grid-cols-[12rem_11rem_minmax(0,1fr)] sm:items-start" :data-input="field.name">
            <span class="pt-1.5 text-xs text-foreground">
              {{ field.title }}
              <span class="block text-[11px] text-muted-foreground">{{ field.required ? 'Required' : 'Optional' }}</span>
            </span>
            <Select :model-value="bindingFor(field).source" :options="SOURCES" :aria-label="`Source of ${field.title}`" class="h-8 text-xs" @update:model-value="(source: string) => setSource(field, source)" />
            <div class="min-w-0 space-y-1 text-xs">
              <template v-if="bindingFor(field).source === 'ask'">
                <Input :model-value="bindingFor(field).key ?? ''" class="h-8 font-mono text-xs" :aria-label="`Prompt key of ${field.title}`" @update:model-value="(key: string | number) => write(field, { source: 'ask', key: String(key) })" />
                <span class="block text-muted-foreground">Asked as {{ bindingFor(field).key }} when someone starts it.</span>
              </template>
              <Select
                v-else-if="bindingFor(field).source === 'trigger'"
                :model-value="bindingFor(field).key ?? ''"
                :options="options(events)"
                :aria-label="`Trigger key of ${field.title}`"
                class="h-8 text-xs"
                @update:model-value="(key: string) => write(field, { source: 'trigger', key })"
              />
              <div v-else-if="bindingFor(field).source === 'stage'" class="flex flex-wrap gap-2">
                <Select :model-value="bindingFor(field).stage ?? ''" :options="options(stages)" :aria-label="`Step of ${field.title}`" class="h-8 w-40 text-xs" @update:model-value="(stage: string) => write(field, { ...bindingFor(field), stage })" />
                <Input :model-value="bindingFor(field).output ?? ''" placeholder="Output name" class="h-8 min-w-0 flex-1 font-mono text-xs" :aria-label="`Output of ${field.title}`" @update:model-value="(output: string | number) => write(field, { ...bindingFor(field), output: String(output) })" />
              </div>
              <template v-else-if="bindingFor(field).source === 'value'">
                <span v-if="field.kind === 'boolean'" class="flex items-center gap-2 pt-1.5">
                  <Switch :checked="bindingFor(field).value === true" :aria-label="field.title" @update:checked="(on: boolean) => write(field, { source: 'value', value: on })" />
                  {{ bindingFor(field).value === true ? 'On' : 'Off' }}
                </span>
                <Select
                  v-else-if="field.kind === 'choice'"
                  :model-value="choiceIndex(field, bindingFor(field).value)"
                  :options="choiceOptions(field)"
                  :aria-label="field.title"
                  placeholder="Choose"
                  class="h-8 text-xs"
                  @update:model-value="(index: string) => write(field, { source: 'value', value: field.choices?.[Number(index)] })"
                />
                <Input
                  v-else-if="isText(field)"
                  :model-value="textOf(bindingFor(field).value)"
                  :inputmode="field.kind === 'integer' || field.kind === 'number' ? 'decimal' : undefined"
                  :aria-label="field.title"
                  class="h-8 text-xs"
                  @update:model-value="(text: string | number) => setText(field, String(text))"
                />
                <Textarea v-else :model-value="textOf(bindingFor(field).value)" class="min-h-16 font-mono text-xs" :aria-label="field.title" @update:model-value="(text: string) => setJson(field, text)" />
              </template>
              <span v-else class="block pt-1.5 text-muted-foreground">{{ field.default !== undefined ? `The workflow default: ${textOf(field.default)}` : 'Left out.' }}</span>
              <span v-if="field.description" class="block text-muted-foreground">{{ field.description }}</span>
            </div>
          </div>
        </component>
      </template>
      <p v-if="others.length" class="text-xs text-muted-foreground" data-other-values>
        Also set in the raw JSON and kept as they are: <span class="font-mono">{{ others.join(', ') }}</span>.
      </p>
    </template>
  </div>
</template>
