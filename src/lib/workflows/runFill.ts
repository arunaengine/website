// Fills the launch form from an earlier run: its values where this version has the same field,
// its pinned inputs exactly as the run had them, and the names of what fits nowhere.
import type { PinnedInput } from '@/lib/api/workflows'
import { fieldKind, formFields, isOutputPathField, joinPointer, plainName, setValue, type FieldKind, type FormField } from './schemaForm'

const PATH_KINDS: ReadonlySet<FieldKind> = new Set(['file', 'directory', 'path', 'pattern', 'sample-sheet'])

/** Whether a field takes data from a bucket: a path, or a list of paths; an output folder never does. */
export function takesData(field: FormField): boolean {
  if (isOutputPathField(field)) return false
  if (PATH_KINDS.has(field.kind)) return true
  return field.kind === 'array' && field.items !== undefined && PATH_KINDS.has(fieldKind(field.items))
}

/** Whether a top-level field shows under Inputs: data to pick, or any value the run needs. */
export function inInputs(field: FormField): boolean {
  return takesData(field) || field.required
}

export interface RunFill {
  values: Record<string, unknown>
  bindings: Record<string, PinnedInput | PinnedInput[]>
  /** Titles of settings that changed from the defaults. */
  kept: string[]
  /** Names of the run's settings this version does not have. */
  lost: string[]
  /** Addresses of the run's inputs no field of this version takes. */
  left: string[]
}

const address = (pin: PinnedInput) => `s3://${pin.bucket}/${pin.key}`

/**
 * Lays an earlier run over the defaults. `withInputs` false carries settings only, which is what
 * "Use the settings of an earlier run" asks for; Run again carries the inputs as well.
 */
export function fillFromRun(
  form: FormField,
  defaults: Record<string, unknown>,
  run: { values?: Record<string, unknown> | null; inputs?: Record<string, PinnedInput | PinnedInput[]> | null },
  withInputs: boolean,
): RunFill {
  const top = new Map(form.children.map((field) => [field.name, field]))
  const pointers = new Map(formFields(form).map((field) => [field.pointer, field]))
  let values: unknown = { ...defaults }
  const kept: string[] = []
  const lost: string[] = []
  for (const [name, value] of Object.entries(run.values ?? {})) {
    const field = top.get(name)
    if (!field) {
      lost.push(plainName(name))
      continue
    }
    if (takesData(field) && !withInputs) continue
    if (Array.isArray(field.choices) && value !== undefined && !field.choices.some((choice) => choice === value)) {
      lost.push(field.title)
      continue
    }
    values = setValue(values, field.pointer, value)
    if (!takesData(field) && JSON.stringify(value) !== JSON.stringify(defaults[name])) kept.push(field.title)
  }
  const bindings: Record<string, PinnedInput | PinnedInput[]> = {}
  const left: string[] = []
  if (withInputs) {
    for (const [key, pins] of Object.entries(run.inputs ?? {})) {
      // The portal names an input by its pointer; a bare field name means the top-level field.
      const pointer = key.startsWith('/') ? key : joinPointer('', key)
      const field = pointers.get(pointer)
      if (field && takesData(field)) bindings[pointer] = pins
      else left.push(...(Array.isArray(pins) ? pins : [pins]).map(address))
    }
  }
  return { values: values as Record<string, unknown>, bindings, kept, lost, left }
}

/**
 * The version a launch opens: the one asked for in the address, else the version the run to fill
 * from used while it exists, else the newest. `runGone` says the run's version no longer exists.
 */
export function launchVersion(asked: string, runVersion: string | null, latest: string | null, known: (version: string) => boolean): { version: string | null; runGone: boolean } {
  if (asked && known(asked)) return { version: asked, runGone: false }
  if (runVersion && known(runVersion)) return { version: runVersion, runGone: false }
  return { version: latest, runGone: Boolean(runVersion) && !asked }
}
