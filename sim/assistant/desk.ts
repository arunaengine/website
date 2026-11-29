// The scripted example's part on the Workbench's Desk. It reads the Desk and its sources with the Desk's
// tools and proposes one element or one change per request, as a model would: "count the failed runs",
// "also count the canceled ones", "undo", a table of a file, a question when the request leaves it open.
import { DENIAL_MESSAGE } from '../../src/lib/assistant/types'
import { IN_PROGRESS as PROGRESS_STATES } from '../../src/components/workbench/progress'
import type { DeskChoices, DeskFiles, DeskSource, DeskView } from '../../src/lib/assistant/deskTools'
import type { Done, Step, Turn } from './script'

type Input = Record<string, unknown>

/** Words of a request and the state a run then has, checked in this order. */
const STATES: Array<[RegExp, string]> = [
  [/\bfail/i, 'Failed'],
  [/\bcancel/i, 'Canceled'],
  [/\bcomplet|\bfinished|\bsucce/i, 'Completed'],
  [/\bin progress\b|\brunning\b/i, 'Running'],
  [/\bqueue|\bwaiting\b/i, 'Queued'],
]
const IN_PROGRESS = /\bin progress\b/i
/** Things no element of the Desk shows. */
const CANNOT = /\b(weather|maps?|heat ?maps?|videos?|photos?|pictures?|e-?mails?|news|stocks?)\b/i
const UNDO = /\b(undo|take (it|that|this) back)\b/i
const REMOVE = /\b(remove|delete)\b/i
const COUNT = /\b(count|how many|number of)\b/i
const TABLE = /\btable\b/i
const FILE = /([\w./-]+\.(?:tsv|csv))\b/i
const CHANGE = /^\s*change what .+ shows:|\b(also|instead|only|change)\b/i
const BUILD = /\b(add|build|make|put|show|element|number)\b/i
const QUESTION = 'What should the new element show?'
const WRITES = new Set(['propose_desk_element', 'propose_desk_change', 'propose_desk_removal', 'undo_desk_change'])

/** Whether this turn is one of the Desk's: its tools are there and the request is about its elements. */
export function deskTurn(turn: Turn): boolean {
  if (!turn.tools.has('read_desk')) return false
  return [CANNOT, UNDO, REMOVE, COUNT, TABLE, CHANGE, BUILD].some((words) => words.test(turn.asked)) || /`[^`]+`/.test(turn.asked)
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
const call = (name: string, input: Input, text = ''): Step => ({ text, call: { name, input } })
const say = (text: string): Step => ({ text })
const result = (turn: Turn, name: string, input: Input): any => turn.done.find((entry) => entry.name === name && same(entry.input, input))?.output
const plain = (value: unknown) => String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/([`*_[\]()<>#|\\])/g, '\\$1').slice(0, 300)
const quotedList = (values: string[]) => (values.length === 1 ? `= '${values[0]}'` : `in (${values.map((value) => `'${value}'`).join(', ')})`)
const runsOf = (states: string[]) => `count() from runs\nwhere state ${quotedList(states)}`
const titleOf = (states: string[]) => (same(states, [...PROGRESS_STATES]) ? 'Runs in progress' : `${states.join(' or ')} runs`.replace(/^(\w)(.*)$/, (_, first: string, rest: string) => first + rest.toLowerCase()))

function statesIn(text: string): string[] {
  if (IN_PROGRESS.test(text)) return [...PROGRESS_STATES]
  return STATES.filter(([words]) => words.test(text)).map(([, state]) => state)
}

/** The states an element's expression counts, from its own text. */
function countedStates(expression: string): string[] {
  const list = /state\s+in\s*\(([^)]*)\)/i.exec(expression)?.[1]
  if (list) return [...list.matchAll(/'([^']+)'/g)].map((match) => match[1]!)
  const one = /state\s*=\s*'([^']+)'/i.exec(expression)?.[1]
  return one ? [one] : []
}

/** What the last write of this turn answered: "Added:", "Changed:" or why nothing changed. */
function finished(done: Done): Step {
  const output = done.output
  if (output && typeof output === 'object' && typeof output.error === 'string') {
    if (output.error === DENIAL_MESSAGE) return say('You declined the change, so nothing changed on the Desk.')
    const quoted = /^The request was refused: (".*")$/s.exec(output.error)?.[1]
    const reason = quoted ? String(JSON.parse(quoted)) : output.error
    return say(`Nothing changed on the Desk. The Desk answered, as data: "${plain(reason)}"`)
  }
  const lines: string[] = Array.isArray(output?.applied) ? output.applied : []
  const lead = done.name === 'propose_desk_element' ? 'Added:' : done.name === 'propose_desk_removal' ? 'Removed:' : done.name === 'undo_desk_change' ? 'Taken back:' : 'Changed:'
  const shows = lines.find((line) => line.startsWith('It shows: '))
  return say(`${lead} ${plain(shows ? shows.slice('It shows: '.length) : lines[0] ?? 'the Desk')}.`)
}

