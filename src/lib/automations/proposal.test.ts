import { describe, expect, it } from 'vitest'
import { blankModel, type ToolCard } from '@/lib/workflows/composedModel'
import { blankPlan, OWN, type Plan } from './plan'
import { proposeCondition, proposeLimits, proposeName, proposeRemoval, proposeStep, proposeTool, proposeTrigger, type DraftState, type GroupOffer, type Outcome, type Proposal } from './proposal'

const FASTQ = 'http://edamontology.org/format_1930'
const HTML = 'http://edamontology.org/format_2331'
const WORKFLOW = '01JC3RQC0A1B2C3D4E5F6G7H8J'

const FASTQC: ToolCard = {
  id: 'fastqc', version: '0.12.1', title: 'FastQC',
  inputs: [{ name: 'reads', kind: 'file', cardinality: 'list', formats: [FASTQ], required: true }],
  outputs: [{ name: 'report', kind: 'file', format: { terms: [HTML] } }],
}
const MULTIQC: ToolCard = {
  id: 'multiqc', version: '1.21', title: 'MultiQC',
  inputs: [{ name: 'reports', kind: 'file', cardinality: 'list', formats: [HTML], required: true }],
  outputs: [{ name: 'report', kind: 'file', format: { terms: [HTML] } }],
}

function offer(overrides: Partial<GroupOffer> = {}): GroupOffer {
  return {
    buckets: ['plant-raw', 'plant-results'],
    workflows: [{ id: WORKFLOW, name: 'Read quality check', latest: 3 }],
    outer: true,
    tools: true,
    applets: false,
    zone: 'Europe/Berlin',
    now: new Date('2026-11-29T10:00:00Z'),
    ...overrides,
  }
}

function draft(plan: Plan = blankPlan(), hasTools = false): DraftState {
  return { plan, model: blankModel(), hasTools }
}

function accepted(outcome: Outcome): Proposal {
  if ('refused' in outcome) throw new Error(`refused: ${outcome.refused}`)
  return outcome
}

const nightly = { kind: 'schedule', every: 'day', at: '02:00' }

describe('trigger proposals', () => {
  it('takes the place of Manual and says so in plain words', () => {
    const result = accepted(proposeTrigger(draft(), offer(), { trigger: nightly }))

    expect(result.plan!.triggers).toEqual([{ kind: 'schedule', every: 'day', at: '02:00', zone: 'Europe/Berlin' }])
    expect(result.lines).toEqual(['Every day at 02:00\u00a0CET.', 'In place of: Someone starts it with the Run button.'])
  })

  it('changes one trigger in place and keeps the rest of the draft', () => {
    const plan = { ...blankPlan(), triggers: [{ kind: 'schedule' as const, every: 'day' as const, at: '02:00', zone: 'Europe/Berlin' }], conditions: { mode: 'all' as const, items: [{ kind: 'weekdays' as const, days: ['mon' as const], zone: 'UTC' }] } }

    const result = accepted(proposeTrigger(draft(plan), offer(), { trigger: { ...nightly, at: '23:00' }, index: 0 }))

    expect(result.plan!.triggers[0]).toMatchObject({ at: '23:00' })
    expect(result.plan!.conditions.items).toEqual(plan.conditions.items)
    expect(result.lines[1]).toBe('In place of: Every day at 02:00\u00a0CET.')
  })

  it('refuses a bucket the group does not have, a bad time and an unknown zone', () => {
    expect(proposeTrigger(draft(), offer(), { trigger: { kind: 'data_uploaded', bucket: 'elsewhere' } })).toEqual({ refused: 'The group has no bucket called elsewhere.' })
    expect(proposeTrigger(draft(), offer(), { trigger: { ...nightly, at: '25:00' } })).toEqual({ refused: 'Give the time as HH:MM.' })
    expect(proposeTrigger(draft(), offer(), { trigger: { ...nightly, zone: 'Mars/Olympus' } })).toEqual({ refused: 'The time zone is not one the Studio knows.' })
  })

  it('refuses while the buckets are not known instead of reading them as none', () => {
    const result = proposeTrigger(draft(), offer({ buckets: null }), { trigger: { kind: 'data_uploaded', bucket: 'plant-raw' } })

    expect(result).toEqual({ refused: 'The buckets of the group are not loaded yet. Try again in a moment.' })
  })

  it('offers only Run where automatic starts cannot change', () => {
    expect('refused' in proposeTrigger(draft(), offer({ outer: false }), { trigger: nightly })).toBe(true)
    expect('refused' in proposeTrigger(draft(), offer({ outer: false }), { trigger: { kind: 'manual' } })).toBe(false)
  })
})

