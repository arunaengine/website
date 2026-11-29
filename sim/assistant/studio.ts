// The scripted example's part of "Build with the assistant" in the Workflow Studio. It reads the
// draft with the Studio's tools, asks one question at a time through ask_question, and proposes one
// change per answer as a model would. It knows one conversation: a nightly check of new reads, with
// a schedule, a quality check tool, working days, a copy of the report and a limit.
import { DENIAL_MESSAGE } from '../../src/lib/assistant/types'
import type { Done, Step, Turn } from './script'

type Input = Record<string, unknown>

const STAGES = ['trigger', 'tool', 'days', 'copy', 'limit', 'name', 'done'] as const
type Stage = typeof STAGES[number]

/** The first words of each question; the one asked last says where the conversation stands. */
const QUESTIONS: Record<Stage, string> = {
  trigger: 'When at night should it start?',
  tool: 'Which check should run on the new reads?',
  days: 'On which days should it run?',
  copy: 'Where should a copy of the report go?',
  limit: 'How many runs may go on at once?',
  name: 'What should it be called?',
  done: 'The workflow is ready',
}
const MARKS = [...Object.values(QUESTIONS), 'Added:', 'Changed:', 'Removed:', 'You declined the change']
const START = /\b(every night|build (this|a) workflow|help me build)\b/i
const TIMES = ['02:00', '23:00', '04:00'].map((time) => `Every day at ${time}`)
const NO_DAYS = 'Every day, no condition'
const DAY_SETS: Array<{ label: string; days: string[] }> = [
  { label: 'Monday to Friday', days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
  { label: 'Monday to Saturday', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'] },
]
const AT_ONCE = [1, 2, 4]
const MAX_ANSWERS = 5
const SEARCH = { text: 'quality' }
const ASK = 'ask_question'

/** Whether this turn belongs to the Studio conversation. */
export function studioTurn(turn: Turn): boolean {
  if (!turn.tools.has('read_workflow_draft')) return false
  return START.test(turn.asked) || /\b(change|remove)\b/i.test(turn.asked) || MARKS.some((mark) => (turn.previous ?? '').includes(mark))
}

const same = (left: Input, right: Input) => JSON.stringify(left) === JSON.stringify(right)
const call = (name: string, input: Input, text = ''): Step => ({ text, call: { name, input } })
const say = (text: string): Step => ({ text })

/** A realm value or a portal sentence inside a reply: Markdown control characters lose their meaning. */
function escaped(value: unknown): string {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/([`*_[\]()<>#|\\])/g, '\\$1').slice(0, 300)
}

function result(turn: Turn, name: string, input: Input): any {
  return turn.done.find((entry) => entry.name === name && same(entry.input, input))?.output
}

/** The answer the person picked or typed: its number, its words, or the start of its words. */
function picked(given: string, answers: string[]): number | null {
  const text = given.trim().toLowerCase()
  if (!text) return null
  const number = /^(\d+)\.?$/.exec(text)?.[1]
  if (number && Number(number) >= 1 && Number(number) <= answers.length) return Number(number) - 1
  const labels = answers.map((answer) => answer.toLowerCase())
  const exact = labels.indexOf(text)
  if (exact >= 0) return exact
  const found = labels.findIndex((label) => text.includes(label) || label.startsWith(text))
  return found >= 0 ? found : null
}

/** Whether the draft has the part a stage asks for. */
function has(draft: any, stage: Stage): boolean {
  const conditions: any[] = draft.conditions?.items ?? []
  switch (stage) {
    case 'trigger': return (draft.triggers ?? []).some((trigger: any) => trigger.kind === 'schedule')
    case 'tool': return (draft.tools ?? []).length > 0
    case 'days': return conditions.some((item) => item.kind === 'weekdays')
    case 'copy': return (draft.steps ?? []).some((step: any) => step.kind === 'copy')
    case 'limit': return conditions.some((item) => item.kind === 'one_at_a_time')
    case 'name': return Boolean(draft.name)
    case 'done': return false
  }
}

/** The stage of the question in a text; the last one named wins. */
function reachedOf(text: string): number {
  return STAGES.reduce((reached, stage, index) => (text.includes(QUESTIONS[stage]) ? index : reached), 0)
}

/** The first part from `from` on that the draft still misses. */
function stageOf(draft: any, from: number): Stage {
  return STAGES.find((stage, index) => index >= from && !has(draft, stage)) ?? 'done'
}

const atOnceLabels = AT_ONCE.map((count) => (count === 1 ? 'One at a time' : `Up to ${count} at a time`))
const dayLabels = [...DAY_SETS.map((set) => set.label), NO_DAYS]
const toolsOf = (turn: Turn): any[] => result(turn, 'find_workflow_tools', SEARCH)?.tools ?? []
const toolLabels = (turn: Turn) => toolsOf(turn).map((tool) => `${tool.title} ${tool.version}`)

function names(draft: any): string[] {
  const tool = draft.tools?.[0] ? String(draft.tools[0].words).split(' ')[0] : ''
  return ['Nightly read check', `Read quality check${tool ? `, ${tool}` : ''}`]
}

function bucketsOf(choices: any): string[] {
  return Array.isArray(choices.buckets) ? choices.buckets.map(String) : []
}

function done(draft: any): string {
  return `${QUESTIONS.done}${draft.name ? `: ${escaped(draft.name)}` : ''}. Nothing is saved yet. Save version asks for the name, filled with this one; a workflow that starts by itself waits for a group admin to approve it.`
}

/** Asks the question of a stage, with `lead` before it; reads the catalog first where it is needed. */
function ask(turn: Turn, stage: Stage, draft: any, choices: any, lead: string): Step {
  const question = (text: string, answers: string[], free: boolean) => call(ASK, { question: text, answers: answers.slice(0, MAX_ANSWERS), free }, lead)
  switch (stage) {
    case 'trigger':
      return question(QUESTIONS.trigger, TIMES, true)
    case 'tool': {
      if (result(turn, 'find_workflow_tools', SEARCH) === undefined) return call('find_workflow_tools', SEARCH)
      const labels = toolLabels(turn)
      if (!labels.length) return say(`${lead ? `${lead}\n\n` : ''}The tool catalog of this group has no quality check, so I cannot add one. Add a tool from the palette instead.`)
      return question(QUESTIONS.tool, labels, false)
    }
    case 'days':
      return question(QUESTIONS.days, dayLabels, false)
    case 'copy': {
      const buckets = bucketsOf(choices)
      if (!buckets.length) return say(`${lead ? `${lead}\n\n` : ''}The buckets of the group are not known, so I cannot propose where the report goes. Add the copy step on the canvas.`)
      return question(QUESTIONS.copy, buckets, buckets.length > MAX_ANSWERS)
    }
    case 'limit':
      return question(QUESTIONS.limit, atOnceLabels, false)
    case 'name':
      return question(`${QUESTIONS.name} You can change it when you save.`, names(draft), true)
    case 'done':
      return say(lead ? `${lead}\n\n${done(draft)}` : done(draft))
  }
}

type Answer = Step | 'skip' | null

/** The change an answer makes, 'skip' for an answer that wants none, or null when it fits no answer. */
function proposal(turn: Turn, given: string, stage: Stage, draft: any, choices: any): Answer {
  switch (stage) {
    case 'trigger': {
      const typed = /\b([01]\d|2[0-3]):[0-5]\d\b/.exec(given)?.[0]
      const index = picked(given, TIMES)
      const at = typed ?? (index === null ? null : TIMES[index]!.slice(-5))
      return at ? call('set_workflow_trigger', { trigger: { kind: 'schedule', every: 'day', at } }) : null
    }
    case 'tool': {
      const index = picked(given, toolLabels(turn))
      const tool = index === null ? null : toolsOf(turn)[index]
      return tool ? call('add_workflow_tool', { tool_id: tool.tool_id, version: tool.version }) : null
    }
    case 'days': {
      const index = picked(given, dayLabels)
      if (index === null) return null
      return index === DAY_SETS.length ? 'skip' : call('set_workflow_condition', { condition: { kind: 'weekdays', days: DAY_SETS[index]!.days } })
    }
    case 'copy': {
      const buckets = bucketsOf(choices)
      const index = picked(given, buckets)
      if (index === null || !draft.tools_step) return null
      return call('set_workflow_step', { kind: 'copy', from_stage: draft.tools_step, file: '*.html', dest_bucket: buckets[index] })
    }
    case 'limit': {
      const index = picked(given, atOnceLabels)
      return index === null ? null : call('set_workflow_limits', { max_active_firings: AT_ONCE[index] })
    }
    case 'name': {
      const index = picked(given, names(draft))
      const name = index === null ? given.trim().replace(/[.!]+$/, '') : names(draft)[index]
      return name && name.length <= 120 ? call('set_workflow_name', { name }) : null
    }
    case 'done':
      return null
  }
}

/** A change of the schedule's time or the removal of a part, asked for at any point. */
function earlierPart(given: string, draft: any): Step | null {
  if (/\bchange\b/i.test(given)) {
    const at = /\b([01]\d|2[0-3]):[0-5]\d\b/.exec(given)?.[0]
    const index = (draft.triggers ?? []).findIndex((trigger: any) => trigger.kind === 'schedule')
    return at && index >= 0 ? call('set_workflow_trigger', { trigger: { kind: 'schedule', every: 'day', at }, index }) : null
  }
  if (!/\bremove\b/i.test(given)) return null
  if (/\b(working )?days\b/i.test(given) && has(draft, 'days')) return call('remove_workflow_part', { part: 'condition', kind: 'weekdays' })
  if (/\blimit\b/i.test(given) && has(draft, 'limit')) return call('remove_workflow_part', { part: 'condition', kind: 'one_at_a_time' })
  const copy = (draft.steps ?? []).find((step: any) => step.kind === 'copy')
  if (/\bcopy\b/i.test(given) && copy) return call('remove_workflow_part', { part: 'step', name: copy.name })
  return null
}

const WRITES = new Set(['set_workflow_trigger', 'add_workflow_tool', 'set_workflow_condition', 'set_workflow_step', 'set_workflow_limits', 'set_workflow_name', 'remove_workflow_part'])

function outcomeOf(written: Done): { lead: string; draft?: any } {
  const output = written.output ?? {}
  if (output.error === DENIAL_MESSAGE) return { lead: 'You declined the change, so nothing changed.' }
  if (typeof output.error === 'string') return { lead: `The Studio refused the change, so nothing changed. Its reason, as data: "${escaped(output.error)}"` }
  const word = written.name === 'remove_workflow_part' ? 'Removed' : written.name === 'set_workflow_trigger' && typeof written.input.index === 'number' ? 'Changed' : 'Added'
  const lines: string[] = (Array.isArray(output.applied) ? output.applied : []).map((line: unknown) => String(line).replace(/^Removes: /, ''))
  return { lead: `${word}: ${lines.map(escaped).join(' ')}`, draft: output.draft }
}

const lastIndex = (turn: Turn, test: (entry: Done) => boolean) => turn.done.map(test).lastIndexOf(true)

/** The next step of the Studio conversation for this turn. */
export function studioStep(turn: Turn): Step {
  const read = result(turn, 'read_workflow_draft', {})
  if (read === undefined) return call('read_workflow_draft', {})
  // The draft as the newest change of this turn left it, else as it was read.
  let draft = [...turn.done].reverse().find((entry) => WRITES.has(entry.name) && entry.output?.draft)?.output.draft ?? read
  if (typeof draft.error === 'string') return say(`The Studio did not answer. Its answer, as data: "${escaped(draft.error)}"`)
  const choices = result(turn, 'list_workflow_choices', {})
  if (choices === undefined) return call('list_workflow_choices', {})

  const asked = lastIndex(turn, (entry) => entry.name === ASK)
  const wrote = lastIndex(turn, (entry) => WRITES.has(entry.name))
  const starting = asked < 0 && START.test(turn.asked)
  // The question open in this turn, else the one the last reply asked.
  let from = asked >= 0 ? reachedOf(String(turn.done[asked]!.input.question ?? '')) : starting ? 0 : reachedOf(turn.previous ?? '')
  let lead = ''
  if (wrote > asked) {
    const outcome = outcomeOf(turn.done[wrote]!)
    lead = outcome.lead
    draft = outcome.draft ?? draft
  } else {
    const answer = asked >= 0 ? turn.done[asked]!.output?.answer : starting ? null : turn.asked
    if (asked >= 0 && typeof answer !== 'string') return say('The question was not answered, so nothing changed.')
    const stage = stageOf(draft, from)
    const step = typeof answer === 'string' ? earlierPart(answer, draft) ?? proposal(turn, answer, stage, draft, choices) : null
    if (step === 'skip') {
      lead = 'No condition on the days.'
      from = STAGES.indexOf(stage) + 1
    } else if (step) return step
    else if (starting && !/every night/i.test(turn.asked)) lead = 'This example builds one workflow with you: a check of new reads every night.'
    else if (!starting && stage !== 'done' && !turn.first) lead = 'This example answers only the prepared answers.'
  }
  return ask(turn, stageOf(draft, from), draft, choices, lead)
}
