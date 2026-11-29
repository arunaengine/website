import { describe, expect, it, vi } from 'vitest'
import { IN_PROGRESS_WHERE } from './progress'

vi.mock('@/composables/aruna/state', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  nodeClientReady: vi.fn(async (nodeId: string | null) => ({ nodeId })),
}))
vi.mock('@/lib/api/workflows', async (importOriginal) => ({ ...(await importOriginal<object>()), listWorkflowRuns: vi.fn() }))
vi.mock('@/lib/api/automations', async (importOriginal) => ({ ...(await importOriginal<object>()), listAutomationRuns: vi.fn(), listAutomations: vi.fn() }))

import { listAutomationRuns, listAutomations } from '@/lib/api/automations'
import { listWorkflowRuns } from '@/lib/api/workflows'
import { TES_GROUP_TAG, type TesState } from '@/lib/tes'
// The engine first: it reads every element kind, the List among them.
import { ELEMENTS, fitModel, readText } from './element'
import { checkModel, evaluate, parseExpression, printExpression, type Fields, type Row } from './expression'
import { CHIPS, chipCounts, pickedChip, withChip, withoutState } from './elements/list'
import { READY } from './presets'
import { knownFields, readSource, thingOf, type ReadContext } from './sources'

const GROUP = 'plant'
const FIELDS: Fields = { name: 'text', kind: 'text', state: 'text', node: 'text', started: 'date', ended: 'date', minutes: 'minutes' }
const STATES = ['Queued', 'Running', 'Failed', 'Completed', 'Canceling', 'Canceled', 'Paused', 'Waiting for approval', 'Unknown']
const rows: Row[] = STATES.flatMap((state, index) => Array.from({ length: index + 1 }, (_, at) => ({ name: `${state} ${at}`, kind: at % 2 ? 'Tool run' : 'Workflow run', state, node: 'Giessen compute 1', started: null, ended: null, minutes: at })))
const read = (text: string) => checkModel(parseExpression(text), FIELDS, 'runs')

describe('the state chips of a List of runs', () => {
  it('reads the default layout\'s Runs as In progress and writes each chip back as an expression', () => {
    expect(pickedChip(read(`select *\nfrom runs\n${IN_PROGRESS_WHERE}`))).toBe('progress')
    expect(pickedChip(read("select *\nfrom runs\nwhere state in ('Running', 'Queued')"))).toBeNull()
    expect(pickedChip(read("select * from runs where state = 'failed'"))).toBe('failed')
    expect(pickedChip(read("select * from runs where state in ('Running', 'Failed')"))).toBeNull()
    for (const chip of CHIPS) {
      const model = withChip(read("select * from runs where minutes > 1 and state = 'Failed' order by started desc limit 4"), chip.key)
      const again = read(printExpression(model))
      expect(pickedChip(again)).toBe(chip.key)
      expect(again.where.filter((condition) => condition.field === 'minutes')).toHaveLength(1)
      expect(again.order?.descending).toBe(true)
    }
    expect(read(printExpression(withChip(read("select * from runs where state = 'Failed'"), null))).where).toEqual([])
  })

  it('adds up to the rows under the other conditions, and each chip lists as many rows as it counts', () => {
    const model = read("select * from runs where minutes >= 1 and state = 'Failed' limit 3")
    const counted = chipCounts(evaluate(withoutState(model), rows, FIELDS).sources!)
    const all = evaluate(withoutState(model), rows, FIELDS).rows.length
    expect(Object.values(counted).reduce((sum, count) => sum + count, 0)).toBe(all)
    for (const chip of CHIPS) {
      const listed = evaluate({ ...withChip(model, chip.key), limit: null }, rows, FIELDS)
      expect(listed.rows.length, chip.key).toBe(counted[chip.key])
    }
    expect(counted.other).toBe(rows.filter((row) => ['Unknown'].includes(String(row.state)) && (row.minutes as number) >= 1).length)
  })

  it('asks for whole rows and refuses columns or groups', () => {
    expect(ELEMENTS.list!.fits(read('select * from runs'))).toBeNull()
    expect(ELEMENTS.list!.fits(read('select name, state from runs'))).toMatch(/A List shows whole rows/)
    expect(ELEMENTS.list!.fits(read('select state, count() from runs group by state'))).toMatch(/select \* from runs/)
  })
})