describe('condition proposals', () => {
  it('adds working days, then takes the place of the same kind', () => {
    const first = accepted(proposeCondition(draft(), offer(), { condition: { kind: 'weekdays', days: ['mon', 'tue', 'wed', 'thu', 'fri'] } }))
    expect(first.lines).toEqual(['Days of the week: Monday to Friday.'])

    const second = accepted(proposeCondition(draft(first.plan!), offer(), { condition: { kind: 'weekdays', days: ['sat', 'sun'] } }))

    expect(second.plan!.conditions.items).toEqual([{ kind: 'weekdays', days: ['sat', 'sun'], zone: 'Europe/Berlin' }])
    expect(second.lines[1]).toBe('In place of: Monday to Friday.')
  })

  it('keeps limits on starts apart from the conditions and checks them', () => {
    const result = accepted(proposeCondition(draft(), offer(), { condition: { kind: 'one_at_a_time' } }))
    expect(result.plan!.starts).toEqual([{ kind: 'one_at_a_time', max: 1 }])
    expect(proposeCondition(draft(), offer(), { condition: { kind: 'starts', per: 'day', max: 0 } })).toEqual({ refused: 'Give the starts as a whole number of at least 1.' })
  })
})

describe('step proposals', () => {
  const withTools = () => draft({ ...blankPlan(), triggers: [{ kind: 'schedule', every: 'day', at: '02:00', zone: 'UTC' }] }, true)

  it('copies the files of the tools into a bucket of the group', () => {
    const result = accepted(proposeStep(withTools(), offer(), { kind: 'copy', from_stage: 'tools', file: '*.html', dest_bucket: 'plant-results' }))
    const stage = result.plan!.stages[0]!

    expect(stage).toMatchObject({ kind: 'copy', name: 'copy', from_stage: OWN, needs: [OWN], dest_bucket: 'plant-results', file: '*.html' })
    expect(result.lines[0]).toBe('Copy files: Copies *.html of its tools to plant-results/{date}/{filename}.')
  })

  it('never picks a bucket or a workflow by itself', () => {
    expect(proposeStep(withTools(), offer(), { kind: 'copy' })).toEqual({ refused: 'Name the bucket the copy goes to.' })
    expect(proposeStep(withTools(), offer(), { kind: 'run', workflow_id: 'nope', output_bucket: 'plant-results' })).toEqual({ refused: 'The group has no workflow with this id.' })
  })

  it('changes a step by its name and refuses a name of another kind', () => {
    const first = accepted(proposeStep(withTools(), offer(), { kind: 'notify', name: 'tell', message: 'Done.' }))
    const changed = accepted(proposeStep(draft(first.plan, true), offer(), { name: 'tell', audience: 'group_admins' }))

    expect(changed.plan!.stages).toEqual([expect.objectContaining({ name: 'tell', audience: 'group_admins', message: 'Done.' })])
    expect(proposeStep(draft(first.plan, true), offer(), { name: 'tell', kind: 'copy' })).toEqual({ refused: 'The step tell is of another kind. Name a new step for this one.' })
  })

  it('reads only the fields of the kind, never extra keys', () => {
    const result = accepted(proposeStep(withTools(), offer(), { kind: 'notify', message: 'Hi', secrets: { token: 'x' }, scope: 'all' }))
    expect(Object.keys(result.plan!.stages[0]!).sort()).toEqual(['audience', 'kind', 'message', 'name', 'needs', 'when'])
  })
})

