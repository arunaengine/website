import { describe, expect, it } from 'vitest'
import { deskTools, type DeskBridge } from '@/lib/assistant/deskTools'
import { DENIAL_MESSAGE, type ApprovalGate, type ApprovalRequest } from '@/lib/assistant/types'
import { deskBridge, type DeskPort } from '@/components/workbench/bridge'
import type { SourceRead } from '@/components/workbench/sources'
import type { LayoutSpec, WindowKind, WindowSpec } from '@/components/workbench/types'

const BUCKET = 'plant-genomics-results'
const FILE = `'${BUCKET}/processed/S1_counts.tsv'`

/** A Desk in memory: one layout, the group's one bucket, a file with two columns, every feature on. */
let sessions = 0
function desk(windows: WindowSpec[] = [], options: { unreadable?: boolean; noCatalog?: boolean } = {}) {
  // Each Desk is its own session, as the assistant's history is kept per session and layout.
  const state = { layout: { id: 'l1', name: 'Overview', windows } as LayoutSpec, scope: `s${++sessions}`, group: 'g1', remembered: [] as boolean[], reads: 0, drafts: [] as Array<[string, string, unknown]>, others: [] as LayoutSpec[] }
  let ids = 0
  const read = async (from: string): Promise<SourceRead> => {
    state.reads += 1
    if (options.unreadable && from.includes(BUCKET)) return { rows: [], fields: null, state: 'unavailable', missing: [], note: 'Access to the bucket was refused.' }
    if (from.includes(BUCKET)) return { rows: [{ gene_id: 'AT1G01010', count: 12 }, { gene_id: 'AT1G01020', count: 3 }], fields: { gene_id: 'text', count: 'number' }, state: 'ready', missing: [], note: '2 rows read from S1_counts.tsv.' }
    if (from === 'sessions') return { rows: [], fields: null, state: 'unavailable', missing: [], note: 'The node did not answer.' }
    return { rows: [{ name: 'a', state: 'Failed' }, { name: 'b', state: 'Completed' }], fields: null, state: 'ready', missing: [], note: null }
  }
  const port: DeskPort = {
    scope: () => state.scope,
    layout: () => state.layout,
    columns: () => 48,
    group: () => ({ id: state.group, name: 'Plant genomics' }),
    replace: (next, remember) => {
      state.layout = { ...state.layout, windows: next }
      state.remembered.push(remember)
    },
    shown: () => true,
    buckets: async () => [{ bucket: BUCKET, node: 'node-2' }],
    read: (from) => read(from),
    folder: async () => ({ folders: ['processed/'], files: [{ key: 'samples.csv', size: 2048 }, { key: 'notes.txt', size: 10 }], next: null }),
    attached: () => null,
    newId: () => `new${++ids}`,
    tab: () => 'monitor',
    selection: () => [{ nodeId: 'node-2', bucket: BUCKET, key: 'processed/' }],
    layouts: () => state.others.map((layout) => (layout.id === state.layout.id ? state.layout : layout)),
    catalog: async () => {
      if (options.noCatalog) throw new Error('down')
      return {
        items: [
          { key: 'workflow:w1', kind: 'workflow', name: 'RNA-seq', about: 'Counts reads', startable: true },
          { key: 'applet:a1', kind: 'applet', name: 'Yield', about: 'A chart', startable: true },
          ...Array.from({ length: 60 }, (_, index) => ({ key: `tool:t${index}@1`, kind: 'tool', name: `Tool ${index}`, about: '', startable: index % 2 === 0 })),
        ],
        missing: ['node-3'],
        partial: true,
      }
    },
    pins: () => ['workflow:w1', 'tool:t5@1'],
    links: () => [{ nodeId: 'node-2', bucket: BUCKET, key: '' }],
    noteDraft: (window, text, place) => state.drafts.push([window, text, place]),
    selectLayout: (id) => {
      state.layout = state.others.find((layout) => layout.id === id) ?? state.layout
    },
    createLayout: (name) => {
      if (state.others.some((layout) => layout.name === name)) return null
      state.others.push({ id: `l${state.others.length + 1}`, name, windows: [] })
      return `l${state.others.length}`
    },
    renameLayout: (id, name) => {
      state.others = state.others.map((layout) => (layout.id === id ? { ...layout, name } : layout))
    },
    nameTaken: (name, except) => state.others.some((layout) => layout.id !== except && layout.name.toLowerCase() === name.toLowerCase()),
  }
  state.others = [state.layout, { id: 'l2', name: 'Runs', windows: [] }]
  return { state, port, bridge: deskBridge(port) }
}