/** The element a request is about: the attached one, one named by its title, or the last element. */
function targetOf(desk: DeskView, asked: string) {
  const elements = desk.windows.filter((entry) => entry.element)
  const attached = desk.attached && elements.find((entry) => entry.window_id === desk.attached!.window_id)
  if (attached) return attached
  // The longest title named wins: "Failed runs" is asked about, not a List called "Runs".
  const named = elements.filter((entry) => entry.title && asked.toLowerCase().includes(entry.title.toLowerCase())).sort((a, b) => b.title!.length - a.title!.length)[0]
  return named ?? elements.filter((entry) => entry.kind === 'number').at(-1) ?? elements.at(-1) ?? null
}

/** A Number of runs in these states, once the runs are read so the column is the source's own. */
function countRuns(turn: Turn, states: string[]): Step {
  const source = result(turn, 'read_desk_source', { source: 'runs' }) as DeskSource | { error: string } | undefined
  if (source === undefined) return call('read_desk_source', { source: 'runs' })
  if ('error' in source) return finished({ name: 'read_desk_source', input: {}, output: source })
  if (!source.columns.some((column) => column.name === 'state')) return say('The runs of this group have no state to count by.')
  return call('propose_desk_element', { kind: 'number', expression: runsOf(states), title: titleOf(states) })
}

/** A Table of a file named by its path, looked for in each bucket of the group. */
function fileTable(turn: Turn, path: string): Step {
  const choices = result(turn, 'list_desk_choices', {}) as DeskChoices | undefined
  if (choices === undefined) return call('list_desk_choices', {})
  const buckets = Array.isArray(choices.buckets) ? choices.buckets : []
  const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
  const name = path.split('/').pop()!.toLowerCase()
  for (const bucket of buckets) {
    const input = { bucket, folder }
    const files = result(turn, 'find_desk_files', input) as DeskFiles | { error: string } | undefined
    if (files === undefined) return call('find_desk_files', input)
    if ('error' in files) continue
    const hit = files.files.find((file) => file.name.toLowerCase() === name)
    if (hit) return call('propose_desk_element', { kind: 'table', expression: `select *\nfrom ${hit.source}\nlimit 10`, title: hit.name })
  }
  return say(`No bucket of this group that you can read holds ${plain(path)}, so I propose nothing.`)
}

/** The answers of the question when a request leaves open what to show; each is a real request. */
const ANSWERS: Array<[string, string[] | null]> = [
  ['How many runs failed', ['Failed']],
  ['How many runs are in progress', [...PROGRESS_STATES]],
  ['How many runs completed', ['Completed']],
  ['The ten runs that ended last', null],
]

export function deskStep(turn: Turn): Step {
  const writes = turn.done.filter((entry) => WRITES.has(entry.name))
  if (writes.length) return finished(writes.at(-1)!)
  const asked = turn.asked
  if (CANNOT.test(asked)) return say('The Desk cannot show that. Its elements show numbers, tables and lists worked out from your runs, workflow runs, notebook sessions, workflows, applets and Datasets of the group, and from the TSV and CSV files of its buckets.')

  const typed = /`([^`]+)`/.exec(asked)?.[1]
  if (typed) {
    const input = { kind: TABLE.test(asked) ? 'table' : 'number', expression: typed }
    return call('propose_desk_element', input)
  }

  const desk = result(turn, 'read_desk', {}) as DeskView | undefined
  if (desk === undefined) return call('read_desk', {})
  if (!desk.ready) return say('Your layouts are still being read. Ask again in a moment.')

  if (UNDO.test(asked)) return call('undo_desk_change', {})
  const target = targetOf(desk, asked)
  if (REMOVE.test(asked)) return target ? call('propose_desk_removal', { window_id: target.window_id }) : say('There is no element on this layout to remove.')

  const states = statesIn(asked.replace(/^\s*change what .+? shows:/i, ''))
  if (CHANGE.test(asked) && target && states.length) {
    const before = countedStates(target.element!.expression)
    const next = /\balso\b/i.test(asked) ? [...new Set([...before, ...states])] : states
    if (!/\bfrom runs\b/i.test(target.element!.expression)) return say(`${plain(target.title ?? target.kind_name)} does not count runs, so I cannot change which states it counts.`)
    return call('propose_desk_change', { window_id: target.window_id, expression: runsOf(next) })
  }
  const path = FILE.exec(asked)?.[1]
  if (path && TABLE.test(asked)) return fileTable(turn, path)
  if (COUNT.test(asked) && states.length) return countRuns(turn, states)

  // The request leaves open what to show: one question with proposed answers.
  const answered = result(turn, 'ask_question', { question: QUESTION, answers: ANSWERS.map(([label]) => label), free: false })
  if (answered === undefined) return call('ask_question', { question: QUESTION, answers: ANSWERS.map(([label]) => label), free: false })
  const answer = String(answered?.answer ?? '')
  const chosen = ANSWERS.find(([label]) => label === answer)
  if (!chosen) return say('I did not get an answer, so I propose nothing.')
  if (chosen[1]) return countRuns(turn, chosen[1])
  return call('propose_desk_element', { kind: 'table', expression: 'select name, state, ended\nfrom runs\nwhere ended is not empty\norder by ended desc\nlimit 10', title: 'Latest runs' })
}
