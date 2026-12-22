// The scripted example's part of "Build with the assistant" in the applet builder. It reads the draft
// with the builder's tools, asks one question at a time through ask_question, and proposes one change
// per answer as a model would. Any earlier answer can be changed ("change the chart"), and Undo works.
import { DENIAL_MESSAGE } from '../../src/lib/assistant/types'
import type { AppletChoicesView, AppletDraftView } from '../../src/lib/assistant/appletTools'
import { NEW_DATASET, NEW_DATASET_WORDS } from '../../src/lib/applets/steps'
import { chartProposals, type ColumnKind, type FileTable } from '../../src/lib/applets/table'
import { gcPlot, starterPage } from './webapp'
import type { Done, Step, Turn } from './script'

type Input = Record<string, unknown>

export const STAGES = ['kind', 'file', 'bucket', 'starts', 'look', 'access', 'dataset', 'name', 'done'] as const
export type Stage = typeof STAGES[number]

/** The first words of each question; the question asked last says where the conversation stands. */
export const QUESTIONS: Record<Stage, string> = {
  kind: 'What should the applet do?',
  file: 'Which file should it show?',
  bucket: 'Where should the uploads go?',
  starts: 'Which workflow should start for each upload?',
  look: 'What should people see?',
  access: 'Who may open it once it is approved?',
  dataset: 'Where should its files be kept?',
  name: 'What should it be called?',
  done: 'The applet is ready',
}
const TOPICS: Record<Stage, string> = {
  kind: 'what it does', file: 'the file', bucket: 'where uploads go', starts: 'the workflow', look: 'what people see',
  access: 'who may open it', dataset: 'where its files are kept', name: 'the name', done: 'saving it',
}
const RESUME = /Then I go on with ([a-z ]+)\./
const MARKS = [...Object.values(QUESTIONS), 'Applied:', 'You declined the change', 'Then I go on with']
const START = /\b(build this applet|help me build (this|an|my) applet)\b/i
const GO_ON = /^\s*(go on|continue|next)\b/i
const WRITES = new Set(['set_applet_data', 'set_applet_files', 'set_applet_look', 'set_applet_access', 'set_applet_name', 'undo_applet_change'])
const MAX_ANSWERS = 5
const ASK = 'ask_question'
/** The two web apps the example writes, each as whole files. */
const WEB_APPS: Array<[string, Array<{ path: string; content: string }>]> = [
  ['Count the bases of a sequence', [{ path: 'index.html', content: starterPage('Sequence counter') }]],
  ['Draw the GC content along a sequence', gcPlot()],
]
const FORM_FIELDS: Array<[string, string[]]> = [
  ['Sample name', ['Sample name']],
  ['Sample name and notes', ['Sample name', 'Notes']],
  ['Sample name, notes and contact email', ['Sample name', 'Notes', 'Contact email']],
  ['Nothing but the files', []],
]
/** Words that name each part when the person asks to change it, checked in this order. */
const TOPIC_WORDS: Array<[Stage, RegExp]> = [
  ['kind', /\b(what it does|kind)\b/i],
  ['starts', /\bworkflow\b/i],
  ['bucket', /\b(uploads? go|bucket)\b/i],
  ['file', /\b(file|data)\b/i],
  ['look', /\b(chart|columns?|look|what people see|fields?)\b/i],
  ['access', /\b(who|open|access)\b/i],
  ['dataset', /\b(dataset|source|kept)\b/i],
  ['name', /\b(name|address|called)\b/i],
]

export interface Answer {
  label: string
  /** The change this answer proposes, or the next question it leads to without a change. */
  call: { name: string; input: Input } | { ask: 'file'; kind: 'chart' | 'table' }
}

/** Whether this turn belongs to the applet builder's conversation. */
export function appletTurn(turn: Turn): boolean {
  if (!turn.tools.has('read_applet_draft')) return false
  return START.test(turn.asked) || GO_ON.test(turn.asked) || /\b(change|undo)\b/i.test(turn.asked) || MARKS.some((mark) => (turn.previous ?? '').includes(mark))
}

const same = (left: Input, right: Input) => JSON.stringify(left) === JSON.stringify(right)
const call = (name: string, input: Input, text = ''): Step => ({ text, call: { name, input } })
const say = (text: string): Step => ({ text })

