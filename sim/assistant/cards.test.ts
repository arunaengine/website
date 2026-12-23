// The requests that answer with cards, played through `handle` as the portal does: the node's tools over
// MCP and the real render tools, whose cards are kept here instead of drawn.
import { describe, expect, it } from 'vitest'
import { toolOutput } from '../../src/lib/assistant/mcpClient'
import { renderTools } from '../../src/lib/assistant/renderTools'
import type { RenderView } from '../../src/lib/assistant/types'
import { body, call, simulation, tokenOf } from '../datasets/testing'
import type { Simulation } from '../node'
import { SCRIPTED_MODEL } from './reply'
import { intentOf } from './script'

const ORIGIN = 'http://127.0.0.1:5173'

async function rpc(sim: Simulation, token: string, method: string, params: unknown) {
  const response = await sim.handle(new Request(`${ORIGIN}/__sim/nodes/n1/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }))
  return (await response.json()).result
}

/** Asks one request and answers every tool call; `page` is what the system prompt says of the open page. */
async function ask(sim: Simulation, token: string, asked: string, page: Record<string, string> = {}) {
  const views: RenderView[] = []
  const shows = renderTools({
    keep: (_id, view) => { views.push(view) },
    loadCrate: async (id) => (await body(call(sim, `/metadata/${id}/rocrate?view=raw`, { token }))).raw,
    loadArtifact: async () => { throw new Error('not used') },
    loadHtml: async () => { throw new Error('not used') },
  }) as Record<string, any>
  const listed = (await rpc(sim, token, 'tools/list', {})).tools as Array<{ name: string }>
  const tools = [...listed.map((tool) => tool.name), ...Object.keys(shows)].map((name) => ({ type: 'function', function: { name } }))
  const system = ['route: "/app"', ...Object.entries(page).map(([name, value]) => `${name}: ${JSON.stringify(value)}`)].slice(Object.keys(page).includes('route') ? 1 : 0).join('\n')
  const messages: any[] = [{ role: 'system', content: system }, { role: 'user', content: asked }]
  let text = ''
  let steps = 0
  for (; steps < 16; steps++) {
    const answer = await body(call(sim, '/system/assistant/providers/central/proxy/v1/chat/completions', { token, method: 'POST', body: JSON.stringify({ model: SCRIPTED_MODEL, messages, tools }) }))
    const message = answer.choices[0].message
    if (message.content) text = message.content
    messages.push(message)
    if (!message.tool_calls) break
    for (const entry of message.tool_calls) {
      const input = JSON.parse(entry.function.arguments)
      const own = shows[entry.function.name]
      const output = own ? await own.execute(input, { toolCallId: entry.id, messages: [] }) : toolOutput(await rpc(sim, token, 'tools/call', { name: entry.function.name, arguments: input }))
      expect(typeof (output as { error?: unknown })?.error, `${entry.function.name} ${entry.function.arguments}`).not.toBe('string')
      messages.push({ role: 'tool', tool_call_id: entry.id, content: JSON.stringify(output) })
    }
  }
  expect(steps).toBeLessThan(10)
  return { views, text }
}

const only = <K extends RenderView['kind']>(views: RenderView[], kind: K) => views.find((view) => view.kind === kind) as Extract<RenderView, { kind: K }>

describe.each([7, 11])('cards with seed %i', (seed) => {
  const sim = simulation(seed)
  const token = tokenOf(sim, 'Lena Fischer')
  const lena = sim.state.world.people.find((person) => person.name === 'Lena Fischer')!
  const groups = sim.state.world.groups.filter((group) => group.members.includes(lena.id))
  const buckets = sim.state.world.buckets.filter((bucket) => groups.some((group) => group.id === bucket.groupId))
  const stored = (name: string) => sim.state.store.liveCount(buckets.find((bucket) => bucket.name === name)!)

  it('charts the largest buckets with the sizes of the node', async () => {
    const { views, text } = await ask(sim, token, 'Show the largest buckets')
    const chart = only(views, 'chart')
    expect([chart.chart, chart.unit]).toEqual(['bar', 'bytes'])
    chart.labels.forEach((name, index) => expect(chart.series[0]!.values[index]).toBe(stored(name).bytes))
    expect(chart.series[0]!.values).toEqual([...chart.series[0]!.values].sort((a, b) => b! - a!))
    expect(text).toContain(chart.labels[0]!)
  })

  it('charts the storage per group with the total as a figure', async () => {
    const { views } = await ask(sim, token, 'Chart the storage per group')
    expect(views.map((view) => view.kind)).toEqual(['stats', 'chart'])
    const total = buckets.reduce((sum, bucket) => sum + stored(bucket.name).bytes, 0)
    expect(only(views, 'chart').series[0]!.values.reduce<number>((sum, value) => sum + (value ?? 0), 0)).toBe(total)
  })

  it('charts the files per month as one line per group', async () => {
    const { views } = await ask(sim, token, 'Chart the files per month')
    const chart = only(views, 'chart')
    expect([chart.chart, chart.series.length]).toEqual(['line', groups.length])
    const all = buckets.reduce((sum, bucket) => sum + stored(bucket.name).objects, 0)
    expect(chart.series.flatMap((entry) => entry.values).reduce<number>((sum, value) => sum + (value ?? 0), 0)).toBe(all)
    expect(chart.labels.every((label) => /^\d{4}-\d{2}$/.test(label))).toBe(true)
  })

  it('shows what is in the open bucket, else in the first one', async () => {
    const second = buckets.filter((bucket) => !bucket.tables)[1]!
    const open = await ask(sim, token, 'What is in this bucket?', { 'page bucket': second.name })
    expect(only(open.views, 'tree').bucket).toBe(second.name)
    expect(only(open.views, 'stats').items[0]).toEqual({ label: 'Files', value: String(stored(second.name).objects) })
    expect(only((await ask(sim, token, 'What is in this bucket?')).views, 'tree').bucket).toBe(buckets[0]!.name)
  })

  it('lists what ran lately with states and a page behind each row', async () => {
    const { views } = await ask(sim, token, 'What ran lately?')
    const jobs = (await body(call(sim, '/compute/jobs?limit=25', { token }))).jobs.sort((a: any, b: any) => Date.parse(b.created_at) - Date.parse(a.created_at))
    const table = only(views, 'table')
    expect(table.rows.map((row) => row[1])).toEqual(jobs.map((job: any) => job.state))
    expect(table.links!.map((link) => link!.id)).toEqual(jobs.map((job: any) => job.job_id))
  })

  it('explains the open run, else the newest one that started', async () => {
    const { views } = await ask(sim, token, 'Explain this run')
    expect(views.map((view) => view.kind)).toEqual(['job', 'timeline'])
    const other = (await body(call(sim, '/compute/jobs?limit=25', { token }))).jobs.at(-1)
    const open = await ask(sim, token, 'Explain this run', { route: `/app/compute?tab=monitor&job=${other.job_id}#monitor-jobs` })
    expect(only(open.views, 'job').jobId).toBe(other.job_id)
  })

  it('shows the failed run, the end of its log and what to do next', async () => {
    const { views, text } = await ask(sim, token, 'Why did my last run fail?')
    expect(views.map((view) => view.kind)).toEqual(['job', 'code', 'actions'])
    expect(only(views, 'code').code).toContain('could not allocate')
    expect(only(views, 'actions').actions[0]).toMatchObject({ route: 'compute-new', query: { rerun: only(views, 'job').jobId }, hint: 'It needs 18 GiB' })
    expect(text).toContain('18 GiB')
  })

  it('shows a dataset, a comparison and a diagram', async () => {
    const dataset = await ask(sim, token, 'Summarize this dataset')
    expect(only(dataset.views, 'crate').documentId).toBeTruthy()
    const diff = only((await ask(sim, token, 'Compare the two versions of a file')).views, 'diff')
    expect(diff.before).not.toBe(diff.after)
    const drawing = await ask(sim, token, 'Draw how my workflow fits together')
    expect(drawing.text).toMatch(/```mermaid\nflowchart LR\n[\s\S]+-->[\s\S]+\n```/)
  })

  it('takes a dataset for files of a bucket as a dataset, and still tells how to make a bucket', () => {
    expect([intentOf('Create a dataset for files of a bucket'), intentOf('How do I create a bucket?'), intentOf('Create a bucket for my dataset')]).toEqual(['dataset', 'bucket', 'bucket'])
  })
})
