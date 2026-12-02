// Tools that act on the launch form of a workflow while it is open: read what it needs and fill its
// settings, where results go and the stored secrets it reads. Changes ask the approval gate while it is
// on; the person picks the data inputs and presses Run. Nothing starts here.
import { jsonSchema, tool, type JSONSchema7, type ToolSet } from 'ai'
import { refused } from './untrusted'
import { denied, type ApprovalGate } from './types'

/** One stored secret a workflow secret name reads; only the reference, never a value. */
export interface LaunchSecret {
  secret: string
  scope: 'user' | 'group' | 'realm' | 'node'
  name: string
  field?: string
}

/** What read_workflow_launch answers. */
export interface LaunchSummary {
  state: 'loading' | 'ready' | 'error'
  workflow: { workflow_id: string; name: string; version: string; versions: string[]; group: string }
  /** Every field of the form: its pointer, title, kind, whether it is needed, its value and its choices. */
  fields: Array<{ pointer: string; title: string; kind: string; required: boolean; value: unknown; choices?: unknown[]; data_input: boolean }>
  output: { bucket: string; folder: string; node: string | null }
  secrets: Array<{ secret: string; binding: { scope: string; name: string; field?: string } | null }>
  /** What keeps Run off now, in the words of the form. */
  issues: string[]
}

export interface LaunchPatch {
  values?: Record<string, unknown>
  output?: { bucket: string; folder?: string }
  secrets?: LaunchSecret[]
}

/** The small API the launch page lends the assistant while it is open. */
export interface WorkflowLaunchBridge {
  summary: () => LaunchSummary
  /** Checks a patch and the lines it changes; a string says why it cannot be applied. */
  prepare: (patch: LaunchPatch) => Promise<{ lines: string[]; apply: () => string | null } | string>
}

function schema<INPUT>(properties: Record<string, unknown>, required: string[] = []) {
  return jsonSchema<INPUT>({ type: 'object', properties, required } as JSONSchema7)
}

const STRING = { type: 'string' } as const

export function workflowLaunchTools(bridge: WorkflowLaunchBridge, gate: ApprovalGate): ToolSet {
  return {
    read_workflow_launch: tool({
      description:
        'Reads the open launch form of a workflow: the workflow, its version and group, every field with its '
        + 'pointer, kind, value and choices (data_input marks the files the person picks), where results go, '
        + 'the secret names with the stored secrets bound to them, and what keeps Run off.',
      inputSchema: schema<Record<string, never>>({}),
      execute: () => bridge.summary(),
    }),

    set_workflow_launch_values: tool({
      description:
        'Fills the open launch form: values by field pointer (settings only; the person picks the data '
        + 'inputs), output with the bucket and folder for the results, and secrets that bind a workflow '
        + 'secret name to a stored secret by scope, name and field. Never a secret value. The person checks the '
        + 'form and presses Run; this never starts a run.',
      inputSchema: schema<LaunchPatch>({
        values: { type: 'object' },
        output: { type: 'object', properties: { bucket: STRING, folder: STRING }, required: ['bucket'] },
        secrets: {
          type: 'array',
          items: {
            type: 'object',
            properties: { secret: STRING, scope: { type: 'string', enum: ['user', 'group', 'realm', 'node'] }, name: STRING, field: STRING },
            required: ['secret', 'scope', 'name'],
          },
        },
      }),
      execute: async (input, { toolCallId }) => {
        const offer = await bridge.prepare(input)
        if (typeof offer === 'string') return { error: refused(offer) }
        if (gate.enabled()) {
          const approved = await gate.ask({ id: toolCallId, name: 'set_workflow_launch_values', input, changes: offer.lines, title: 'Launch form' }, false)
          if (!approved) return denied()
        }
        const stale = offer.apply()
        return stale ? { error: refused(stale) } : { applied: offer.lines, form: bridge.summary() }
      },
    }),
  }
}