describe('the ready-made Charts and Lists', () => {
  it('read and fit their kind, and each stores far less than one layout may hold', () => {
    for (const entry of READY.filter((ready) => ready.kind === 'chart' || ready.kind === 'list')) {
      const read = readText(String(entry.settings.expr))
      expect(read.error, entry.name).toBeNull()
      expect(fitModel(read.model!, entry.kind, knownFields(read.model!.from)!, 'runs', null).error, entry.name).toBeNull()
      expect(JSON.stringify(entry.settings).length, entry.name).toBeLessThan(200)
    }
  })
})

describe('what a row stands for', () => {
  const nodes = [{ nodeId: null, name: 'Giessen compute 1' }, { nodeId: 'n2', name: 'Giessen compute 2' }]
  const context = (listTasks: ReadContext['listTasks']): ReadContext => ({
    groupId: GROUP,
    node: null,
    epoch: 1,
    now: Date.parse('2026-11-29T12:00:00Z'),
    signal: new AbortController().signal,
    nodes,
    apiBase: (nodeId) => (nodeId ? `https://${nodeId}.example` : undefined),
    listTasks,
    findBucket: async () => null,
    runsOn: true,
    workflowsOn: true,
  })
  const task = (id: string, state: TesState) => ({ id, name: id, state, tags: { [TES_GROUP_TAG]: GROUP }, executors: [], creation_time: '2026-11-29T10:00:00Z' })
  const page = <T>(items: T[]) => ({ items, next_cursor: null, total: null })

  it('keeps the run, its node and the workflow behind each row, also through conditions and the order', async () => {
    vi.mocked(listWorkflowRuns).mockImplementation(async (_query, client) => page((client as { nodeId: string | null }).nodeId === 'n2'
      ? [{ run_id: 'w1', group_id: GROUP, workflow_id: 'f', version: '1', state: 'failed', workflow_name: 'Drought trial', created_at: '2026-11-29T09:00:00Z' }]
      : []) as never)
    vi.mocked(listAutomationRuns).mockResolvedValue(page([]) as never)
    vi.mocked(listAutomations).mockResolvedValue(page([{ automation_id: 'a1', group_id: GROUP, name: 'Nightly check', lifecycle: 'active', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z' }]) as never)
    const listTasks = vi.fn(async (_params: unknown, base?: string) => ({ tasks: base ? [task('t9', 'COMPLETE')] : [task('t1', 'EXECUTOR_ERROR')] }))
    const answer = await readSource('runs', context(listTasks))
    const failed = evaluate(read("select * from runs where state = 'Failed' order by name"), answer.rows, answer.fields)
    expect(failed.sources!.map((row) => thingOf(row))).toEqual([
      { kind: 'run', run: expect.objectContaining({ run_id: 'w1' }), nodeId: 'n2' },
      { kind: 'task', id: 't1', nodeId: null },
    ])
    const tools = await readSource('tool_runs', context(listTasks))
    expect(tools.rows.map((row) => thingOf(row))).toEqual(expect.arrayContaining([{ kind: 'task', id: 't9', nodeId: 'n2' }]))
    const flows = await readSource('workflows', context(listTasks))
    expect(thingOf(flows.rows[0]!)).toMatchObject({ kind: 'workflow', automation: { automation_id: 'a1' } })
    expect(thingOf({ name: 'a row of a file' })).toBeNull()
  })
})

describe('a List that changes its source', () => {
  it('leaves out a condition on a state the new source does not have and keeps the others', async () => {
    const { withSource } = await import('./edits')
    const { knownFields, knownValues } = await import('./sources')
    const model = read(`select *\nfrom runs\n${IN_PROGRESS_WHERE} and name contains 'a'`)
    const next = withSource(model, 'workflows', knownFields('workflows'), knownValues('workflows'))
    expect(next.where.map((condition) => condition.field)).toEqual(['name'])
    const paused = withSource(read("select * from runs where state = 'Paused' and state != 'Failed'"), 'workflows', knownFields('workflows'), knownValues('workflows'))
    expect(paused.where.map((condition) => condition.value)).toEqual(['Paused', 'Failed'])
    const back = withSource(read("select * from workflows where state = 'On'"), 'runs', knownFields('runs'), knownValues('runs'))
    expect(back.where).toEqual([])
    expect(withSource(model, 'runs', knownFields('runs'), knownValues('runs')).where).toHaveLength(2)
  })
})
