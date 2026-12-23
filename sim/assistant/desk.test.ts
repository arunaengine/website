// Plays the Desk with the scripted example: each request goes through the proxy's completion as the
// portal sends it, and the Desk's real tools answer over a Desk in memory, approving each proposal.
import { describe, expect, it } from 'vitest'
import { deskTools } from '../../src/lib/assistant/deskTools'
import { IN_PROGRESS_WHERE } from '../../src/components/workbench/progress'
import type { ApprovalRequest } from '../../src/lib/assistant/types'
import { deskBridge, type DeskPort } from '../../src/components/workbench/bridge'
import type { LayoutSpec } from '../../src/components/workbench/types'
import { completion, SCRIPTED_MODEL } from './reply'

const BUCKET = 'plant-genomics-results'

function chat(options: { approve?: boolean } = {}) {
  const state = { layout: { id: 'l1', name: 'Overview', windows: [] } as LayoutSpec, attached: null as null | { layout: string; window: string; name: string } }
  let ids = 0
  const port: DeskPort = {
    scope: () => 'scripted',
    layout: () => state.layout,
    columns: () => 48,
    group: () => ({ id: 'g1', name: 'Plant genomics' }),
    replace: (windows) => (state.layout = { ...state.layout, windows }),
    shown: () => true,
    buckets: async () => [{ bucket: BUCKET, node: 'node-2' }],
    read: async (from) => (from.includes(BUCKET)
      ? { rows: [{ gene_id: 'A', count: 1 }], fields: { gene_id: 'text', count: 'number' }, state: 'ready', missing: [], note: null }
      : { rows: [{ state: 'Failed' }, { state: 'Running' }], fields: null, state: 'ready', missing: [], note: null }),
    folder: async (_bucket, _node, prefix) => ({ folders: [], files: prefix === 'processed/' ? [{ key: 'processed/S01_counts.tsv', size: 9000 }] : [], next: null }),
    attached: () => state.attached,
    newId: () => `w${++ids}`,
    tab: () => 'desk',
    selection: () => [],
    layouts: () => [state.layout],
    catalog: async () => ({ items: [], missing: [], partial: false }),
    pins: () => [],
    links: () => [],
    noteDraft: () => {},
    selectLayout: () => {},
    createLayout: () => null,
    renameLayout: () => {},
    nameTaken: () => false,
  }
  const asked: ApprovalRequest[] = []
  const tools = deskTools(deskBridge(port), { enabled: () => true, guards: () => true, ask: async (request) => (asked.push(request), options.approve ?? true) })
  const names = [...Object.keys(tools), 'ask_question']
  const messages: any[] = []
  let open: string | null = null

  async function advance() {
    const calls: Array<{ name: string; input: any }> = []
    const texts: string[] = []
    let question: { question: string; answers: string[] } | null = null
    for (let step = 0; step < 12 && !question; step++) {
      const response = completion({ model: SCRIPTED_MODEL, messages, tools: names.map((name) => ({ function: { name } })), stream: false }, 0, () => String(++ids))
      const message = (await response.json()).choices[0].message
      if (message.content) texts.push(message.content)
      messages.push({ role: 'assistant', content: message.content, ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}) })
      if (!message.tool_calls) break
      for (const entry of message.tool_calls) {
        const input = JSON.parse(entry.function.arguments)
        calls.push({ name: entry.function.name, input })
        if (entry.function.name === 'ask_question') {
          question = input
          open = entry.id
          continue
        }
        const output = await tools[entry.function.name]!.execute!(input, { toolCallId: entry.id, messages: [], context: undefined })
        messages.push({ role: 'tool', tool_call_id: entry.id, content: JSON.stringify(output) })
      }
    }
    return { text: texts.join('\n\n'), calls, question }
  }
  return {
    state,
    asked,
    say: (text: string) => (messages.push({ role: 'user', content: text }), advance()),
    answer: (text: string) => {
      messages.push({ role: 'tool', tool_call_id: open, content: JSON.stringify({ answer: text }) })
      return advance()
    },
  }
}

describe('the scripted assistant on the Desk', () => {
  it('counts the failed runs with a Number, then changes what it counts, and takes that back', async () => {
    const { say, state, asked } = chat()
    const added = await say('count the failed runs')
    expect(added.calls.map((entry) => entry.name)).toEqual(['read_desk', 'read_desk_source', 'propose_desk_element'])
    expect(asked[0]!.changes).toContain('It shows: Number of your runs and workflow runs in Plant genomics whose state is Failed')
    expect(added.text).toContain('Added: Number of your runs and workflow runs in Plant genomics whose state is Failed.')
    expect(state.layout.windows).toMatchObject([{ kind: 'number', title: 'Failed runs', settings: { expr: "count() from runs\nwhere state = 'Failed'" } }])

    const changed = await say('also count the canceled ones')
    expect(changed.calls.at(-1)).toEqual({ name: 'propose_desk_change', input: { window_id: state.layout.windows[0]!.id, expression: "count() from runs\nwhere state in ('Failed', 'Canceled')" } })
    expect(asked[1]!.changes![0]).toBe('It shows: Number of your runs and workflow runs in Plant genomics whose state is Failed or Canceled, was Number of your runs and workflow runs in Plant genomics whose state is Failed')
    expect(changed.text).toContain('Changed:')

    const back = await say('undo that')
    expect(back.calls.at(-1)!.name).toBe('undo_desk_change')
    expect(state.layout.windows[0]!.settings.expr).toBe("count() from runs\nwhere state = 'Failed'")
  })

  it('changes the attached element from the ready instruction of its assistant button', async () => {
    const { say, state } = chat()
    await say('count the failed runs')
    state.attached = { layout: 'l1', window: state.layout.windows[0]!.id, name: 'Failed runs' }
    const result = await say('Change what Failed runs shows: only the completed ones')
    expect(result.calls.at(-1)!.input.expression).toBe("count() from runs\nwhere state = 'Completed'")
  })

  it('asks one question with proposed answers when the request leaves open what to show', async () => {
    const { say, answer, state } = chat()
    const first = await say('add an element to my desk')
    expect(first.question).toEqual({ question: 'What should the new element show?', answers: ['How many runs failed', 'How many runs are in progress', 'How many runs completed', 'The ten runs that ended last'], free: false })
    expect(state.layout.windows).toEqual([])
    await answer('How many runs are in progress')
    expect(state.layout.windows[0]).toMatchObject({ title: 'Runs in progress', settings: { expr: `count() from runs\n${IN_PROGRESS_WHERE}` } })
  })

  it('says plainly what the Desk cannot show, and passes the reader\'s message of an expression it cannot read', async () => {
    const { say, asked } = chat()
    const weather = await say('put the weather on my desk')
    expect(weather.text).toContain('The Desk cannot show that.')
    const broken = await say('add a Number with `count() from runs where state =`')
    expect(broken.text).toContain('The expression cannot be read. Line 1, column 32:')
    expect(asked).toEqual([])
  })

  it('finds a file in a bucket of the group and shows it as a Table', async () => {
    const { say, state } = chat()
    await say('show processed/S01_counts.tsv as a table')
    expect(state.layout.windows[0]).toMatchObject({ kind: 'table', title: 'S01_counts.tsv', settings: { expr: `select *\nfrom '${BUCKET}/processed/S01_counts.tsv'\nlimit 10`, node: 'node-2' } })
  })

  it('says so when the person declines', async () => {
    const { say, state } = chat({ approve: false })
    const result = await say('count the failed runs')
    expect(result.text).toContain('You declined the change')
    expect(state.layout.windows).toEqual([])
  })
})
