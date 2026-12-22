import { describe, expect, it } from 'vitest'
import type { AppletChoicesView } from '../../src/lib/assistant/appletTools'
import { draftView, nameInput } from '../../src/lib/applets/draft'
import { newSpec } from '../../src/lib/applets/spec'
import { accessWords, changed, changeLines, FORM_FIELDS, KIND_CHOICES, NEW_DATASET, type BuilderState, type ChangeContext, type ChangePart, type PartNames } from '../../src/lib/applets/steps'
import { readTable, type FileTable } from '../../src/lib/applets/table'
import { starterFiles } from '../../src/lib/applets/web'
import { answersOf, appletStep, appletTurn, STAGES, type Answer, type Stage } from './applet'
import type { Done, Turn } from './script'

const CSV = `sample_id,condition,replicate,yield_g,collected\n${Array.from({ length: 30 }, (_, index) => `S${index % 24},${['control', 'drought', 'heat'][index % 3]},${(index % 3) + 1},${10 + index},2026-0${(index % 9) + 1}-1${index % 9}`).join('\n')}\n`
const TSV = `gene_id\tsample\tcount\ttpm\n${Array.from({ length: 20 }, (_, index) => `G${index}\tS${index % 4}\t${index * 7}\t${(index * 1.5).toFixed(1)}`).join('\n')}\n`
const TABLES: Record<string, FileTable> = { 'metadata/samples.csv': readTable(CSV, 'samples.csv') as FileTable, 'processed/S01_counts.tsv': readTable(TSV, 'S01_counts.tsv') as FileTable }
const FILES = [{ key: 'metadata/samples.csv', bucket: 'images' }, { key: 'processed/S01_counts.tsv', bucket: 'images' }]
const HOSTS: Record<string, { name: string; domain: string }> = { 'peer-1': { name: 'Giessen main', domain: 'apps.example.org' }, 'peer-2': { name: 'Marburg storage', domain: 'apps.marburg.example.org' } }
const NAMES: PartNames = {
  group: 'Plant genomics',
  workflow: (id) => ({ wf1: 'Read check' })[id] ?? null,
  dataset: (id) => ({ d1: 'Applet source', d2: 'Field notes' })[id] ?? null,
  host: (node) => HOSTS[node ?? 'peer-1'] ?? null,
}
const CHOICES: AppletChoicesView = {
  kinds: Object.entries(KIND_CHOICES).map(([kind, words]) => ({ kind, words })),
  buckets: ['images', 'reads'],
  chart_types: [],
  form_fields: [...FORM_FIELDS],
  files_per_upload: [1, 2],
  workflows_with_applet_trigger: [{ workflow_id: 'wf1', name: 'Read check' }],
  access: Object.entries(accessWords('Plant genomics')).map(([access, words]) => ({ access, words })),
  new_dataset: true,
  datasets: [{ dataset_id: 'd1', name: 'Applet source' }, { dataset_id: 'd2', name: 'Field notes' }],
  nodes: [{ node_id: 'peer-1', name: 'Giessen main', applet_domain: 'apps.example.org' }, { node_id: 'peer-2', name: 'Marburg storage', applet_domain: 'apps.marburg.example.org' }],
}
const PARTS: Record<string, ChangePart> = { set_applet_data: 'data', set_applet_files: 'files', set_applet_look: 'look', set_applet_access: 'access', set_applet_name: 'name' }

const tableOf = (state: BuilderState) => (state.spec.source?.type === 'file' ? TABLES[state.spec.source.key] ?? null : null)
const view = (state: BuilderState) => draftView(state, { table: tableOf(state), reading: 'ready', problem: null, names: NAMES, host: { peer: 'peer-1', name: 'Giessen main' }, undoable: 0, problems: [] })

/** The test's own account of what differs: the raw value of each place, present only where it applies. */
function raw(state: BuilderState): Record<string, unknown> {
  const { spec } = state
  const out: Record<string, unknown> = { 'What it does': spec.kind, Access: spec.access }
  if (spec.kind === 'chart' || spec.kind === 'table') {
    out.File = spec.source?.type === 'file' ? `${spec.source.bucket}|${spec.source.key}` : null
    out['People may filter by'] = spec.filters
  }
  if (spec.kind === 'chart' && spec.chart) Object.assign(out, { Chart: spec.chart.type, Across: spec.chart.x, Value: spec.chart.y, 'Split by': spec.chart.split ?? 'none' })
  if (spec.kind === 'table') out.Columns = spec.columns
  if (spec.kind === 'form' && spec.form) {
    Object.assign(out, { 'Uploads go to': spec.form.bucket, Folder: spec.form.prefix, 'Starts for each upload': spec.form.automation ?? 'none', 'People fill in': spec.form.fields, 'Files per upload': spec.form.files })
  }
  const host = state.node ?? 'peer-1'
  Object.assign(out, { Name: state.name || null, Address: state.slug ? `${state.slug}|${host}` : null, 'Source kept in': state.dataset, Node: host })
  return out
}

