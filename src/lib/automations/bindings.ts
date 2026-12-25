// Where each input of a step gets its value, read from and written to the step's `values_json`: asked
// when a person starts it, a fixed value, a key of the trigger event, or an output of an earlier step.
import type { AutomationStage, AutomationTrigger } from '@/lib/api/automations'
import type { ModelInput } from '@/lib/workflows/composedModel'
import { buildForm, isOutputPathField, type FormField, type Schema } from '@/lib/workflows/schemaForm'
import { EVENT_KEYS } from './starting'

export type Source = 'unset' | 'ask' | 'value' | 'trigger' | 'stage'

export interface Binding {
  source: Source
  /** The trigger key, asked or from the event. */
  key?: string
  stage?: string
  output?: string
  value?: unknown
}

/** The keys the triggers put into their events, as `{{trigger.<key>}}` names them. */
export function eventKeys(triggers: readonly AutomationTrigger[]): string[] {
  return [...new Set(triggers.flatMap((trigger) => EVENT_KEYS[trigger.kind] ?? []))]
}

/** How a value of `values_json` binds its input; a key no trigger sends is asked when started. */
export function bindingOf(value: unknown, events: readonly string[]): Binding {
  if (value === undefined) return { source: 'unset' }
  if (typeof value === 'string') {
    const trigger = /^\{\{trigger\.(\w+)\}\}$/.exec(value)
    if (trigger) return { source: events.includes(trigger[1]!) ? 'trigger' : 'ask', key: trigger[1] }
    const stage = /^\{\{stages\.([\w-]+)\.([\w.-]+)\}\}$/.exec(value)
    if (stage) {
      const field = stage[2]!
      if (field.startsWith('output.')) {
        const name = field.slice(7)
        return { source: 'stage', stage: stage[1], output: specialOutput(name) || name.startsWith('output.') ? field : name }
      }
      return { source: 'stage', stage: stage[1], output: field }
    }
  }
  return { source: 'value', value }
}

const specialOutput = (name: string) => ['first_output', 'run_id', 'dataset_id'].includes(name)

/** The value a binding writes into `values_json`; undefined leaves the input out. */
export function bindingValue(binding: Binding): unknown {
  switch (binding.source) {
    case 'ask':
    case 'trigger':
      return `{{trigger.${(binding.key ?? '').replace(/\W/g, '_')}}}`
    case 'stage': {
      const name = binding.output ?? ''
      return `{{stages.${binding.stage ?? ''}.${specialOutput(name) || name.startsWith('output.') ? name : 'output.' + name}}}`
    }
    case 'value':
      return binding.value
    default:
      return undefined
  }
}

/** The JSON object of `values_json`, or null when it is not one. */
export function readValues(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** The JSON object `text` with its key `from` named `to`; the same text when it has no such key. */
export function renameInput(text: string, from: string, to: string): string {
  const values = readValues(text)
  if (!values || !Object.prototype.hasOwnProperty.call(values, from)) return text
  const entries = Object.entries(values).filter(([key]) => key !== to).map(([key, value]) => [key === from ? to : key, value])
  return JSON.stringify(Object.fromEntries(entries))
}

/** The fixed files of a step without those of inputs that got another value. */
export function keptPins(pins: string | undefined, before: string, after: string): string | undefined {
  const fixed = readValues(pins ?? '')
  if (!pins || !fixed) return pins
  const [old, next] = [readValues(before) ?? {}, readValues(after) ?? {}]
  const kept = Object.entries(fixed).filter(([name]) => JSON.stringify(old[name]) === JSON.stringify(next[name]))
  return kept.length ? JSON.stringify(Object.fromEntries(kept)) : undefined
}

/**
 * The top-level inputs of a run step's workflow that its values leave open, required ones first. The
 * output folder is left out, as the step's results location sets it; hidden settings unless required.
 */
export function openInputs(schema: Schema, valuesJson: string): FormField[] {
  const values = readValues(valuesJson)
  if (!values) return []
  const empty = (value: unknown) => value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)
  const open = buildForm(schema).children.filter((field) => field.kind !== 'object' && !isOutputPathField(field) && (!field.hidden || field.required) && empty(values[field.name]))
  return [...open.filter((field) => field.required), ...open.filter((field) => !field.required)]
}

/** The trigger keys each run step's values name, once per step. */
export function askedKeys(stages: readonly AutomationStage[]): Array<{ key: string; stage: string }> {
  return stages.flatMap((stage) => {
    if (stage.kind !== 'run') return []
    const keys = Object.values(readValues(stage.values_json ?? '{}') ?? {}).flatMap((value) => {
      const key = typeof value === 'string' ? /^\{\{trigger\.(\w+)\}\}$/.exec(value)?.[1] : undefined
      return key ? [key] : []
    })
    return [...new Set(keys)].map((key) => ({ key, stage: stage.name }))
  })
}

/** Which run steps ask a workflow input when started: the input's name as the trigger key of a value. */
export function askedInputs(stages: readonly AutomationStage[], inputs: readonly string[]): Array<{ input: string; stage: string }> {
  const keys = new Map(inputs.map((name) => [name.replace(/\W/g, '_'), name]))
  return askedKeys(stages).flatMap(({ key, stage }) => {
    const input = keys.get(key)
    return input ? [{ input, stage }] : []
  })
}

/** `values_json` with one input asked when started under a trigger key; the other values stay. */
export function askInput(valuesJson: string, input: string, key: string): string | null {
  const values = readValues(valuesJson)
  return values ? JSON.stringify({ ...values, [input]: bindingValue({ source: 'ask', key }) }) : null
}

/** The JSON Schema of a workflow's own inputs, so its step reads them as it reads any workflow. */
export function inputsSchema(inputs: readonly ModelInput[]): Schema {
  const typeOf = (input: ModelInput): Schema => {
    const one: Schema = input.type === 'file' ? { type: 'string', format: 'file-path' }
      : input.type === 'directory' ? { type: 'string', format: 'directory-path' }
      : ['string', 'integer', 'number', 'boolean'].includes(input.type) ? { type: input.type } : {}
    return input.list ? { type: 'array', items: one } : one
  }
  const properties = Object.fromEntries(inputs.map((input) => [input.name, {
    ...typeOf(input),
    ...(input.description ? { description: input.description } : {}),
    ...(input.default !== undefined ? { default: input.default } : {}),
  }]))
  return { type: 'object', required: inputs.filter((input) => input.required).map((input) => input.name), properties }
}
