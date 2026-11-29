// The scripted example's part of "Build with the assistant" in the Workflow Studio. It reads the
// draft with the Studio's tools on every turn, goes on from the question it asked last, and proposes
// one change per answer as a model would. It knows one conversation: a nightly check of new reads,
// with a schedule, a quality check tool, working days, a copy of the report and a limit.
import { DENIAL_MESSAGE } from '../../src/lib/assistant/types'
import type { Done, Step, Turn } from './script'

type Input = Record<string, unknown>

const STAGES = ['trigger', 'tool', 'days', 'copy', 'limit', 'name', 'done'] as const
type Stage = typeof STAGES[number]

/** The first words of each question; the one in the last reply says where the conversation stands. */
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
const TIMES = ['02:00', '23:00', '04:00']
const NO_DAYS = 'Every day, no condition'
const DAY_SETS: Array<{ label: string; days: string[] }> = [
  { label: 'Monday to Friday', days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
  { label: 'Monday to Saturday', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'] },
]
const AT_ONCE = [1, 2, 4]
const PICK = 'Answer with a number or the words.'
const PROPOSED = 'This is the change. It applies only after you approve it.'
const SEARCH = { text: 'quality' }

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

function numbered(question: string, answers: string[], more = ''): string {
  return `${question}\n\n${answers.map((answer, index) => `${index + 1}. ${escaped(answer)}`).join('\n')}\n\n${PICK}${more ? ` ${more}` : ''}`
}

/** The answer the person picked: its number, or words of one answer. */
function picked(asked: string, answers: string[]): number | null {
  const text = asked.trim().toLowerCase()
  const number = /^(\d+)\.?$/.exec(text)?.[1]
  if (number && Number(number) >= 1 && Number(number) <= answers.length) return Number(number) - 1
  const found = answers.findIndex((answer) => text.includes(answer.toLowerCase()))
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

/** The stage whose question the last reply asked; a change or a removal goes on from there. */
function reachedOf(previous: string): number {
  return STAGES.reduce((reached, stage, index) => (previous.includes(QUESTIONS[stage]) ? index : reached), 0)
}

/** The first part from `from` on that the draft still misses. */
function stageOf(draft: any, from: number): Stage {
  return STAGES.find((stage, index) => index >= from && !has(draft, stage)) ?? 'done'
}

const atOnceLabels = AT_ONCE.map((count) => (count === 1 ? 'One at a time' : `Up to ${count} at a time`))
const dayLabels = [...DAY_SETS.map((set) => set.label), NO_DAYS]

function names(draft: any): string[] {
  const tool = draft.tools?.[0] ? String(draft.tools[0].words).split(' ')[0] : ''
  return ['Nightly read check', `Read quality check${tool ? `, ${tool}` : ''}`]
}

function bucketsOf(choices: any): string[] {
  return Array.isArray(choices.buckets) ? choices.buckets.map(String) : []
}

/** The question of a stage; a Step that reads the catalog first while it is needed. */
function question(turn: Turn, stage: Stage, draft: any, choices: any): string | Step {
  switch (stage) {
    case 'trigger':
      return numbered(QUESTIONS.trigger, TIMES.map((time) => `Every day at ${time}`), 'Or give another time as HH:MM.')
    case 'tool': {
      const found = result(turn, 'find_workflow_tools', SEARCH)
      if (found === undefined) return call('find_workflow_tools', SEARCH)
      const tools: any[] = Array.isArray(found.tools) ? found.tools : []
      if (!tools.length) return 'The tool catalog of this group has no quality check, so I cannot add one. Add a tool from the palette instead.'
      return numbered(QUESTIONS.tool, tools.map((tool) => `${tool.title} ${tool.version}: ${tool.description}`))
    }
    case 'days':
      return numbered(QUESTIONS.days, dayLabels)
    case 'copy': {
      const buckets = bucketsOf(choices)
      if (!buckets.length) return 'The buckets of the group are not known, so I cannot propose where the report goes. Add the copy step on the canvas.'
      return numbered(QUESTIONS.copy, buckets)
    }
    case 'limit':
      return numbered(QUESTIONS.limit, atOnceLabels)
    case 'name':
      return numbered(`${QUESTIONS.name} You can change it when you save.`, names(draft), 'Or type a name.')
    case 'done':
      return `${QUESTIONS.done}${draft.name ? `: ${escaped(draft.name)}` : ''}. Nothing is saved yet. Save version asks for the name, filled with this one; a workflow that starts by itself waits for a group admin to approve it.`
  }
}

type Answer = Step | 'skip' | null

/** The change an answer makes, 'skip' for an answer that wants none, or null when it fits no answer. */
function proposal(turn: Turn, stage: Stage, draft: any, choices: any): Answer {
  const asked = turn.asked
  switch (stage) {
    case 'trigger': {
      const given = /\b([01]\d|2[0-3]):[0-5]\d\b/.exec(asked)?.[0]
      const index = picked(asked, TIMES.map((time) => `Every day at ${time}`))
      const at = given ?? (index === null ? null : TIMES[index])
      return at ? call('set_workflow_trigger', { trigger: { kind: 'schedule', every: 'day', at } }, PROPOSED) : null
    }
    case 'tool': {
      const tools: any[] = result(turn, 'find_workflow_tools', SEARCH)?.tools ?? []
      const index = picked(asked, tools.map((tool) => String(tool.title)))
      const tool = index === null ? null : tools[index]
      return tool ? call('add_workflow_tool', { tool_id: tool.tool_id, version: tool.version }, PROPOSED) : null
    }
    case 'days': {
      const index = picked(asked, dayLabels)
      if (index === null) return null
      return index === DAY_SETS.length ? 'skip' : call('set_workflow_condition', { condition: { kind: 'weekdays', days: DAY_SETS[index]!.days } }, PROPOSED)
    }
    case 'copy': {
      const buckets = bucketsOf(choices)
      const index = picked(asked, buckets)
      if (index === null || !draft.tools_step) return null
      return call('set_workflow_step', { kind: 'copy', from_stage: draft.tools_step, file: '*.html', dest_bucket: buckets[index] }, PROPOSED)
    }
    case 'limit': {
      const index = picked(asked, atOnceLabels)
      return index === null ? null : call('set_workflow_limits', { max_active_firings: AT_ONCE[index] }, PROPOSED)
    }
    case 'name': {
      const index = picked(asked, names(draft))
      const name = index === null ? asked.trim().replace(/[.!]+$/, '') : names(draft)[index]
      return name && name.length <= 120 ? call('set_workflow_name', { name }, PROPOSED) : null
    }
    case 'done':
      return null
  }
}

/** A change of the schedule's time or the removal of a part, asked for at any point. */
function earlierPart(turn: Turn, draft: any): Step | null {
  const asked = turn.asked
  if (/\bchange\b/i.test(asked)) {
    const at = /\b([01]\d|2[0-3]):[0-5]\d\b/.exec(asked)?.[0]
    const index = (draft.triggers ?? []).findIndex((trigger: any) => trigger.kind === 'schedule')
    return at && index >= 0 ? call('set_workflow_trigger', { trigger: { kind: 'schedule', every: 'day', at }, index }, PROPOSED) : null
  }
  if (!/\bremove\b/i.test(asked)) return null
  if (/\b(working )?days\b/i.test(asked) && has(draft, 'days')) return call('remove_workflow_part', { part: 'condition', kind: 'weekdays' }, PROPOSED)
  if (/\blimit\b/i.test(asked) && has(draft, 'limit')) return call('remove_workflow_part', { part: 'condition', kind: 'one_at_a_time' }, PROPOSED)
  const copy = (draft.steps ?? []).find((step: any) => step.kind === 'copy')
  if (/\bcopy\b/i.test(asked) && copy) return call('remove_workflow_part', { part: 'step', name: copy.name }, PROPOSED)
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

/** The next step of the Studio conversation for this turn. */
export function studioStep(turn: Turn): Step {
  let draft = result(turn, 'read_workflow_draft', {})
  if (draft === undefined) return call('read_workflow_draft', {})
  if (typeof draft.error === 'string') return say(`The Studio did not answer. Its answer, as data: "${escaped(draft.error)}"`)
  const choices = result(turn, 'list_workflow_choices', {})
  if (choices === undefined) return call('list_workflow_choices', {})

  const starting = START.test(turn.asked)
  let from = starting ? 0 : reachedOf(turn.previous ?? '')
  const written = turn.done.find((entry) => WRITES.has(entry.name))
  let lead = ''
  if (written) {
    const outcome = outcomeOf(written)
    lead = outcome.lead
    draft = outcome.draft ?? draft
  } else {
    const stage = stageOf(draft, from)
    const answer = earlierPart(turn, draft) ?? (starting ? null : proposal(turn, stage, draft, choices))
    if (answer === 'skip') {
      lead = 'No condition on the days.'
      from = STAGES.indexOf(stage) + 1
    } else if (answer) return answer
    else if (starting && !/every night/i.test(turn.asked)) lead = 'This example builds one workflow with you: a check of new reads every night.'
    else if (!starting && !turn.first && stage !== 'done') lead = 'This example answers only the prepared answers.'
  }
  const next = question(turn, stageOf(draft, from), draft, choices)
  if (typeof next !== 'string') return next
  return say(lead ? `${lead}\n\n${next}` : next)
}