/** The files of a web app that differ, each a place of its own once both states are apps. */
function differingFiles(before: BuilderState, after: BuilderState): string[] {
  if (after.spec.kind !== 'app' && before.spec.kind !== 'app') return []
  if (after.spec.kind !== before.spec.kind) return ['Files']
  const [left, right] = [before, after].map((state) => state.files ?? starterFiles(after.name)) as [Record<string, string>, Record<string, string>]
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].filter((path) => left[path] !== right[path])
}

function differing(before: BuilderState, after: BuilderState): string[] {
  const left = raw(before)
  const right = raw(after)
  return [...differingFiles(before, after), ...new Set([...Object.keys(left), ...Object.keys(right)])].filter((place) => !(place in left || place in right) || JSON.stringify(left[place] ?? null) !== JSON.stringify(right[place] ?? null)).sort()
}

function context(state: BuilderState, read: ChangeContext['read'] = null): ChangeContext {
  return { table: tableOf(state), read, buckets: ['images', 'reads'], starters: ['wf1'], datasets: ['d1', 'd2'], hosts: [{ nodeId: null, peer: 'peer-1' }, { nodeId: 'peer-2', peer: 'peer-2' }], slugTyped: false, newDataset: true }
}

/** Applies one answer as the builder does; an answer that leads to the file question offers each file. */
function outcomes(state: BuilderState, answer: Answer): Array<{ label: string; next: BuilderState }> {
  if ('ask' in answer.call) {
    const kind = answer.call.kind
    return answersOf('file', { ...view(state), kind }, CHOICES, FILES).flatMap((file) => outcomes(state, file).map((entry) => ({ label: `${answer.label}, ${entry.label}`, next: entry.next })))
  }
  const { name, input } = answer.call
  const key = typeof input.key === 'string' ? input.key : null
  const read = key ? { source: { type: 'file' as const, bucket: String(input.bucket), key, node: null }, table: TABLES[key]! } : null
  const next = changed(state, PARTS[name]!, name === 'set_applet_name' ? nameInput(input) : input, context(state, read))
  if (typeof next === 'string') throw new Error(`${answer.label}: ${next}`)
  return [{ label: answer.label, next }]
}

function checked(state: BuilderState, stage: Stage, seen: string[]): BuilderState[] {
  return answersOf(stage, view(state), CHOICES, FILES).flatMap((answer) => outcomes(state, answer).map(({ label, next }) => {
    const lines = changeLines(state, next, NAMES)
    const places = lines.map((line) => line.slice(0, line.indexOf(':'))).sort()
    expect(places, `${stage}: ${label}`).toEqual(differing(state, next))
    seen.push(`${stage}: ${label}`)
    return next
  }))
}

const start: BuilderState = { spec: newSpec(), name: '', slug: '', dataset: null, node: null, files: null }

describe('what the person reads before applying a part is exactly what applying changes', () => {
  for (const path of ['app', 'chart', 'table', 'form'] as const) {
    it(`holds for every answer of every step of a ${path}, and for every later change of an earlier step`, () => {
      const seen: string[] = []
      let state = start
      const asked: Stage[] = []
      for (const stage of STAGES.filter((entry) => entry !== 'done')) {
        const offered = answersOf(stage, view(state), CHOICES, FILES)
        if (!offered.length || (stage === 'file' && (path === 'form' || path === 'app')) || ((stage === 'bucket' || stage === 'starts') && path !== 'form')) continue
        const nexts = checked(state, stage, seen)
        asked.push(stage)
        // Forward with the kind of this path, else the first answer.
        state = stage === 'kind' ? outcomes(state, offered.find((entry) => entry.label === KIND_CHOICES[path])!)[0]!.next : nexts[0]!
      }
      expect(state.name && state.dataset).toBeTruthy()
      // Each earlier step changed afterwards, with each of its answers, from the finished applet.
      for (const stage of asked) checked(state, stage, seen)
      expect(seen.length).toBeGreaterThan(30)
    })
  }
})

