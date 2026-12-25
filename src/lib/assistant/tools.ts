// The node's MCP tools, mapped to AI SDK tools. Nothing about the tool surface
// is duplicated here: names, descriptions and schemas all come from the server.
import { dynamicTool, jsonSchema, type JSONSchema7, type Tool, type ToolSet } from 'ai'
import { denied, DENIAL_MESSAGE, UNATTENDED_MESSAGE, type ApprovalGate } from './types'
import { failedWith } from './untrusted'

export interface McpToolAnnotations {
  title?: string
  readOnlyHint?: boolean
  destructiveHint?: boolean
}

export interface McpToolDescriptor {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
  annotations?: McpToolAnnotations
}

/** The transport the tools run over; the real one wraps the MCP SDK client. */
export interface McpToolSource {
  listTools(): Promise<McpToolDescriptor[]>
  callTool(name: string, input: Record<string, unknown>): Promise<unknown>
}

const EMPTY_SCHEMA: JSONSchema7 = { type: 'object', properties: {} }

/** A tool the server did not mark read-only is treated as a write. */
export function isWriteTool(descriptor: McpToolDescriptor): boolean {
  return descriptor.annotations?.readOnlyHint !== true
}

const TAKES_AWAY = /(?:^|_)(?:delete|remove|revoke|purge|cancel)(?:_|$)/

/** A change Auto still asks about: something is lost, or everyone may read it afterwards. */
export function isCritical(descriptor: McpToolDescriptor, input: Record<string, unknown>): boolean {
  if (descriptor.annotations?.destructiveHint === true || TAKES_AWAY.test(descriptor.name)) return true
  const body = input.body && typeof input.body === 'object' ? (input.body as Record<string, unknown>) : {}
  return [input, body].some((part) => part.public === true || part.access === 'public')
}

/** The node's tools without those that change workflows that start by themselves (automation_*). */
export function withoutAutomationWrites(descriptors: McpToolDescriptor[]): McpToolDescriptor[] {
  return descriptors.filter((descriptor) => !(descriptor.name.startsWith('automation_') && isWriteTool(descriptor)))
}

function schemaOf(descriptor: McpToolDescriptor): JSONSchema7 {
  const schema = descriptor.inputSchema
  return schema && typeof schema === 'object' ? (schema as JSONSchema7) : EMPTY_SCHEMA
}

/**
 * Builds the AI SDK tool set for one MCP server. Write tools go through the
 * approval gate as the access mode says; a denial answers the model with the denial
 * result instead of running anything.
 */
export function nodeTools(
  descriptors: McpToolDescriptor[],
  source: McpToolSource,
  gate: ApprovalGate,
): ToolSet {
  const tools: ToolSet = {}
  for (const descriptor of descriptors) {
    const write = isWriteTool(descriptor)
    const destructive = descriptor.annotations?.destructiveHint === true
    tools[descriptor.name] = dynamicTool({
      description: descriptor.description ?? descriptor.annotations?.title ?? descriptor.name,
      inputSchema: jsonSchema(schemaOf(descriptor)),
      async execute(input, { toolCallId }) {
        const args = (input ?? {}) as Record<string, unknown>
        const critical = isCritical(descriptor, args)
        if (write && (gate.enabled() || (critical && gate.guards()))) {
          const approved = await gate.ask({
            id: toolCallId,
            name: descriptor.name,
            input: args,
            ...(destructive ? { destructive } : {}),
          }, critical)
          if (!approved) return denied()
        }
        try {
          return await source.callTool(descriptor.name, args)
        } catch (cause) {
          return thrownResult(cause)
        }
      },
    })
  }
  return tools
}

// A thrown message would reach the model raw, so it becomes a fixed sentence and quoted data.
// A stopped turn still stops: its abort is passed on.
function thrownResult(cause: unknown): { error: string } {
  if (cause instanceof Error && cause.name === 'AbortError') throw cause
  return { error: failedWith(cause) }
}

type CallOptions = Parameters<NonNullable<Tool['execute']>>[1]

function guarded(entry: Tool): Tool {
  const execute = entry.execute
  if (!execute) return entry
  return {
    ...entry,
    execute: async (input: unknown, options: CallOptions) => {
      try {
        return await execute(input, options)
      } catch (cause) {
        return thrownResult(cause)
      }
    },
  } as Tool
}

const isDenial = (output: unknown) => typeof output === 'object' && output !== null && (output as { error?: unknown }).error === DENIAL_MESSAGE

/** The same tools; a call the person declined with words answers with those words, so the model can propose it again. */
export function withNotes(tools: ToolSet, noteOf: (callId: string) => string | undefined, unattended = false): ToolSet {
  return Object.fromEntries(Object.entries(tools).map(([name, entry]) => {
    const execute = entry.execute
    if (!execute) return [name, entry]
    const answered = async (input: unknown, options: CallOptions) => {
      const output: unknown = await execute(input, options)
      if (!isDenial(output)) return output
      if (unattended) return { error: UNATTENDED_MESSAGE }
      return denied(noteOf(options.toolCallId))
    }
    return [name, { ...entry, execute: answered }]
  })) as ToolSet
}

/** One tool set for the model: node tools first, editor tools override by name. */
export function mergeTools(...sets: ToolSet[]): ToolSet {
  const merged = Object.assign({}, ...sets) as ToolSet
  return Object.fromEntries(Object.entries(merged).map(([name, entry]) => [name, guarded(entry)]))
}
