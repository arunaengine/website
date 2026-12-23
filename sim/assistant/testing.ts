// Plays the portal's side of a chat with the scripted example through `handle`: the node's tools over
// MCP and the portal's own cards, which are kept here instead of drawn.
import { toolOutput } from '../../src/lib/assistant/mcpClient'
import { renderTools } from '../../src/lib/assistant/renderTools'
import { DENIAL_MESSAGE, type RenderView } from '../../src/lib/assistant/types'
import { body, call } from '../datasets/testing'
import type { Simulation } from '../node'
import { SCRIPTED_MODEL } from './reply'

export const ORIGIN = 'http://127.0.0.1:5173'
export const COMPLETIONS = '/system/assistant/providers/central/proxy/v1/chat/completions'

export async function rpc(sim: Simulation, token: string, method: string, params: unknown) {
  const response = await sim.handle(new Request(`${ORIGIN}/__sim/nodes/n1/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }))
  return (await response.json()).result
}

interface Options {
  /** How the person decides about every change; approves when left out. */
  approve?: boolean
  history?: unknown[]
  /** What the system prompt says of the open page. */
  page?: Record<string, string>
}

export interface Chat {
  text: string
  calls: string[]
  views: RenderView[]
  errors: string[]
  messages: unknown[]
}

/** Asks one request and answers every tool call until the script has nothing left to do. */
export async function converse(sim: Simulation, token: string, asked: string, { approve = true, history = [], page = {} }: Options = {}): Promise<Chat> {
  const views: RenderView[] = []
  const shows = renderTools({
    keep: (_id, view) => { views.push(view) },
    loadCrate: async (id) => (await body(call(sim, `/metadata/${id}/rocrate?view=raw`, { token }))).raw,
    loadArtifact: async () => { throw new Error('not used') },
    loadHtml: async () => { throw new Error('not used') },
  }) as Record<string, any>
  const listed = (await rpc(sim, token, 'tools/list', {})).tools as Array<{ name: string; annotations: { readOnlyHint: boolean } }>
  const writes = new Set(listed.filter((tool) => !tool.annotations.readOnlyHint).map((tool) => tool.name))
  const tools = [...listed.map((tool) => tool.name), ...Object.keys(shows)].map((name) => ({ type: 'function', function: { name } }))
  const system = Object.entries({ route: '/app', ...page }).map(([name, value]) => `${name}: ${JSON.stringify(value)}`).join('\n')
  const messages: any[] = [{ role: 'system', content: system }, ...history, { role: 'user', content: asked }]
  const [calls, texts, errors]: string[][] = [[], [], []]
  for (let step = 0; step < 16; step++) {
    const answer = await body(call(sim, COMPLETIONS, { token, method: 'POST', body: JSON.stringify({ model: SCRIPTED_MODEL, messages, tools, stream: false }) }))
    const message = answer.choices[0].message
    if (message.content) texts!.push(message.content)
    messages.push({ role: 'assistant', content: message.content, ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}) })
    if (!message.tool_calls) break
    for (const entry of message.tool_calls) {
      const { name } = entry.function
      const input = JSON.parse(entry.function.arguments)
      calls!.push(name)
      const output = writes.has(name) && !approve ? { error: DENIAL_MESSAGE }
        : shows[name] ? await shows[name].execute(input, { toolCallId: entry.id, messages: [] })
          : toolOutput(await rpc(sim, token, 'tools/call', { name, arguments: input }))
      if (typeof (output as { error?: unknown })?.error === 'string') errors!.push(`${name}: ${(output as { error: string }).error}`)
      messages.push({ role: 'tool', tool_call_id: entry.id, content: JSON.stringify(output) })
    }
  }
  return { text: texts!.join('\n\n'), calls: calls!, views, errors: errors!, messages: messages.slice(1) }
}

export const only = <K extends RenderView['kind']>(views: RenderView[], kind: K) => views.find((view) => view.kind === kind) as Extract<RenderView, { kind: K }>