describe('where the files are kept', () => {
  it('proposes a new Dataset first and says what a Dataset that exists takes on', () => {
    const at: BuilderState = { ...start, dataset: NEW_DATASET }
    const answers = answersOf('dataset', view(at), CHOICES, FILES)
    expect(answers.map((entry) => entry.label)).toEqual(['A new Dataset for its files', 'Applet source', 'Field notes'])
    const [kept] = outcomes(at, answers[1]!)
    expect(changeLines(at, kept!.next, NAMES)).toEqual(['Source kept in: Applet source, its files join its history, was A new Dataset for its files'])
    expect(changed(at, 'name', { dataset: NEW_DATASET }, { ...context(at), newDataset: false })).toBe('This person may not create a Dataset in the group. Choose a Dataset they may change.')
  })
})

function turn(asked: string, done: Done[], previous = ''): Turn {
  return { asked, done, first: false, previous, tools: new Set(['read_applet_draft', 'list_applet_choices', 'find_applet_files', 'set_applet_data', 'set_applet_files', 'set_applet_look', 'set_applet_access', 'set_applet_name', 'undo_applet_change', 'ask_question']), now: 0 }
}

describe('the scripted assistant of the applet builder', () => {
  const draft = view(start)
  const base: Done[] = [{ name: 'read_applet_draft', input: {}, output: draft }, { name: 'list_applet_choices', input: {}, output: CHOICES }]

  it('reads the draft and the choices, then asks what the applet should do', () => {
    expect(appletTurn(turn('Help me build this applet.', []))).toBe(true)
    expect(appletStep(turn('Help me build this applet.', [])).call?.name).toBe('read_applet_draft')
    const step = appletStep(turn('Help me build this applet.', base))
    expect(step.call).toMatchObject({ name: 'ask_question', input: { question: 'What should the applet do?', answers: Object.values(KIND_CHOICES) } })
  })

  it('takes a typed answer to the question the last reply asked, as after a reload', () => {
    const step = appletStep(turn('an upload form', base, 'What should the applet do?'))
    expect(step.call).toEqual({ name: 'set_applet_data', input: { kind: 'form' } })
  })

  it('asks the next open part from the draft when the person says go on, as after a reload', () => {
    const at: BuilderState = { ...start, spec: { ...newSpec(), kind: 'form', access: 'group_members', form: { bucket: 'reads', prefix: 'uploads/', start: null, automation: null, fields: ['Sample name'], files: 1 } } }
    const done: Done[] = [{ name: 'read_applet_draft', input: {}, output: view(at) }, base[1]!]
    expect(appletStep(turn('Go on', done, 'Who may open it once it is approved?')).call).toMatchObject({ name: 'ask_question', input: { question: expect.stringMatching(/^Where should its files be kept\? A new Dataset keeps them apart/) } })
    // A reload ends the turn, so the model may have no earlier reply at all: the draft alone decides.
    expect(appletStep(turn('Go on', done, '')).call).toMatchObject({ name: 'ask_question', input: { question: expect.stringMatching(/^Where should its files be kept\? A new Dataset keeps them apart/) } })
  })

  it('asks an earlier part again when the person wants to change it, and goes on where it was after', () => {
    const at: BuilderState = { ...start, spec: { ...newSpec(), kind: 'form', form: { bucket: 'reads', prefix: 'uploads/', start: null, automation: null, fields: ['Sample name'], files: 1 } } }
    const done: Done[] = [{ name: 'read_applet_draft', input: {}, output: view(at) }, base[1]!]
    const step = appletStep(turn('Change who may open it', done, 'Where should its files be kept?'))
    expect(step.call).toMatchObject({ name: 'ask_question', input: { question: 'Who may open it once it is approved? Then I go on with where its files are kept.' } })
    const applied = view({ ...at, spec: { ...at.spec, access: 'public' } })
    const after = appletStep(turn('', [...done, { name: 'ask_question', input: step.call!.input, output: { answer: 'Anyone with the address' } }, { name: 'set_applet_access', input: { access: 'public' }, output: { applied: ['Access: Anyone with the address'], draft: applied } }]))
    expect(after.text).toContain('Applied: Access: Anyone with the address')
    expect(after.call).toMatchObject({ name: 'ask_question', input: { question: expect.stringMatching(/^Where should its files be kept\? A new Dataset keeps them apart/) } })
  })
})
