// Tools that build the workflow open in the Studio, for "Build with the assistant". They are
// offered only while the Studio is open. A change is checked by the Studio before it is offered,
// shown to the person in plain words while approvals are on, and applied; nothing is ever saved here.
import { jsonSchema, tool, type JSONSchema7, type ToolSet } from 'ai'
import { refused } from './untrusted'
import { denied, type ApprovalGate } from './types'

/** One part of the draft as the assistant reads it, with the sentence the Studio shows for it. */
export interface DraftPart {
  words: string
  [field: string]: unknown
}

/** What read_workflow_draft answers: the draft as it is, and what it still needs. */
export interface StudioSummary {
  group: string
  /** The saved name; empty for a workflow not saved yet. */
  saved_name: string
  /** The name the assistant or the person proposed for the first save. */
  name: string
  /** Whether triggers besides Manual, conditions, steps after the tools and limits may change. */
  starts_editable: boolean
  tools_editable: boolean
  triggers: DraftPart[]
  conditions: { mode: 'all' | 'any'; items: DraftPart[] }
  tools: DraftPart[]
  /** The name other steps use for the workflow's own tools; null while it has none. */
  tools_step: string | null
  /** The workflow's inputs and outputs by name, and every wire as "step.port to step.port". */
  workflow_inputs: string[]
  workflow_outputs: string[]
  wires: string[]
  results: { bucket: string; prefix: string } | null
  steps: DraftPart[]
  limits: string
  problems: string[]
}

/** What list_workflow_choices answers: the kinds with their fields and what the group has. */
export interface StudioChoices {
  triggers: Array<{ kind: string; name: string; fields: string }>
  conditions: Array<{ kind: string; name: string; fields: string }>
  steps: Array<{ kind: string; name: string; fields: string }>
  ready_sets: Array<{ key: string; name: string; line: string }>
  limits: Array<{ key: string; label: string; unit: string }>
  buckets: string[] | 'loading' | 'not available'
  workflows: Array<{ workflow_id: string; name: string; latest_version: number }> | 'loading' | 'not available'
  time_zone: string
}

export interface ToolChoice {
  tool_id: string
  version: string
  title: string
  description: string
  inputs: string[]
  outputs: string[]
}

/** What check_workflow_draft answers: the Studio's checks and what the person does next. */
export interface StudioCheck {
  saved_name: string
  unsaved_changes: boolean
  errors: string[]
  warnings: string[]
  /** True when Save version would be offered now: the person may write and no check fails. */
  ready_to_save: boolean
  /** Where its approval by a group admin stands, in words. */
  approval: string
  next_step: string
}

/** A checked change waiting for the person's go; `apply` answers a reason when the draft moved on. */
export interface StudioOffer {
  lines: string[]
  apply: () => string | null
}

export type StudioPart = 'trigger' | 'condition' | 'tool' | 'step' | 'limits' | 'results' | 'name' | 'remove' | 'undo' | 'wire' | 'secret'

/** The small API the Studio lends the assistant while it is open. */
export interface StudioBridge {
  summary: () => StudioSummary
  choices: () => StudioChoices
  findTools: (text: string, cursor?: string) => Promise<{ tools: ToolChoice[]; next_cursor?: string }>
  /** Checks a change; a string says why it cannot be offered. */
  propose: (part: StudioPart, input: Record<string, unknown>) => Promise<StudioOffer | string>
  check: () => StudioCheck
}

/** The card title of each change, in place of the tool's own name. */
const TITLES: Record<StudioPart, string> = {
  trigger: 'Trigger',
  condition: 'Condition',
  tool: 'Tool step',
  step: 'Step',
  limits: 'Limits',
  results: 'Where results go',
  name: 'Name',
  remove: 'Remove a part',
  undo: 'Undo',
  wire: 'Wire',
  secret: 'Secret',
}

function schema<INPUT>(properties: Record<string, unknown>, required: string[] = []) {
  return jsonSchema<INPUT>({ type: 'object', properties, required } as JSONSchema7)
}

const STRING = { type: 'string' } as const
const NUMBER = { type: 'number' } as const
const DAYS = { type: 'array', items: { type: 'string', enum: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] } } as const
const ASK =
  'While approvals are on, the person sees the change in plain words and decides; a declined change is '
  + 'final, so ask what should change instead.'