function gate(decide: (request: ApprovalRequest) => boolean | Promise<boolean> = () => true, enabled = true) {
  const asked: ApprovalRequest[] = []
  const always: boolean[] = []
  const value: ApprovalGate = { enabled: () => enabled, guards: () => true, ask: async (request, flag) => (asked.push(request), always.push(flag), decide(request)) }
  return { value, asked, always }
}

async function call(bridge: DeskBridge, approval: ApprovalGate, name: string, input: unknown) {
  const entry = deskTools(bridge, approval)[name]
  if (!entry?.execute) throw new Error(`No tool ${name}`)
  return entry.execute(input as never, { toolCallId: 'call-1', messages: [], context: undefined }) as Promise<Record<string, any>>
}

const number = (id: string, expr: string, title: string | null = null, x = 0, y = 0): WindowSpec => ({ id, kind: 'number', title, x, y, w: 16, h: 6, settings: { expr } })
const FAILED = "count() from runs\nwhere state = 'Failed'"

describe('Desk tools', () => {
  it('offer reading, the choices and proposals, and nothing that saves elsewhere', () => {
    expect(Object.keys(deskTools(desk().bridge, gate().value)).sort()).toEqual([
      'find_desk_files', 'list_desk_choices', 'manage_desk_layout', 'propose_desk_change', 'propose_desk_element', 'propose_desk_removal', 'read_desk', 'read_desk_source', 'read_workbench', 'undo_desk_change',
    ])
  })

  it('reads the whole Workbench on any tab: selection, layouts, Catalog and Monitor', async () => {
    const { bridge } = desk([number('w1', FAILED, 'Failed runs')])
    const view = await call(bridge, gate().value, 'read_workbench', {})
    expect(view).toMatchObject({ tab: 'monitor', group: 'Plant genomics', selected: [{ bucket: BUCKET, key: 'processed/', node: 'node-2' }], note: null })
    expect(view.layouts).toEqual([{ layout_id: 'l1', name: 'Overview', windows: 1, open: true }, { layout_id: 'l2', name: 'Runs', windows: 0, open: false }])
    expect(view.desk.windows[0].window_id).toBe('w1')
    expect(view.catalog).toEqual({ state: 'partial', counts: { workflow: 1, applet: 1, tool: 60 }, pinned: [{ key: 'workflow:w1', kind: 'workflow', name: 'RNA-seq' }, { key: 'tool:t5@1', kind: 'tool', name: 'Tool 5' }], missing: ['node-3'] })
    const runs = view.monitor.find((entry: { source: string }) => entry.source === 'runs')
    expect(runs).toMatchObject({ state: 'ready', rows: 2, by_state: { Failed: 1, Completed: 1 }, in_progress: [] })
    // A source that did not answer is not available, never none.
    expect(view.monitor.find((entry: { source: string }) => entry.source === 'sessions')).toMatchObject({ state: 'not available', rows: null })
  })

  it('pages the Catalog items of one kind, and says when the Catalog cannot be read', async () => {
    const first = await call(desk().bridge, gate().value, 'read_workbench', { kind: 'tool' })
    expect(first.catalog.items).toHaveLength(50)
    expect(first.catalog.items[5]).toEqual({ key: 'tool:t5@1', kind: 'tool', name: 'Tool 5', about: '', pinned: true, startable: false })
    const next = await call(desk().bridge, gate().value, 'read_workbench', { kind: 'tool', cursor: first.catalog.next_cursor })
    expect(next.catalog.items.map((item: { name: string }) => item.name)).toEqual(Array.from({ length: 10 }, (_, index) => `Tool ${50 + index}`))
    expect(next.catalog.next_cursor).toBeNull()
    const down = await call(desk([], { noCatalog: true }).bridge, gate().value, 'read_workbench', {})
    expect(down.catalog).toEqual({ state: 'not available', counts: {}, pinned: [], missing: [] })
  })

  it('reads each element with its expression and the sentence its window shows', async () => {
    const { bridge } = desk([number('w1', FAILED, 'Failed runs'), { id: 'f', kind: 'files', title: null, x: 16, y: 0, w: 28, h: 15, settings: {} }])
    const view = await call(bridge, gate().value, 'read_desk', {})
    expect(view.windows[0]).toMatchObject({ window_id: 'w1', kind_name: 'Number', title: 'Failed runs', element: { expression: FAILED, shows: 'Number of your runs and workflow runs in Plant genomics whose state is Failed' } })
    expect(view.windows[1].element).toBeUndefined()
  })

  it('lists sources from the engine, the group bucket, and only TSV and CSV files of a folder', async () => {
    const { bridge } = desk()
    const choices = await call(bridge, gate().value, 'list_desk_choices', {})
    expect(choices.sources.map((entry: { source: string }) => entry.source)).toContain('runs')
    expect(choices.buckets).toEqual([BUCKET])
    expect(choices.elements.map((entry: { kind: string }) => entry.kind)).toEqual(expect.arrayContaining(['number', 'table']))
    const files = await call(bridge, gate().value, 'find_desk_files', { bucket: BUCKET })
    expect(files.files).toEqual([{ source: `'${BUCKET}/samples.csv'`, name: 'samples.csv', size: '2\u00a0KiB' }])
    expect(files.folders[0].source).toBe(`'${BUCKET}/processed/'`)
    const other = await call(bridge, gate().value, 'find_desk_files', { bucket: 'someone-else' })
    expect(other.error).toContain('is no bucket of Plant genomics')
  })

  it('reads the values of a text column of a source, so a model never invents a state', async () => {
    const source = await call(desk().bridge, gate().value, 'read_desk_source', { source: 'runs' })
    expect(source.columns.find((column: { name: string }) => column.name === 'state').values).toEqual(['Completed', 'Failed'])
  })

  it('proposes a new element with what it will show, and adds it at the first free place after the go', async () => {
    const { bridge, state } = desk([number('w1', FAILED, null)])
    const approval = gate()
    const result = await call(bridge, approval.value, 'propose_desk_element', { kind: 'number', expression: "count() from runs where state = 'Canceled'", title: 'Canceled runs' })
    expect(approval.asked[0]!.title).toBe('Add a Number to the Desk')
    expect(approval.asked[0]!.changes).toContain('It shows: Number of your runs and workflow runs in Plant genomics whose state is Canceled')
    expect(approval.asked[0]!.changes).toContain('Place: 16 steps from the left, at the top, 16 steps wide and 6 high')
    expect(result.applied).toEqual(approval.asked[0]!.changes)
    expect(state.layout.windows.at(-1)).toMatchObject({ kind: 'number', title: 'Canceled runs', x: 16, y: 0, settings: { expr: "count() from runs\nwhere state = 'Canceled'" } })
    expect(state.remembered).toEqual([true])
  })

  it('asks only while approvals are on, and never as a mandatory confirmation', async () => {
    const { bridge, state } = desk([number('w1', FAILED, 'Failed runs')])
    const on = gate()
    await call(bridge, on.value, 'propose_desk_change', { window_id: 'w1', title: 'Problems' })
    expect(on.always).toEqual([false])
    const off = gate(() => false, false)
    const result = await call(bridge, off.value, 'propose_desk_removal', { window_id: 'w1' })
    expect(off.asked).toEqual([])
    expect(result.applied).toContain('Window: removed, was Number')
    expect(state.layout.windows).toEqual([])
  })

  it('adds a chart drawn as points and a list with its counts and steps, and names those settings', async () => {
    const { bridge, state } = desk()
    const approval = gate()
    await call(bridge, approval.value, 'propose_desk_element', { kind: 'chart', expression: 'select state, count() from runs group by state', chart_type: 'points' })
    expect(approval.asked[0]!.changes).toContain('Settings: Drawn as points')
    expect(state.layout.windows[0]).toMatchObject({ kind: 'chart', settings: { type: 'points' } })
    await call(bridge, approval.value, 'propose_desk_element', { kind: 'list', expression: 'select * from runs', counts: true, steps: true })
    expect(approval.asked[1]!.changes).toContain('Settings: State counts shown, steps of runs shown')
    const change = await call(bridge, approval.value, 'propose_desk_change', { window_id: state.layout.windows[0]!.id, chart_type: 'bars' })
    expect(change.applied).toEqual(['Settings: Drawn as bars, was Drawn as points'])
    const misfit = await call(bridge, approval.value, 'propose_desk_change', { window_id: state.layout.windows[0]!.id, counts: true })
    expect(misfit.error).toContain('counts fits only a List window.')
  })

  it('puts a note text into a new or saved note, where it waits for the person to save it', async () => {
    const saved: WindowSpec = { id: 'n1', kind: 'note', title: null, x: 0, y: 0, w: 12, h: 10, settings: { file: { nodeId: 'node-2', bucket: BUCKET, key: 'notes/plan.md' }, group: 'g1' } }
    const { bridge, state } = desk([saved])
    const approval = gate()
    const added = await call(bridge, approval.value, 'propose_desk_element', { kind: 'note', text: '# Plan\nCount the reads.' })
    expect(added.applied).toContain('Note text: # Plan\nCount the reads.')
    expect(state.drafts[0]).toEqual([state.layout.windows[1]!.id, '# Plan\nCount the reads.', null])
    await call(bridge, approval.value, 'propose_desk_change', { window_id: 'n1', text: 'Done.' })
    expect(state.drafts[1]).toEqual(['n1', 'Done.', { nodeId: 'node-2', bucket: BUCKET, key: 'notes/plan.md' }])
    expect((await call(bridge, approval.value, 'propose_desk_element', { kind: 'note', expression: 'count() from runs' })).error).toContain('A Note window has no expression.')
  })

  it('opens a file, a folder of My files and an applet of the Catalog, and refuses what the person cannot reach', async () => {
    const { bridge, state } = desk()
    const approval = gate()
    await call(bridge, approval.value, 'propose_desk_element', { kind: 'file', bucket: BUCKET, key: 'processed/S1_counts.tsv' })
    expect(state.layout.windows[0]!.settings).toEqual({ file: { nodeId: 'node-2', bucket: BUCKET, key: 'processed/S1_counts.tsv' }, group: 'g1' })
    await call(bridge, approval.value, 'propose_desk_element', { kind: 'files', bucket: BUCKET, folder: 'processed' })
    expect(state.layout.windows[1]!.settings).toEqual({ at: { n: 'node-2', b: BUCKET, r: '', k: 'processed/' } })
    await call(bridge, approval.value, 'propose_desk_element', { kind: 'applet', applet_id: 'a1' })
    expect(state.layout.windows[2]!.settings).toEqual({ applet: 'a1', name: 'Yield', group: 'g1' })
    expect(approval.asked[2]!.changes).toContain('Settings: Applet Yield')
    expect((await call(bridge, approval.value, 'propose_desk_element', { kind: 'file', bucket: 'other', key: 'a.txt' })).error).toContain('other is no bucket of Plant genomics')
    expect((await call(bridge, approval.value, 'propose_desk_change', { window_id: state.layout.windows[1]!.id, bucket: 'other' })).error).toContain('other/ is not in My files')
    expect((await call(bridge, approval.value, 'propose_desk_element', { kind: 'applet', applet_id: 'zz' })).error).toContain('There is no applet zz')
    expect(state.layout.windows).toHaveLength(3)
  })

  it('adds the Start and Create tools once per layout, and never the Assistant window', async () => {
    const { bridge, state } = desk()
    await call(bridge, gate().value, 'propose_desk_element', { kind: 'start' })
    expect(state.layout.windows[0]!.kind).toBe('start')
    expect((await call(bridge, gate().value, 'propose_desk_element', { kind: 'start' })).error).toContain('This layout has a Run from catalog window already.')
    expect((await call(bridge, gate().value, 'propose_desk_element', { kind: 'assistant' })).error).toContain('assistant is no kind of window the assistant adds')
    expect((await call(bridge, gate().value, 'propose_desk_element', { kind: 'create' })).applied).toContain('Window: Create')
  })

  it('lists, opens, makes and renames layouts, and never takes a name twice', async () => {
    const { bridge, state } = desk()
    const approval = gate()
    expect((await call(bridge, approval.value, 'manage_desk_layout', { action: 'list' })).layouts.map((entry: { name: string }) => entry.name)).toEqual(['Overview', 'Runs'])
    const opened = await call(bridge, approval.value, 'manage_desk_layout', { action: 'open', layout_id: 'l2' })
    expect(opened.applied).toEqual(['Open layout: Runs, was Overview'])
    expect(state.layout.id).toBe('l2')
    expect((await call(bridge, approval.value, 'manage_desk_layout', { action: 'create', name: 'runs' })).error).toContain('A layout named runs exists already.')
    await call(bridge, approval.value, 'manage_desk_layout', { action: 'create', name: 'Genes' })
    await call(bridge, approval.value, 'manage_desk_layout', { action: 'rename', layout_id: 'l3', name: 'Top genes' })
    expect(state.others.map((layout) => layout.name)).toEqual(['Overview', 'Runs', 'Top genes'])
    expect(approval.asked.map((request) => request.name)).toEqual(['manage_desk_layout', 'manage_desk_layout', 'manage_desk_layout'])
  })

  it('moves and sizes a window by a preset or by grid steps, and tidies the layout', async () => {
    const { bridge, state } = desk([number('w1', FAILED, null, 0, 0), number('w2', FAILED, null, 16, 0)])
    const wide = await call(bridge, gate().value, 'manage_desk_layout', { action: 'place', window_id: 'w1', preset: 'wide' })
    expect(wide.applied).toContain('Place: At the left edge, at the top, 48 steps wide and 6 high, was At the left edge, at the top, 16 steps wide and 6 high')
    // The window in the way gives way.
    expect(state.layout.windows.find((spec) => spec.id === 'w2')!.y).toBeGreaterThanOrEqual(6)
    await call(bridge, gate().value, 'manage_desk_layout', { action: 'place', window_id: 'w1', row: 20, column: 1, width: 16 })
    expect(state.layout.windows[0]).toMatchObject({ x: 0, y: 19, w: 16 })
    await call(bridge, gate().value, 'manage_desk_layout', { action: 'tidy' })
    expect(Math.min(...state.layout.windows.map((spec) => spec.y))).toBe(0)
    expect(state.remembered.every(Boolean)).toBe(true)
    expect((await call(bridge, gate().value, 'manage_desk_layout', { action: 'place', window_id: 'w1', width: 0 })).error).toContain('whole numbers from 1')
  })

  it('never offers an expression it cannot read, and says where the mistake is', async () => {
    const { bridge, state } = desk()
    const approval = gate()
    const result = await call(bridge, approval.value, 'propose_desk_element', { kind: 'number', expression: 'count() from runs\nwhere state =' })
    expect(result.error).toContain('Line 2, column 14')
    expect(approval.asked).toEqual([])
    expect(state.layout.windows).toEqual([])
  })

  it('neither offers nor accepts a source the person cannot read', async () => {
    const { bridge, state } = desk([], { unreadable: true })
    const approval = gate()
    const result = await call(bridge, approval.value, 'propose_desk_element', { kind: 'table', expression: `select * from ${FILE}` })
    expect(result.error).toContain('Access to the bucket was refused.')
    const foreign = await call(bridge, approval.value, 'propose_desk_element', { kind: 'number', expression: "count() from 'other-group/data.tsv'" })
    expect(foreign.error).toContain('is no bucket of Plant genomics')
    expect(approval.asked).toEqual([])
    expect(state.layout.windows).toEqual([])
  })

  it('leaves the Desk as it is when the person declines', async () => {
    const { bridge, state } = desk([number('w1', FAILED)])
    const result = await call(bridge, gate(() => false).value, 'propose_desk_removal', { window_id: 'w1' })
    expect(result).toEqual({ error: DENIAL_MESSAGE })
    expect(state.layout.windows.map((spec) => spec.id)).toEqual(['w1'])
  })

  it('says a proposal changes nothing and asks nothing', async () => {
    const { bridge } = desk([number('w1', FAILED, 'Failed runs')])
    const approval = gate()
    const result = await call(bridge, approval.value, 'propose_desk_change', { window_id: 'w1', expression: "count() from runs where state = 'Failed'" })
    expect(result.error).toContain('This changes nothing')
    expect(approval.asked).toEqual([])
  })

  it('keeps a move the person makes while a change is open, and ends a proposal the move overtakes', async () => {
    const { bridge, state } = desk([number('w1', FAILED, 'Failed runs')])
    const moved = (x: number, y: number) => (state.layout = { ...state.layout, windows: state.layout.windows.map((spec) => (spec.id === 'w1' ? { ...spec, x, y } : spec)) })
    const change = await call(bridge, gate(() => (moved(20, 4), true)).value, 'propose_desk_change', { window_id: 'w1', expression: "count() from runs where state in ('Failed', 'Canceled')" })
    expect(change.applied).toEqual(['It shows: Number of your runs and workflow runs in Plant genomics whose state is Failed or Canceled, was Number of your runs and workflow runs in Plant genomics whose state is Failed', "Expression: count() from runs\nwhere state in ('Failed', 'Canceled'), was count() from runs\nwhere state = 'Failed'"])
    expect(state.layout.windows[0]).toMatchObject({ x: 20, y: 4, settings: { expr: "count() from runs\nwhere state in ('Failed', 'Canceled')" } })
    // A window the person puts where the new one would go changes its place, so the proposal ends.
    const add = await call(bridge, gate(() => (moved(0, 0), true)).value, 'propose_desk_element', { kind: 'number', expression: FAILED })
    expect(add.error).toContain('The Desk changed while the person decided')
    expect(state.layout.windows).toHaveLength(1)
  })

  it('takes back its own last change, once', async () => {
    const { bridge, state } = desk([number('w1', FAILED, 'Failed runs')])
    await call(bridge, gate().value, 'propose_desk_change', { window_id: 'w1', title: 'Problems' })
    await call(bridge, gate().value, 'propose_desk_element', { kind: 'number', expression: FAILED })
    expect(state.layout.windows).toHaveLength(2)
    await call(bridge, gate().value, 'undo_desk_change', {})
    expect(state.layout.windows).toHaveLength(1)
    await call(bridge, gate().value, 'undo_desk_change', {})
    expect(state.layout.windows[0]!.title).toBe('Failed runs')
    expect((await call(bridge, gate().value, 'undo_desk_change', {})).error).toContain('There is no change of the assistant')
    // Adds and removals are steps of the Desk's Undo; a change of settings or title is not, as on the Desk.
    expect(state.remembered).toEqual([false, true, true, false])
  })

  it('ends an open proposal when the group or the session changes', async () => {
    const { bridge, state } = desk([number('w1', FAILED)])
    const result = await call(bridge, gate(() => ((state.group = 'g2'), true)).value, 'propose_desk_removal', { window_id: 'w1' })
    expect(result.error).toContain('the group changed')
    expect(state.layout.windows).toHaveLength(1)
  })
})

