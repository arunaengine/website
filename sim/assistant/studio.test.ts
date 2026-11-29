// Plays "Build with the assistant" with the scripted example: each answer goes through the proxy's
// completion as the portal sends it, and the Studio's tools answer from the real proposal checks.
import { describe, expect, it } from 'vitest'
import { blankPlan, OWN } from '../../src/lib/automations/plan'
import { proposeCondition, proposeLimits, proposeName, proposeRemoval, proposeStep, proposeTool, proposeTrigger, type GroupOffer, type Outcome } from '../../src/lib/automations/proposal'
import { DENIAL_MESSAGE } from '../../src/lib/assistant/types'
import { blankModel, type ToolCard } from '../../src/lib/workflows/composedModel'
import { completion, SCRIPTED_MODEL } from './reply'

const FASTQC: ToolCard = {
  id: 'fastqc', version: '0.12.1', title: 'FastQC',
  inputs: [{ name: 'reads', kind: 'file', cardinality: 'list', formats: ['http://edamontology.org/format_1930'], required: true }],
  outputs: [{ name: 'report', kind: 'file', format: { terms: ['http://edamontology.org/format_2331'] } }],
}
const OFFER: GroupOffer = { buckets: ['plant-raw', 'plant-results'], workflows: [], outer: true, tools: true, applets: false, zone: 'UTC', now: new Date(0) }
const TOOLS = ['ask_question', 'read_workflow_draft', 'list_workflow_choices', 'find_workflow_tools', 'set_workflow_trigger', 'set_workflow_condition', 'add_workflow_tool', 'set_workflow_step', 'set_workflow_limits', 'set_workflow_name', 'remove_workflow_part']

/** A Studio in memory: the draft, and the tools as the portal answers them. */
function studio() {
  let plan = blankPlan()
  let model = blankModel()
  let name = ''
  const hasTools = () => model.steps.length > 0
  const summary = () => ({
    triggers: plan.triggers.map((trigger, index) => ({ index, ...trigger })),
    conditions: { mode: plan.conditions.mode, items: [...plan.conditions.items, ...plan.starts] },
    tools: model.steps.map((step) => ({ step: step.id, words: `${step.card?.title} ${step.version}` })),
    tools_step: hasTools() ? plan.own.name : null,
    steps: plan.stages,
    name,
  })
  const write = (outcome: Outcome) => {
    if ('refused' in outcome) return { error: outcome.refused }
    plan = outcome.plan ?? plan
    model = outcome.model ?? model
    name = outcome.naming?.name ?? name
    return { applied: outcome.lines, draft: summary() }
  }
  const run = (tool: string, input: any, approve: boolean): unknown => {
    const state = { plan, model, hasTools: hasTools() }
    if (tool === 'read_workflow_draft') return summary()
    if (tool === 'list_workflow_choices') return { buckets: OFFER.buckets }
    if (tool === 'find_workflow_tools') return { tools: [{ tool_id: 'fastqc', version: '0.12.1', title: 'FastQC', description: 'Checks the quality of raw reads.' }] }
    if (!approve) return { error: DENIAL_MESSAGE }
    if (tool === 'set_workflow_trigger') return write(proposeTrigger(state, OFFER, input))
    if (tool === 'set_workflow_condition') return write(proposeCondition(state, OFFER, input))
    if (tool === 'add_workflow_tool') return write(proposeTool(state, OFFER, FASTQC, null))
    if (tool === 'set_workflow_step') return write(proposeStep(state, OFFER, input))
    if (tool === 'set_workflow_limits') return write(proposeLimits(state, OFFER, input))
    if (tool === 'set_workflow_name') return write(proposeName(input))
    if (tool === 'remove_workflow_part') return write(proposeRemoval(state, OFFER, input))
    throw new Error(`unknown tool ${tool}`)
  }
  return { run, draft: () => ({ plan, model, name }) }
}

function chat() {
  const place = studio()
  const messages: any[] = []
  let ids = 0
  let open: string | null = null
  // Runs completions until the turn ends or the assistant asks a question.
  async function advance(approve: boolean) {
    const calls: Array<{ name: string; input: any }> = []
    const texts: string[] = []
    let question: { question: string; answers: string[]; free: boolean } | null = null
    for (let step = 0; step < 12 && !question; step++) {
      const response = completion({ model: SCRIPTED_MODEL, messages, tools: TOOLS.map((name) => ({ function: { name } })), stream: false }, 0, () => String(++ids))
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
        } else messages.push({ role: 'tool', tool_call_id: entry.id, content: JSON.stringify(place.run(entry.function.name, input, approve)) })
      }
    }
    return { text: texts.join('\n\n'), calls, question, writes: calls.filter((entry) => /^(set|add|remove)_/.test(entry.name)) }
  }
  async function say(text: string, approve = true) {
    messages.push({ role: 'user', content: text })
    return advance(approve)
  }
  async function answer(text: string, approve = true) {
    if (!open) throw new Error('no question is open')
    messages.push({ role: 'tool', tool_call_id: open, content: JSON.stringify({ answer: text }) })
    open = null
    return advance(approve)
  }
  return { say, answer, draft: place.draft }
}