/** Builds the Studio tool set. A change asks the person while approvals are on; Undo takes it back. */
export function studioTools(bridge: StudioBridge, gate: ApprovalGate): ToolSet {
  async function change(name: string, toolCallId: string, part: StudioPart, input: Record<string, unknown>) {
    const offer = await bridge.propose(part, input)
    if (typeof offer === 'string') return { error: refused(offer) }
    if (gate.enabled()) {
      const approved = await gate.ask({ id: toolCallId, name, input, changes: offer.lines, title: TITLES[part] }, false)
      if (!approved) return denied()
    }
    const stale = offer.apply()
    if (stale) return { error: refused(stale) }
    return { applied: offer.lines, draft: bridge.summary() }
  }

  return {
    read_workflow_draft: tool({
      description:
        'Reads the workflow open in the Studio, unsaved changes included: its triggers, conditions, tool '
        + 'steps, where their results go, the steps after the tools, its limits, its name and what it '
        + 'still needs. Read it before each question and after each change.',
      inputSchema: schema<Record<string, never>>({}),
      execute: () => bridge.summary(),
    }),

    list_workflow_choices: tool({
      description:
        'Lists what a workflow in the Studio can use: the kinds of triggers, conditions and steps with '
        + 'their fields, the ready sets of limits, and the buckets and workflows of the group. Offer only '
        + 'these; never a name that is not listed.',
      inputSchema: schema<Record<string, never>>({}),
      execute: () => bridge.choices(),
    }),

    find_workflow_tools: tool({
      description:
        'Searches the tool catalog of the group for tools to add as steps, such as "quality" or '
        + '"fastq". Answers each tool with its id, version, title and ports. Pass next_cursor as cursor '
        + 'for more.',
      inputSchema: schema<{ text?: string; cursor?: string }>({ text: STRING, cursor: STRING }),
      execute: (input) => bridge.findTools(input.text ?? '', input.cursor),
    }),

    set_workflow_trigger: tool({
      description:
        'Proposes what starts the workflow. Without index or add it takes the place of every trigger; '
        + 'with index it changes that trigger; with add it starts the workflow too. Kinds: manual; '
        + 'data_uploaded (bucket, prefix, pattern); schedule (every day, week or hours, at HH:MM, days '
        + 'for week, hours 1 to 24 for hours, zone); run_finished (workflow_id, status succeeded or '
        + `failed); applet_submission. ${ASK}`,
      inputSchema: schema<{ trigger: Record<string, unknown>; index?: number; add?: boolean }>(
        {
          trigger: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['manual', 'data_uploaded', 'schedule', 'run_finished', 'applet_submission'] },
              bucket: STRING,
              prefix: STRING,
              pattern: STRING,
              every: { type: 'string', enum: ['day', 'week', 'hours'] },
              at: STRING,
              days: DAYS,
              hours: NUMBER,
              zone: STRING,
              workflow_id: STRING,
              status: { type: 'string', enum: ['succeeded', 'failed'] },
            },
            required: ['kind'],
          },
          index: NUMBER,
          add: { type: 'boolean' },
        },
        ['trigger'],
      ),
      execute: (input, { toolCallId }) => change('set_workflow_trigger', toolCallId, 'trigger', input),
    }),

    set_workflow_condition: tool({
      description:
        'Proposes a condition a start must meet; it takes the place of a condition of the same kind. '
        + 'Kinds: time_of_day (from, to as HH:MM, zone); weekdays (days, zone); file (pattern, '
        + 'min_bytes, max_bytes); starts (per hour or day, max); one_at_a_time (max runs at once). '
        + ASK,
      inputSchema: schema<{ condition: Record<string, unknown> }>(
        {
          condition: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['time_of_day', 'weekdays', 'file', 'starts', 'one_at_a_time'] },
              from: STRING,
              to: STRING,
              days: DAYS,
              zone: STRING,
              pattern: STRING,
              min_bytes: NUMBER,
              max_bytes: NUMBER,
              per: { type: 'string', enum: ['hour', 'day'] },
              max: NUMBER,
            },
            required: ['kind'],
          },
        },
        ['condition'],
      ),
      execute: (input, { toolCallId }) => change('set_workflow_condition', toolCallId, 'condition', input),
    }),

    add_workflow_tool: tool({
      description:
        'Proposes a tool of the catalog as a new tool step, with the tool_id and version '
        + 'find_workflow_tools answered. With after (a step id) its inputs take the fitting outputs of '
        + `that step; else each becomes a workflow input. Its outputs become workflow outputs. ${ASK}`,
      inputSchema: schema<{ tool_id: string; version: string; after?: string }>(
        { tool_id: STRING, version: STRING, after: STRING },
        ['tool_id', 'version'],
      ),
      execute: (input, { toolCallId }) => change('add_workflow_tool', toolCallId, 'tool', input),
    }),

    set_workflow_step: tool({
      description:
        'Proposes a step after the tools, or with the name of an existing step a change of it. Kinds: '
        + 'run (workflow_id, output_bucket, output_prefix); approval (message, timeout_hours); copy '
        + '(from_stage, file pattern, dest_bucket, dest_template with {date} and {filename}); dataset '
        + '(from_stage, metadata_path, name_template, description); notify (audience group_admins or '
        + 'group_members, message). from_stage is tools_step of the draft or a run step; when is '
        + `passed, failed or always. ${ASK}`,
      inputSchema: schema<Record<string, unknown>>({
        kind: { type: 'string', enum: ['run', 'approval', 'copy', 'dataset', 'notify'] },
        name: STRING,
        when: { type: 'string', enum: ['passed', 'failed', 'always'] },
        workflow_id: STRING,
        output_bucket: STRING,
        output_prefix: STRING,
        message: STRING,
        timeout_hours: NUMBER,
        from_stage: STRING,
        file: STRING,
        dest_bucket: STRING,
        dest_template: STRING,
        metadata_path: STRING,
        name_template: STRING,
        description: STRING,
        audience: { type: 'string', enum: ['group_admins', 'group_members'] },
      }),
      execute: (input, { toolCallId }) => change('set_workflow_step', toolCallId, 'step', input),
    }),

    set_workflow_limits: tool({
      description:
        'Proposes the limits: a ready set (small, standard or large) and single limits in the units '
        + 'list_workflow_choices names (counts, bytes, milliseconds); null puts one back to the node\'s '
        + `default. ${ASK}`,
      inputSchema: schema<Record<string, unknown>>({
        ready_set: { type: 'string', enum: ['small', 'standard', 'large'] },
        per_hour: NUMBER,
        per_day: NUMBER,
        max_active_firings: NUMBER,
        max_concurrent_workflows: NUMBER,
        max_chain_depth: NUMBER,
        bytes_per_day: NUMBER,
        cpu_cores: NUMBER,
        ram_bytes: NUMBER,
        walltime_ms: NUMBER,
      }),
      execute: (input, { toolCallId }) => change('set_workflow_limits', toolCallId, 'limits', input),
    }),

    set_workflow_results: tool({
      description: `Proposes the bucket and folder the results of the workflow's own tools go to. ${ASK}`,
      inputSchema: schema<{ bucket: string; prefix?: string }>({ bucket: STRING, prefix: STRING }, ['bucket']),
      execute: (input, { toolCallId }) => change('set_workflow_results', toolCallId, 'results', input),
    }),

    set_workflow_name: tool({
      description:
        'Proposes the name, and a description, the workflow is saved under. Ask it last. The person '
        + `saves; Save asks for the name again, filled with this one. ${ASK}`,
      inputSchema: schema<{ name: string; description?: string }>({ name: STRING, description: STRING }, ['name']),
      execute: (input, { toolCallId }) => change('set_workflow_name', toolCallId, 'name', input),
    }),

    remove_workflow_part: tool({
      description:
        'Proposes to remove one part: a trigger by its index, a condition by its kind (and per for '
        + 'starts), a step after the tools by its name, or a tool step by its step name. Use it when the '
        + `person wants no conditions or nothing more after the tools. ${ASK}`,
      inputSchema: schema<{ part: string; index?: number; kind?: string; per?: string; name?: string }>(
        {
          part: { type: 'string', enum: ['trigger', 'condition', 'step', 'tool'] },
          index: NUMBER,
          kind: { type: 'string', enum: ['time_of_day', 'weekdays', 'file', 'starts', 'one_at_a_time'] },
          per: { type: 'string', enum: ['hour', 'day'] },
          name: STRING,
        },
        ['part'],
      ),
      execute: (input, { toolCallId }) => change('remove_workflow_part', toolCallId, 'remove', input),
    }),

    wire_workflow_ports: tool({
      description:
        'Proposes a wire from an output port of a tool step (from_step, from_port) or a workflow input '
        + '(from_input) to an input port of another tool step (to_step, to_port) or a workflow output '
        + '(to_output). The ports are those read_workflow_draft lists for each tool step; a wire into a port '
        + `that has one takes its place, and a wire that closes a loop is refused. ${ASK}`,
      inputSchema: schema<Record<string, string>>({ from_step: STRING, from_port: STRING, from_input: STRING, to_step: STRING, to_port: STRING, to_output: STRING }),
      execute: (input, { toolCallId }) => change('wire_workflow_ports', toolCallId, 'wire', input),
    }),

    bind_workflow_secret: tool({
      description:
        'Proposes which stored secret a run step after the tools reads under a secret name: step (the run '
        + 'step), secret (the name the workflow reads), scope (user, group, realm or node), name (the stored '
        + 'secret) and field for one field of a secret with several; remove true unbinds it. Only the reference '
        + 'is kept, never a value: list_user_secrets and list_group_secrets name the secrets. For one run of the '
        + `workflow's own tools, bind secrets in its launch form instead. ${ASK}`,
      inputSchema: schema<{ step: string; secret: string; scope?: string; name?: string; field?: string; remove?: boolean }>(
        { step: STRING, secret: STRING, scope: { type: 'string', enum: ['user', 'group', 'realm', 'node'] }, name: STRING, field: STRING, remove: { type: 'boolean' } },
        ['step', 'secret'],
      ),
      execute: (input, { toolCallId }) => change('bind_workflow_secret', toolCallId, 'secret', input),
    }),

    check_workflow_draft: tool({
      description:
        'Checks the workflow open in the Studio as Save would: its errors and warnings, whether it has unsaved '
        + 'changes, whether the person can save it now, where its approval by a group admin stands, and the next '
        + 'step. It changes nothing; the person saves, and a group admin approves.',
      inputSchema: schema<Record<string, never>>({}),
      execute: () => bridge.check(),
    }),

    undo_workflow_change: tool({
      description: 'Proposes to take back the last change of the workflow, as the Studio\'s Undo does.',
      inputSchema: schema<Record<string, never>>({}),
      execute: (input, { toolCallId }) => change('undo_workflow_change', toolCallId, 'undo', input),
    }),
  }
}