// ---- Seeded random Desks and proposals ----

function seeded(seed: number) {
  let value = seed >>> 0
  return () => {
    value = (value + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(value ^ (value >>> 15), 1 | value)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const EXPRESSIONS = [
  FAILED,
  "count() from runs where state = 'Failed'",
  "count() from runs where state in ('Failed', 'Canceled')",
  'sum(minutes) from runs',
  "count() from workflow_runs where state = 'Running'",
  `count() from ${FILE} where count > 10`,
  `max(count) from ${FILE}`,
  'select name, state from runs order by ended desc limit 5',
  `select gene_id, count from ${FILE} order by count desc limit 3`,
  'count() from runs where state =',
  'count() from nowhere',
]
const TITLES = [null, 'Failed runs', 'Top genes', '  ', 'Runs']
const KIND_POOL: WindowKind[] = ['number', 'table', 'files', 'start', 'assistant', 'note']

/** The Desk's difference as the test sees it: per window, the places a person reads, from the stored fields. */
function difference(before: WindowSpec[], after: WindowSpec[]): Array<[string, string]> {
  const out: Array<[string, string]> = []
  const ids = new Set([...before, ...after].map((spec) => spec.id))
  for (const id of ids) {
    const was = before.find((spec) => spec.id === id)
    const now = after.find((spec) => spec.id === id)
    if (!was || !now) {
      // A window that comes or goes changes every place it has.
      const spec = (was ?? now)!
      out.push([id, 'Window'], [id, 'Place'])
      if (spec.title) out.push([id, 'Title'])
      if (spec.kind === 'number' || spec.kind === 'table') out.push([id, 'Shows'])
      continue
    }
    if (was.kind !== now.kind) out.push([id, 'Window'])
    if (was.title !== now.title) out.push([id, 'Title'])
    if (was.settings.expr !== now.settings.expr || was.settings.node !== now.settings.node) out.push([id, 'Shows'])
    const others = (spec: WindowSpec) => JSON.stringify(Object.entries(spec.settings).filter(([key]) => key !== 'expr' && key !== 'node').sort())
    if (others(was) !== others(now)) out.push([id, 'Other settings'])
    if (was.x !== now.x || was.y !== now.y || was.w !== now.w || was.h !== now.h) out.push([id, 'Place'])
  }
  return out
}

const GROUP_OF: Record<string, string> = { Window: 'Window', Title: 'Title', 'It shows': 'Shows', Source: 'Shows', Expression: 'Shows', Settings: 'Other settings', Place: 'Place' }

describe('Desk proposals over seeded random Desks', () => {
  it('name every place a proposal changes, and only those, also when the person moves a window meanwhile', async () => {
    let applied = 0
    let ended = 0
    for (let seed = 1; seed <= 400; seed++) {
      const random = seeded(seed)
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!
      const windows: WindowSpec[] = Array.from({ length: Math.floor(random() * 7) }, (_, index) => {
        const kind = pick(KIND_POOL)
        const element = kind === 'number' || kind === 'table'
        return { id: `w${index}`, kind, title: pick(TITLES)?.trim() || null, x: Math.floor(random() * 32), y: Math.floor(random() * 30), w: 16, h: 6, settings: element ? { expr: pick(EXPRESSIONS), ...(random() < 0.3 ? { caption: true } : {}) } : {} }
      })
      const { bridge, state } = desk(windows)
      const target = windows.length ? pick(windows).id : 'w9'
      const roll = random()
      const request = roll < 0.4
        ? { name: 'propose_desk_element', input: { kind: pick(['number', 'table', 'files']), expression: pick(EXPRESSIONS), ...(random() < 0.5 ? { title: pick(TITLES) } : {}) } }
        : roll < 0.8
          ? { name: 'propose_desk_change', input: { window_id: target, ...(random() < 0.7 ? { expression: pick(EXPRESSIONS) } : {}), ...(random() < 0.5 ? { title: pick(TITLES) } : {}) } }
          : { name: 'propose_desk_removal', input: { window_id: target } }
      const moves = random() < 0.4 && windows.length > 0
      const mover = moves ? pick(windows).id : ''
      let seen: WindowSpec[] = []
      const approval = gate(() => {
        if (moves) state.layout = { ...state.layout, windows: state.layout.windows.map((spec) => (spec.id === mover ? { ...spec, x: spec.x + 2, y: spec.y + 1 } : spec)) }
        seen = structuredClone(state.layout.windows)
        return true
      })
      const before = structuredClone(state.layout.windows)
      const result = await call(bridge, approval.value, request.name, request.input)
      const context = `seed ${seed}: ${JSON.stringify(request)}`
      if (!approval.asked.length) {
        expect(state.layout.windows, context).toEqual(before)
        continue
      }
      const lines = approval.asked[0]!.changes!
      if (result.error) {
        // Ended: the Desk stays as the person left it.
        expect(state.layout.windows, context).toEqual(seen)
        ended += 1
        continue
      }
      applied += 1
      const found = difference(seen, state.layout.windows)
      expect(new Set(found.map(([id]) => id)).size, context).toBe(1)
      const places = new Set(found.map(([, place]) => place))
      const named = new Set(lines.map((line) => GROUP_OF[line.slice(0, line.indexOf(':'))]))
      expect(named, `${context}\n${lines.join('\n')}`).toEqual(places)
      expect(lines.every((line) => line.slice(0, line.indexOf(':')) in GROUP_OF), context).toBe(true)
      // A move the person made meanwhile is never undone.
      if (moves && state.layout.windows.some((spec) => spec.id === mover)) {
        const kept = seen.find((spec) => spec.id === mover)!
        expect(state.layout.windows.find((spec) => spec.id === mover), context).toMatchObject({ x: kept.x, y: kept.y })
      }
    }
    // The seeds reach both outcomes often enough to mean something.
    expect(applied).toBeGreaterThan(100)
    expect(ended).toBeGreaterThan(0)
  })
})
