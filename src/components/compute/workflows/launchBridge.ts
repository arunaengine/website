// The launch page's side of the assistant: what it reads of the form and how a checked patch reaches
// it. A patch is bound to the workflow, version and session it was made for; settings only, never data.
import type { WorkflowSecretBinding } from '@/lib/api/workflows'
import type { LaunchPatch, LaunchSummary, WorkflowLaunchBridge } from '@/lib/assistant/workflowLaunchTools'
import { isOutputPathField, leafFields, valueAt, wholeNumber, type FormField } from '@/lib/workflows/schemaForm'

/** What the bridge needs of the launch page. */
export interface LaunchSource {
  state: () => 'loading' | 'ready' | 'error'
  workflow: () => { workflow_id: string; name: string; group: string }
  version: () => string
  versions: () => string[]
  form: () => FormField | null
  values: () => Record<string, unknown>
  setField: (pointer: string, value: unknown) => void
  output: () => { bucket: string; prefix: string; nodeId: string | null }
  chooseOutput: (next: { bucket: string; prefix: string; nodeId: string | null }) => void
  secrets: () => Array<{ name: string; binding: WorkflowSecretBinding | null }>
  setSecrets: (rows: Array<{ name: string; binding: WorkflowSecretBinding | null }>) => void
  issues: () => string[]
  /** The node that holds a bucket of the group, or why the person cannot use it. */
  bucketNode: (bucket: string) => Promise<{ node: string | null } | string>
  /** The session, workflow and version a patch belongs to. */
  scope: () => string
}

const DATA_KINDS = new Set(['file', 'directory', 'path', 'pattern', 'sample-sheet'])
const SECRET_NAME = /^[A-Za-z0-9_.-]{1,128}$/
const SCOPES = ['user', 'group', 'realm', 'node']
const shown = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))

/** Whether a field is one the person picks data for, not a setting. */
const dataInput = (field: FormField) => DATA_KINDS.has(field.kind) && !isOutputPathField(field)

/** The value a field takes, or why it does not fit. */
function fitted(field: FormField, value: unknown): { value: unknown } | string {
  if (value === null && field.nullable) return { value: null }
  if (field.kind === 'choice') return (field.choices ?? []).some((choice) => JSON.stringify(choice) === JSON.stringify(value)) ? { value } : `${field.title} is one of ${(field.choices ?? []).map(shown).join(', ')}.`
  if (field.kind === 'boolean') return typeof value === 'boolean' ? { value } : `${field.title} is true or false.`
  if (field.kind === 'integer') return typeof value === 'number' && wholeNumber(String(value)) ? { value } : `${field.title} is a whole number.`
  if (field.kind === 'number') return typeof value === 'number' && Number.isFinite(value) ? { value } : `${field.title} is a number.`
  if (field.kind === 'string' || isOutputPathField(field)) return typeof value === 'string' ? { value } : `${field.title} is a text.`
  if (field.kind === 'any') return ['string', 'number', 'boolean'].includes(typeof value) ? { value } : `${field.title} takes a text, a number or true or false.`
  return `${field.title} cannot be set here.`
}

export function launchBridge(source: LaunchSource): WorkflowLaunchBridge {
  function summary(): LaunchSummary {
    const form = source.form()
    const output = source.output()
    return {
      state: source.state(),
      workflow: { ...source.workflow(), version: source.version(), versions: source.versions() },
      fields: form ? leafFields(form).filter((field) => field.pointer && !field.hidden).map((field) => ({
        pointer: field.pointer,
        title: field.title,
        kind: field.kind,
        required: field.required,
        value: valueAt(source.values(), field.pointer) ?? null,
        ...(field.choices ? { choices: field.choices } : {}),
        data_input: dataInput(field),
      })) : [],
      output: { bucket: output.bucket, folder: output.prefix, node: output.nodeId },
      secrets: source.secrets().filter((row) => row.name.trim()).map((row) => ({ secret: row.name.trim(), binding: row.binding })),
      issues: source.issues(),
    }
  }

  async function prepare(patch: LaunchPatch) {
    if (source.state() !== 'ready') return 'The launch form is still loading or could not be read.'
    const form = source.form()
    if (!form) return 'The launch form is still loading.'
    const start = source.scope()
    const lines: string[] = []
    const steps: Array<() => void> = []
    const fields = leafFields(form)
    for (const [pointer, raw] of Object.entries(patch.values ?? {})) {
      const field = fields.find((entry) => entry.pointer === pointer)
      if (!field) return `The form has no field ${pointer}. Read the form again.`
      if (dataInput(field)) return `${field.title} is a data input: the person picks its files in the form.`
      const value = fitted(field, raw)
      if (typeof value === 'string') return value
      lines.push(`${field.title}: ${shown(value.value)}`)
      steps.push(() => source.setField(pointer, value.value))
    }
    if (patch.output) {
      const bucket = patch.output.bucket.trim()
      const node = await source.bucketNode(bucket)
      if (typeof node === 'string') return node
      const parts = (patch.output.folder ?? '').split('/').map((part) => part.trim()).filter(Boolean)
      const prefix = parts.length ? `${parts.join('/')}/` : 'results/'
      lines.push(`Results go to: ${bucket}/${prefix}`)
      steps.push(() => source.chooseOutput({ bucket, prefix, nodeId: node.node }))
    }
    if (patch.secrets?.length) {
      const rows = [...source.secrets()]
      for (const entry of patch.secrets) {
        if ('value' in entry) return 'A secret value is never put into a launch form; bind a stored secret by its name.'
        const field = entry.field?.trim()
        if (!SECRET_NAME.test(entry.secret ?? '') || !SCOPES.includes(entry.scope) || !SECRET_NAME.test(entry.name ?? '') || (field && !SECRET_NAME.test(field))) {
          return 'Each secret takes the secret name, the scope (user, group, realm or node) and the name of a stored secret.'
        }
        const binding: WorkflowSecretBinding = { scope: entry.scope, name: entry.name, ...(field ? { field } : {}) }
        const index = rows.findIndex((row) => row.name.trim() === entry.secret)
        if (index >= 0) rows[index] = { name: entry.secret, binding }
        else rows.push({ name: entry.secret, binding })
        lines.push(`Secret ${entry.secret}: the ${entry.scope} secret ${entry.name}${field ? `, field ${field}` : ''}`)
      }
      steps.push(() => source.setSecrets(rows))
    }
    if (!lines.length) return 'Give values, an output or secrets.'
    return {
      lines,
      apply: () => {
        if (source.scope() !== start) return 'The workflow, its version or the session changed while the person decided. Nothing was filled in.'
        for (const step of steps) step()
        return null
      },
    }
  }

  return { summary, prepare }
}