function escaped(value: unknown): string {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/([`*_[\]()<>#|\\])/g, '\\$1').slice(0, 300)
}

function result(turn: Turn, name: string, input: Input): any {
  return turn.done.find((entry) => entry.name === name && same(entry.input, input))?.output
}

/** The answer the person picked or typed: its number, its words, or the start of its words. */
function picked(given: string, labels: string[]): number | null {
  const text = given.trim().toLowerCase().replace(/[.!]+$/, '')
  if (!text) return null
  const number = /^(\d+)$/.exec(text)?.[1]
  if (number && Number(number) >= 1 && Number(number) <= labels.length) return Number(number) - 1
  const lower = labels.map((label) => label.toLowerCase())
  const exact = lower.indexOf(text)
  if (exact >= 0) return exact
  const found = lower.findIndex((label) => label.startsWith(text))
  return found >= 0 ? found : null
}

const listed = <T>(value: T[] | string | undefined): T[] => (Array.isArray(value) ? value : [])

/** The stage of the question in a text; the last one named wins. */
function reachedOf(text: string): Stage | null {
  let found: Stage | null = null
  let at = -1
  for (const stage of STAGES) {
    const index = text.lastIndexOf(stage === 'file' ? 'Which file should' : QUESTIONS[stage])
    if (index > at) {
      at = index
      found = stage
    }
  }
  return found
}

function resumeOf(text: string): Stage | null {
  const topic = RESUME.exec(text)?.[1]
  return (Object.keys(TOPICS) as Stage[]).find((stage) => TOPICS[stage] === topic) ?? null
}

function applies(stage: Stage, draft: AppletDraftView): boolean {
  if (stage === 'file') return draft.kind === 'chart' || draft.kind === 'table'
  if (stage === 'bucket' || stage === 'starts') return draft.kind === 'form'
  if (stage === 'look') return Boolean(draft.kind)
  return true
}

/** Whether the draft holds this part already, for the parts that have no default. */
function has(stage: Stage, draft: AppletDraftView): boolean {
  if (stage === 'kind') return Boolean(draft.kind)
  if (stage === 'file') return Boolean(draft.file)
  if (stage === 'bucket') return Boolean(draft.form?.bucket)
  if (stage === 'look') return !draft.app_starter
  if (stage === 'dataset') return Boolean(draft.dataset)
  if (stage === 'name') return Boolean(draft.name)
  return false
}
const CORE: Stage[] = ['kind', 'file', 'bucket']

/** The next stage after `from`: one without a default is asked only when the draft lacks it. */
function after(from: Stage, draft: AppletDraftView): Stage {
  const missing = CORE.find((stage) => applies(stage, draft) && !has(stage, draft))
  if (missing) return missing
  const start = STAGES.indexOf(from) + 1
  return STAGES.slice(start).find((stage) => stage === 'done' || (applies(stage, draft) && !(stage === 'name' && has(stage, draft)))) ?? 'done'
}

/** The first part the draft lacks, when nothing says where the conversation stands. */
function firstOpen(draft: AppletDraftView): Stage {
  return STAGES.find((stage) => stage === 'done' || (applies(stage, draft) && ['kind', 'file', 'bucket', 'look', 'dataset', 'name'].includes(stage) && !has(stage, draft))) ?? 'done'
}

function tableOf(draft: AppletDraftView): FileTable {
  const kinds: Record<string, ColumnKind> = { number: 'number', 'whole number': 'whole', time: 'time', text: 'text' }
  return { columns: draft.columns.map((column) => ({ name: column.name, kind: kinds[column.kind] ?? 'text', distinct: column.values })), rows: [], skipped: 0, bytes: 0 }
}

function names(draft: AppletDraftView): string[] {
  const words = (value: string) => value.replace(/[_-]+/g, ' ').trim()
  const cap = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
  if (draft.chart) return [cap(`${words(draft.chart.y)} per ${words(draft.chart.x)}`), cap(`${words(draft.chart.y)} chart`)]
  if (draft.kind === 'table' && draft.file) return [cap(`${words(draft.file.key.split('/').pop()!.replace(/\.[^.]+$/, ''))} table`), 'Sample table']
  if (draft.kind === 'app') return ['Sequence tools', 'Sequence counter']
  if (draft.form?.bucket) return [`Upload to ${draft.form.bucket}`, draft.form.files === 2 ? 'Read pair upload' : 'File upload']
  return ['New applet']
}

/** Every answer a stage offers and the change each proposes; the question shows their labels. */
export function answersOf(stage: Stage, draft: AppletDraftView, choices: AppletChoicesView, files: Array<{ key: string; bucket: string }>): Answer[] {
  switch (stage) {
    case 'kind':
      return choices.kinds.map((entry) => ({
        label: entry.words,
        call: entry.kind === 'form' || entry.kind === 'app' || draft.file ? { name: 'set_applet_data', input: { kind: entry.kind } } : { ask: 'file' as const, kind: entry.kind as 'chart' | 'table' },
      }))
    case 'file':
      return files.map((file) => ({ label: `${file.key} in ${file.bucket}`, call: { name: 'set_applet_data', input: { kind: draft.kind === 'table' ? 'table' : 'chart', bucket: file.bucket, key: file.key } } }))
    case 'bucket':
      return listed(choices.buckets).map((bucket) => ({ label: bucket, call: { name: 'set_applet_data', input: { kind: 'form', bucket } } }))
    case 'starts':
      return [
        ...listed(choices.workflows_with_applet_trigger).map((entry) => ({ label: entry.name, call: { name: 'set_applet_data', input: { kind: 'form', starts: entry.workflow_id } } })),
        { label: 'Start nothing', call: { name: 'set_applet_data', input: { kind: 'form', starts: null } } },
      ]
    case 'look': {
      if (draft.kind === 'app') return WEB_APPS.map(([label, set]) => ({ label, call: { name: 'set_applet_files', input: { set } } }))
      if (draft.kind === 'form') return FORM_FIELDS.map(([label, fields]) => ({ label, call: { name: 'set_applet_look', input: { fields } } }))
      const columns = draft.columns.map((column) => column.name)
      if (draft.kind === 'table') {
        return [
          { label: `All ${columns.length} columns`, call: { name: 'set_applet_look', input: { columns } } },
          ...(columns.length > 1 ? [{ label: `All but ${columns[0]}`, call: { name: 'set_applet_look', input: { columns: columns.slice(1) } } }] : []),
          ...(columns.length > 2 ? [{ label: `Only ${columns[0]} and ${columns[1]}`, call: { name: 'set_applet_look', input: { columns: columns.slice(0, 2) } } }] : []),
        ]
      }
      return chartProposals(tableOf(draft)).map((entry) => ({ label: entry.label, call: { name: 'set_applet_look', input: { chart: { ...entry.chart } } } }))
    }
    case 'access':
      return choices.access.map((entry) => ({ label: entry.words, call: { name: 'set_applet_access', input: { access: entry.access } } }))
    case 'dataset':
      return [
        ...(choices.new_dataset ? [{ label: NEW_DATASET_WORDS, call: { name: 'set_applet_name', input: { dataset_id: NEW_DATASET } } }] : []),
        ...listed(choices.datasets).map((entry) => ({ label: entry.name, call: { name: 'set_applet_name', input: { dataset_id: entry.dataset_id } } })),
      ]
    case 'name':
      return names(draft).map((name) => ({ label: name, call: { name: 'set_applet_name', input: { name } } }))
    case 'done':
      return []
  }
}

/** A typed answer that is no proposed one: a file path, a chart in words, a name. */
function typedAnswer(stage: Stage, given: string, draft: AppletDraftView, choices: AppletChoicesView, files: Array<{ key: string; bucket: string }>): Answer | null {
  const text = given.trim().replace(/[.!]+$/, '')
  if (stage === 'kind') {
    const kind = /\b(upload|form)/i.test(text) ? 'form' : /\btable\b/i.test(text) ? 'table' : /\b(chart|plot|graph)\b/i.test(text) ? 'chart' : /\b(app|web ?site|site)\b/i.test(text) ? 'app' : null
    return kind ? answersOf('kind', draft, choices, files).find((entry) => 'name' in entry.call ? entry.call.input.kind === kind : entry.call.kind === kind) ?? null : null
  }
  if (stage === 'file') {
    const words = /^(\S+\.(?:csv|tsv)) in (\S+)$/i.exec(text)
    const path = /^([^/\s]+)\/(\S+\.(?:csv|tsv))$/i.exec(text)
    const target = words ? { key: words[1]!, bucket: words[2]! } : path && listed(choices.buckets).includes(path[1]!) ? { bucket: path[1]!, key: path[2]! } : files.find((file) => file.key === text)
    return target ? { label: text, call: { name: 'set_applet_data', input: { kind: draft.kind === 'table' ? 'table' : 'chart', bucket: target.bucket, key: target.key } } } : null
  }
  if (stage === 'look' && draft.kind === 'chart') {
    const type = /\bline\b/i.test(text) ? 'line' : /\bbar\b/i.test(text) ? 'bar' : /\bscatter\b/i.test(text) ? 'scatter' : null
    const named = draft.columns.map((column) => column.name).filter((name) => new RegExp(`\\b${name}\\b`, 'i').test(text))
    const y = named.find((name) => ['number', 'whole number'].includes(draft.columns.find((column) => column.name === name)!.kind))
    const x = named.find((name) => name !== y)
    return type && x && y ? { label: text, call: { name: 'set_applet_look', input: { chart: { type, x, y, split: null } } } } : null
  }
  if (stage === 'name' && text.length > 0 && text.length <= 120) return { label: text, call: { name: 'set_applet_name', input: { name: text } } }
  return null
}

function done(draft: AppletDraftView): string {
  return `${QUESTIONS.done}${draft.name ? `: ${escaped(draft.name)}` : ''}. Nothing is made yet. Save makes it on its node as a private applet with version 1. Who may open it takes effect once a group admin approves it.`
}

/** The files the file question offers: CSV first, from the first bucket that holds any. */
function filesOf(turn: Turn, choices: AppletChoicesView): { files: Array<{ key: string; bucket: string }>; need: Step | null } {
  const files: Array<{ key: string; bucket: string }> = []
  for (const bucket of listed(choices.buckets)) {
    const found = result(turn, 'find_applet_files', { bucket })
    if (found === undefined) return { files, need: call('find_applet_files', { bucket }) }
    const keys = listed<{ key: string }>(found.files).map((file) => file.key).sort((left, right) => Number(right.endsWith('.csv')) - Number(left.endsWith('.csv')) || left.localeCompare(right))
    files.push(...keys.map((key) => ({ key, bucket })))
    if (files.length >= MAX_ANSWERS) break
  }
  return { files: files.slice(0, MAX_ANSWERS), need: null }
}

/** Asks the question of a stage, with `lead` before it and where it goes on after, when that is not next. */
function ask(turn: Turn, stage: Stage, draft: AppletDraftView, choices: AppletChoicesView, lead: string, resume: Stage | null = null): Step {
  if (stage === 'done') return say(lead ? `${lead}\n\n${done(draft)}` : done(draft))
  const { files, need } = stage === 'file' ? filesOf(turn, choices) : { files: [], need: null }
  if (need) return need
  const answers = answersOf(stage, draft, choices, files).slice(0, MAX_ANSWERS)
  if (!answers.length && stage === 'file') return say(`${lead ? `${lead}\n\n` : ''}No bucket of this group holds a CSV or TSV file, so there is nothing to show yet. Upload one, or build an upload form instead.`)
  const kind = stage === 'file' ? (draft.kind === 'table' ? 'table' : 'chart') : ''
  const words = stage === 'file' ? `Which file should the ${kind} show? It shows the rows as they are now; new rows need a new version.`
    : stage === 'dataset' ? `${QUESTIONS.dataset} A new Dataset keeps them apart. In a Dataset that exists, its files and every later change join that Dataset's history.`
      : stage === 'name' ? `${QUESTIONS.name} You can change it later.` : QUESTIONS[stage]
  const free = ['file', 'name', 'look'].includes(stage) || answers.length === 0
  return call(ASK, { question: `${words}${resume ? ` Then I go on with ${TOPICS[resume]}.` : ''}`, answers: answers.map((entry) => entry.label), free }, lead)
}

function outcomeOf(written: Done): { lead: string; draft?: AppletDraftView; nothing?: boolean } {
  const output = written.output ?? {}
  if (output.error === DENIAL_MESSAGE) return { lead: 'You declined the change, so nothing changed.' }
  if (typeof output.error === 'string' && output.error.includes('changes nothing')) return { lead: 'That is how it is already.', nothing: true }
  if (typeof output.error === 'string') return { lead: `The builder refused the change, so nothing changed. Its reason, as data: "${escaped(output.error)}"` }
  const lines: string[] = Array.isArray(output.applied) ? output.applied.map(String) : []
  return { lead: `Applied: ${lines.map(escaped).join('; ')}`, draft: output.draft }
}

const lastIndex = (turn: Turn, test: (entry: Done) => boolean) => turn.done.map(test).lastIndexOf(true)

/** The next step of the applet builder's conversation for this turn. */
export function appletStep(turn: Turn): Step {
  const read = result(turn, 'read_applet_draft', {})
  if (read === undefined) return call('read_applet_draft', {})
  let draft: AppletDraftView = [...turn.done].reverse().find((entry) => WRITES.has(entry.name) && entry.output?.draft)?.output.draft ?? read
  if (typeof (draft as unknown as Input).error === 'string') return say('The builder did not answer, so I cannot read the applet.')
  const choices: AppletChoicesView | undefined = result(turn, 'list_applet_choices', {})
  if (choices === undefined) return call('list_applet_choices', {})

  const asked = lastIndex(turn, (entry) => entry.name === ASK)
  const wrote = lastIndex(turn, (entry) => WRITES.has(entry.name))
  const starting = asked < 0 && wrote < 0 && START.test(turn.asked)
  // The question open in this turn, else the one the last reply asked.
  const question = asked >= 0 ? String(turn.done[asked]!.input.question ?? '') : starting ? '' : turn.previous ?? ''
  const stage = reachedOf(question)
  const resume = resumeOf(question)
  // The file question carries the kind it was asked for, which the draft has not taken yet.
  const fileKind = /Which file should the (chart|table) show/.exec(question)?.[1]
  if (stage === 'file' && fileKind && draft.kind !== fileKind) draft = { ...draft, kind: fileKind }
  const next = (from: Stage) => (resume ? after(STAGES[Math.max(0, STAGES.indexOf(resume) - 1)]!, draft) : after(from, draft))

  if (wrote > asked) {
    const outcome = outcomeOf(turn.done[wrote]!)
    draft = outcome.draft ?? draft
    if (!outcome.draft && !outcome.nothing) return ask(turn, stage ?? 'kind', draft, choices, outcome.lead, resume)
    return ask(turn, next(stage ?? 'kind'), draft, choices, outcome.lead)
  }
  const answer = asked >= 0 ? turn.done[asked]!.output?.answer : starting ? null : turn.asked
  if (asked >= 0 && typeof answer !== 'string') return say('The question was not answered, so nothing changed.')
  if (starting || answer === null) return ask(turn, firstOpen(draft), draft, choices, '')

  if (/^\s*undo\b/i.test(answer)) return draft.undoable ? call('undo_applet_change', {}) : ask(turn, stage ?? 'kind', draft, choices, 'There is no change of mine to take back.')
  if (/\bchange\b/i.test(answer)) {
    const topic = TOPIC_WORDS.find(([part, words]) => words.test(answer) && applies(part, draft))?.[0]
    if (topic) {
      const now = draft.parts[{ kind: 0, file: 0, bucket: 0, starts: 0, look: 1, access: 2, dataset: 3, name: 3, done: 3 }[topic]]?.line ?? ''
      return ask(turn, topic, draft, choices, `Now: ${escaped(now)}.`, stage && stage !== topic ? stage : null)
    }
  }
  // "Go on" after a reload: the draft says what is done, so the next open part is asked again.
  if (GO_ON.test(answer)) return ask(turn, stage ? after(stage, draft) : firstOpen(draft), draft, choices, '')
  if (!stage) return ask(turn, firstOpen(draft), draft, choices, 'This example answers only the prepared answers.')
  const { files, need } = stage === 'file' ? filesOf(turn, choices) : { files: [], need: null }
  if (need) return need
  const offered = answersOf(stage, draft, choices, files)
  const index = picked(answer, offered.map((entry) => entry.label))
  const chosen = index === null ? typedAnswer(stage, answer, draft, choices, files) : offered[index]!
  if (!chosen) return ask(turn, stage, draft, choices, 'I could not match that to one of the answers.', resume)
  if ('ask' in chosen.call) return ask(turn, 'file', { ...draft, kind: chosen.call.kind }, choices, '', resume)
  return call(chosen.call.name, chosen.call.input)
}
