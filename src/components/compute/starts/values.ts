// The values a start by hand takes and was given, labeled as the launch page labels them: by the
// title of the input each fills, or by that input's name read plainly when its schema gives none.
import { ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import type { AutomationRun, AutomationSpec } from '@/lib/api/automations'
import { getWorkflowSchema } from '@/lib/api/workflows'
import { startFields, type StartField } from '@/lib/automations/starting'
import { buildForm, formFields, joinPointer, plainName, type FormField } from '@/lib/workflows/schemaForm'

/** Schemas per `<workflow>@<version>`; null when one could not be read. */
export type Schemas = Map<string, Record<string, unknown> | null>

export function useValueSchemas() {
  const schemas = ref<Schemas>(new Map())

  // The workflows of the steps are read where the catalog is, as the run page names them.
  async function read(spec: Pick<AutomationSpec, 'triggers' | 'stages'>, epoch = sessionEpoch.value) {
    const wanted = [...new Set(startFields(spec).map((field) => `${field.workflowId}@${field.version}`))].filter((key) => !schemas.value.has(key))
    await Promise.all(wanted.map(async (key) => {
      const [workflow, version] = key.split('@') as [string, string]
      try {
        const schema = await getWorkflowSchema(workflow, version, await nodeClientReady(null, epoch))
        if (epoch === sessionEpoch.value) schemas.value.set(key, schema)
      } catch {
        if (epoch === sessionEpoch.value) schemas.value.set(key, null)
      }
    }))
  }

  return { schemas, read }
}

/** The form field of the input a start value fills, through `$defs`, `allOf` and nullable unions; null when unknown. */
export function valueField(field: StartField, schemas: ReadonlyMap<string, Record<string, unknown> | null>): FormField | null {
  const schema = schemas.get(`${field.workflowId}@${field.version}`)
  if (!schema || field.part) return null
  try {
    return formFields(buildForm(schema)).find((entry) => entry.pointer === joinPointer('', field.input)) ?? null
  } catch {
    return null
  }
}

export function valueInput(field: StartField, schemas: Schemas): { title: string; hint: string; type: string } {
  const found = valueField(field, schemas)
  // The form reads a title that only repeats the input's name as the name would, as on the launch page.
  const title = found?.title ?? plainName(field.part ? field.key : field.input)
  return { title, hint: found?.description ?? '', type: typeof found?.schema.type === 'string' ? found.schema.type : '' }
}

/** What a start by hand was given, in the order of the steps; a value no step names keeps its key, read plainly. */
export function givenValues(run: AutomationRun, spec: Pick<AutomationSpec, 'triggers' | 'stages'> | null, schemas: Schemas) {
  const event = run.trigger_event
  if (event?.kind !== 'manual' || !event.values) return []
  const fields = spec ? startFields(spec) : []
  const keys = [...fields.map((field) => field.key).filter((key) => key in event.values), ...Object.keys(event.values).filter((key) => !fields.some((field) => field.key === key))]
  return keys.flatMap((key) => {
    const raw = event.values[key]
    if (raw === null || raw === undefined || raw === '') return []
    const field = fields.find((entry) => entry.key === key)
    return [{ key, label: field ? valueInput(field, schemas).title : plainName(key), value: typeof raw === 'string' ? raw : JSON.stringify(raw) }]
  })
}