describe('limits, the name and the tools', () => {
  it('fills a ready set and shows its starts as conditions', () => {
    const result = accepted(proposeLimits(draft(), offer(), { ready_set: 'small' }))

    expect(result.plan!.starts).toEqual([{ kind: 'one_at_a_time', max: 1 }, { kind: 'starts', per: 'hour', max: 5 }, { kind: 'starts', per: 'day', max: 20 }])
    expect(result.lines).toEqual(['Limits: Small. A few runs a day, one at a time, with small data.'])
    expect(proposeLimits(draft(), offer(), { cpu_cores: 1.5 })).toEqual({ refused: 'CPU per tool step must be a whole number of at least 1.' })
  })

  it('names the workflow without saving and refuses an empty or long name', () => {
    expect(accepted(proposeName({ name: ' Nightly read check ' })).naming).toEqual({ name: 'Nightly read check', description: null })
    expect(proposeName({ name: '  ' })).toEqual({ refused: 'Give a name.' })
    expect(proposeName({ name: 'x'.repeat(121) })).toEqual({ refused: 'A name has at most 120 characters.' })
  })

  it('adds a first tool with a workflow input and output, and a results bucket once it starts by itself', () => {
    const plan = { ...blankPlan(), triggers: [{ kind: 'schedule' as const, every: 'day' as const, at: '02:00', zone: 'UTC' }] }

    const result = accepted(proposeTool(draft(plan), offer(), FASTQC, null))

    expect(result.model!.steps.map((step) => step.id)).toEqual(['fastqc'])
    expect(result.model!.inputs.map((input) => [input.name, input.list, input.formats])).toEqual([['reads', true, [FASTQ]]])
    expect(result.model!.outputs.map((output) => [output.name, output.from])).toEqual([['report', { node: 'fastqc', port: 'report' }]])
    expect(result.plan!.own.output_bucket).toBe('plant-raw')
    expect(result.lines).toContain('The results of its tools go to plant-raw/results/.')
  })

  it('wires a following tool to the fitting output of the step it names', () => {
    const first = accepted(proposeTool(draft(), offer(), FASTQC, null))
    const result = accepted(proposeTool({ plan: blankPlan(), model: first.model!, hasTools: true }, offer(), MULTIQC, 'fastqc'))

    expect(result.model!.edges.some((edge) => edge.from.node === 'fastqc' && edge.to.node === 'multiqc')).toBe(true)
    expect(result.model!.inputs).toHaveLength(1)
    expect(result.lines).toContain('Its input reports takes the output report of fastqc.')
    expect(proposeTool(draft(), offer(), MULTIQC, 'missing')).toEqual({ refused: 'There is no step missing with a known tool.' })
  })

  it('lets an unfinished draft grow and refuses a second Manual trigger', () => {
    // A schedule with nothing to run yet misses a step; that is not the proposal's fault.
    const plan = { ...blankPlan(), triggers: [{ kind: 'schedule' as const, every: 'day' as const, at: '02:00', zone: 'UTC' }] }
    expect('refused' in proposeCondition(draft(plan), offer(), { condition: { kind: 'one_at_a_time' } })).toBe(false)
    expect(proposeTrigger(draft(), offer(), { trigger: { kind: 'manual' }, add: true })).toEqual({ refused: 'There is more than one Manual trigger.' })
  })
})

describe('removals', () => {
  it('names each removal and keeps the other parts', () => {
    const days = accepted(proposeCondition(draft(), offer(), { condition: { kind: 'weekdays', days: ['mon', 'tue', 'wed', 'thu', 'fri'] } }))
    const limit = accepted(proposeCondition(draft(days.plan), offer(), { condition: { kind: 'one_at_a_time' } }))

    const result = accepted(proposeRemoval(draft(limit.plan), offer(), { part: 'condition', kind: 'weekdays' }))

    expect(result.lines).toEqual(['Removes: Days of the week: Monday to Friday.'])
    expect(result.plan!.conditions.items).toEqual([])
    expect(result.plan!.starts).toEqual([{ kind: 'one_at_a_time', max: 1 }])
  })

  it('keeps one trigger and refuses to cut a step another one takes files from', () => {
    expect(proposeRemoval(draft(), offer(), { part: 'trigger', index: 0 })).toEqual({ refused: 'A workflow keeps one trigger at least. Propose another trigger in its place instead.' })
    const run = accepted(proposeStep(draft(), offer(), { kind: 'run', name: 'check', workflow_id: WORKFLOW, output_bucket: 'plant-results' }))
    const copy = accepted(proposeStep(draft(run.plan), offer(), { kind: 'copy', from_stage: 'check', dest_bucket: 'plant-raw' }))

    expect(proposeRemoval(draft(copy.plan), offer(), { part: 'step', name: 'check' })).toEqual({ refused: 'The step copy takes its files from check. Remove or change copy first.' })
    const gone = accepted(proposeRemoval(draft(copy.plan), offer(), { part: 'step', name: 'copy' }))
    expect(gone.plan!.stages.map((stage) => stage.name)).toEqual(['check'])
    expect(gone.lines[0]).toMatch(/^Removes: Copy files: Copies the files of check to plant-raw/)
  })

  it('removes a tool step with its wires', () => {
    const added = accepted(proposeTool(draft(), offer(), FASTQC, null))

    const result = accepted(proposeRemoval({ plan: blankPlan(), model: added.model!, hasTools: true }, offer(), { part: 'tool', name: 'fastqc' }))

    expect(result.model!.steps).toEqual([])
    expect(result.model!.edges).toEqual([])
    expect(result.lines).toEqual(['Removes: the tool step fastqc (FastQC 0.12.1) and its wires.'])
  })
})