describe('Build with the assistant, scripted', () => {
  it('asks each question through ask_question, proposes each part and takes a change of the schedule', async () => {
    const { say, answer, draft } = chat()

    const first = await say('Check new reads every night')
    expect(first.calls.map((entry) => entry.name)).toEqual(['read_workflow_draft', 'list_workflow_choices', 'ask_question'])
    expect(first.question).toEqual({ question: 'When at night should it start?', answers: ['Every day at 02:00', 'Every day at 23:00', 'Every day at 04:00'], free: true })
    expect(first.writes).toEqual([])

    const time = await answer('Every day at 02:00')
    expect(time.writes).toEqual([{ name: 'set_workflow_trigger', input: { trigger: { kind: 'schedule', every: 'day', at: '02:00' } } }])
    expect(time.text).toContain('Added: Every day at 02:00')
    expect(time.question?.question).toBe('Which check should run on the new reads?')
    expect(time.question?.answers).toContain('FastQC 0.12.1')

    const tool = await answer('FastQC 0.12.1')
    expect(tool.writes).toEqual([{ name: 'add_workflow_tool', input: { tool_id: 'fastqc', version: '0.12.1' } }])
    expect(tool.question?.question).toBe('On which days should it run?')

    const declined = await answer('Monday to Friday', false)
    expect(declined.text).toContain('You declined the change, so nothing changed.')
    expect(declined.question?.question).toBe('On which days should it run?')
    expect(draft().plan.conditions.items).toEqual([])

    const unknown = await answer('Make me a coffee')
    expect(unknown.writes).toEqual([])
    expect(unknown.text).toContain('This example answers only the prepared answers.')
    expect(unknown.question?.question).toBe('On which days should it run?')

    await answer('Monday to Friday')
    const copy = await answer('plant-results')
    expect(copy.writes[0]!.input).toEqual({ kind: 'copy', from_stage: 'tools', file: '*.html', dest_bucket: 'plant-results' })
    expect(copy.question?.question).toBe('How many runs may go on at once?')

    await answer('One at a time')
    const named = await answer('Nightly read check')
    expect(named.question).toBeNull()
    expect(named.text).toContain('The workflow is ready: Nightly read check. Nothing is saved yet.')

    const changed = await say('Change the schedule to 23:00')
    expect(changed.writes).toEqual([{ name: 'set_workflow_trigger', input: { trigger: { kind: 'schedule', every: 'day', at: '23:00' }, index: 0 } }])
    expect(changed.text).toContain('Changed: Every day at 23:00')

    const removed = await say('Remove the limit')
    expect(removed.writes).toEqual([{ name: 'remove_workflow_part', input: { part: 'condition', kind: 'one_at_a_time' } }])
    expect(removed.text).toContain('Removed: One run at a time: Only one run at a time.')
    expect(removed.text).toContain('The workflow is ready')
    expect(draft().plan.starts).toEqual([])
    await say('Remove the working days', false)

    const { plan, model, name } = draft()
    expect(plan.triggers).toEqual([{ kind: 'schedule', every: 'day', at: '23:00', zone: 'UTC' }])
    expect(plan.conditions.items).toEqual([{ kind: 'weekdays', days: ['mon', 'tue', 'wed', 'thu', 'fri'], zone: 'UTC' }])
    expect(plan.stages).toEqual([expect.objectContaining({ kind: 'copy', from_stage: OWN, dest_bucket: 'plant-results' })])
    expect(model.steps.map((step) => step.tool)).toEqual(['fastqc'])
    expect(name).toBe('Nightly read check')
  })

  it('takes "no condition" as an answer and a change typed in place of an answer', async () => {
    const { say, answer, draft } = chat()
    await say('Check new reads every night')
    await answer('Every day at 02:00')
    await answer('FastQC 0.12.1')

    const skipped = await answer('Every day, no condition')
    expect(skipped.writes).toEqual([])
    expect(skipped.text).toContain('No condition on the days.')
    expect(skipped.question?.question).toBe('Where should a copy of the report go?')

    const changed = await answer('Change the schedule to 04:00')
    expect(changed.writes[0]!.input).toEqual({ trigger: { kind: 'schedule', every: 'day', at: '04:00' }, index: 0 })
    expect(changed.question?.question).toBe('Where should a copy of the report go?')
    expect(draft().plan.conditions.items).toEqual([])
  })

  it('stays out of chats outside the Studio and says what it can do', async () => {
    const response = completion({ model: SCRIPTED_MODEL, messages: [{ role: 'user', content: '1' }], tools: [{ function: { name: 'list_groups' } }], stream: false }, 0, () => 'x')
    const message = (await response.json()).choices[0].message

    expect(message.tool_calls).toBeUndefined()
    expect(message.content).toContain('in the Workflow Studio: check new reads every night')
  })
})
