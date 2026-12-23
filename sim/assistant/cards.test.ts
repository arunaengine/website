// The requests that answer with cards, played through `handle` as the portal does: the node's tools over
// MCP and the real render tools, whose cards are kept here instead of drawn.
import { describe, expect, it } from 'vitest'
import { body, call, simulation, tokenOf } from '../datasets/testing'
import type { Simulation } from '../node'
import { intentOf } from './script'
import { converse, only } from './testing'

/** Asks one request; every tool has to answer. */
async function ask(sim: Simulation, token: string, asked: string, page: Record<string, string> = {}) {
  const { text, views, errors } = await converse(sim, token, asked, { page })
  expect(errors).toEqual([])
  return { text, views }
}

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
    // The total covers every bucket that was read, also an empty one the chart leaves out.
    expect(text).toContain(`in your ${buckets.length} buckets`)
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

  it('lists what ran lately with states, times and a page behind each row', async () => {
    const { views, text } = await ask(sim, token, 'What ran lately?')
    const jobs = (await body(call(sim, '/compute/jobs?limit=25', { token }))).jobs.sort((a: any, b: any) => Date.parse(b.created_at) - Date.parse(a.created_at))
    const { items } = only(views, 'list')
    expect(items.map((item) => [item.id, item.state])).toEqual(jobs.map((job: any) => [job.job_id, job.state]))
    expect(items[0]!.facts[0]).toBe(`Sent ${jobs[0].created_at}`)
    expect(text).toMatch(/still going|Nothing is running/)
  })

  it('compares the buckets in a table with a page behind each row', async () => {
    const table = only((await ask(sim, token, 'Show my buckets as a table')).views, 'table')
    expect(table.rows).toHaveLength(buckets.length)
    table.rows.forEach((row, index) => expect([row[1], row[2], table.links![index]!.id]).toEqual([stored(String(row[0])).objects, stored(String(row[0])).bytes, row[0]]))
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
