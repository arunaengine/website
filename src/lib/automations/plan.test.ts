import { describe, expect, it } from 'vitest'
import type { AutomationSpec } from '@/lib/api/automations'
import { BLANK_LIMITS } from './limits'
import {
  blankPlan,
  conditionProblem,
  copyPlan,
  hasCycle,
  holdsNow,
  needsAutomation,
  NEW_WORKFLOW,
  newStage,
  OWN,
  planFrom,
  planProblems,
  specFrom,
  templateFolder,
  runPaths,
  type PathOf,
} from './plan'

const WORKFLOW = '01JC3RQC0A1B2C3D4E5F6G7H8J'
const OTHER = '01JC3MQC2A3B4C5D6E7F8G9H0J'
const pathOf: PathOf = (bucket, prefix) => (bucket === 'lost' ? null : `/realm/g/group/data/node/${bucket}/${prefix}**`)

function stored(): AutomationSpec {
  return {
    triggers: [{ kind: 'schedule', every: 'day', at: '06:00', zone: 'Europe/Berlin' }],
    conditions: { mode: 'all', items: [{ kind: 'weekdays', days: ['mon', 'tue'], zone: 'Europe/Berlin' }] },
    stages: [
      { name: 'quality', kind: 'run', workflow_id: WORKFLOW, version: 3, output_bucket: 'results', output_prefix: 'nightly/', values_json: '{}', secrets: {}, provenance_crate: false, when: 'passed' },
      { name: 'share', kind: 'copy', from_stage: 'quality', dest_bucket: 'shared', dest_template: 'qc/{date}/{filename}' },
      { name: 'tell', kind: 'notify', needs: ['share'], audience: 'group_admins', message: 'Done.' },
    ],
    scope: {
      read: [], write: [], metadata: ['/meta/**'], workflows: [{ workflow_id: WORKFLOW, version: 3 }], audiences: ['group_admins'], secrets: [], allow_downgrade: false, allow_outside_input: false,
      limits: { ...BLANK_LIMITS, per_hour: 2, bytes_per_day: 1024, effective: { max_active_firings: 4, max_concurrent_workflows: 4, per_hour: 2, per_day: 200, bytes_per_day: 1024, max_chain_depth: 3 } },
    },
  }
}

describe('the plan of a stored workflow', () => {
  it('turns the run step of its own tools into OWN and back into its step name', () => {
    const { plan, pinned } = planFrom(stored(), WORKFLOW)
    expect(pinned).toBe(3)
    expect(plan.own.name).toBe('quality')
    expect(plan.stages.map((stage) => stage.name)).toEqual(['share', 'tell'])
    expect(plan.stages[0]).toMatchObject({ needs: [OWN], from_stage: OWN })
    expect(plan.starts).toEqual([{ kind: 'starts', per: 'hour', max: 2 }])
    expect(plan.limits.per_hour).toBeNull()
    expect(plan.limits).not.toHaveProperty('effective')

    const spec = specFrom(plan, { ownWorkflow: WORKFLOW, ownVersion: 3, hasOwn: true, pathOf, kept: { metadata: ['/meta/**'], secrets: [] } })
    expect(spec.stages!.map((stage) => stage.name)).toEqual(['quality', 'share', 'tell'])
    expect(spec.stages![1]).toMatchObject({ needs: ['quality'], from_stage: 'quality' })
    expect(spec.scope!.limits).toMatchObject({ per_hour: 2, bytes_per_day: 1024 })
    expect(spec.scope!.limits).not.toHaveProperty('effective')
    expect(spec.scope!.workflows).toEqual([{ workflow_id: WORKFLOW, version: 3 }])
    expect(spec.scope!.write).toEqual(['/realm/g/group/data/node', '/realm/g/group/data/node/results/nightly', '/realm/g/group/data/node/results/nightly/**', '/realm/g/group/data/node/shared/qc/**'])
    expect(spec.scope!.audiences).toEqual(['group_admins'])
    expect(spec.scope!.metadata).toEqual(['/meta/**'])
  })

  it('keeps secrets, inputs_json and placement_site on the run step of its own tools', () => {
    const specIn = stored()
    const first = specIn.stages[0]!
    if (first.kind === 'run') {
      first.secrets = { TOKEN: { scope: 'group', name: 'api-token', field: 'value' } }
      first.inputs_json = '{"reads":"/data/a.fq"}'
      first.placement_site = 'hpc-west'
    }
    const { plan } = planFrom(specIn, WORKFLOW)
    const specOut = specFrom(plan, { ownWorkflow: WORKFLOW, ownVersion: 3, hasOwn: true, pathOf, kept: { metadata: ['/meta/**'], secrets: ['group:api-token'] } })
    expect(specOut.stages![0]).toMatchObject({
      secrets: { TOKEN: { scope: 'group', name: 'api-token', field: 'value' } },
      inputs_json: '{"reads":"/data/a.fq"}',
      placement_site: 'hpc-west',
    })
  })

  it('adds the folder of a new dataset step and the names of its secrets to the stored scope', () => {
    const { plan } = planFrom(stored(), WORKFLOW)
    plan.own.secrets = { TOKEN: { scope: 'group', name: 'api-token' } }
    plan.stages.push(
      { name: 'publish', kind: 'dataset', needs: [OWN], from_stage: OWN, metadata_path: '/plants/2026/', name_template: 'Results {date}' },
      { name: 'publish-2', kind: 'dataset', needs: [OWN], from_stage: OWN, metadata_path: 'archive/old', name_template: 'Results {date}' },
    )
    const context = { ownWorkflow: WORKFLOW, ownVersion: 3, hasOwn: true, pathOf }
    const spec = specFrom(plan, { ...context, kept: { metadata: ['archive'], secrets: ['OLD'] } })
    expect(spec.scope!.metadata).toEqual(['archive', 'plants/2026'])
    expect(spec.scope!.secrets).toEqual(['OLD', 'TOKEN'])
    expect(specFrom(plan, context).scope).toMatchObject({ metadata: ['plants/2026', 'archive/old'], secrets: ['TOKEN'] })
  })

  it('keeps a run step of another workflow as a step of its own', () => {
    const { plan, pinned } = planFrom(stored(), OTHER)
    expect(pinned).toBeNull()
    expect(plan.stages.map((stage) => stage.name)).toEqual(['quality', 'share', 'tell'])
    const spec = specFrom(plan, { ownWorkflow: null, ownVersion: 0, hasOwn: false, pathOf })
    expect(spec.stages!.map((stage) => stage.name)).toEqual(['quality', 'share', 'tell'])
  })

  it('names a workflow not saved yet so the node pins the version it saves', () => {
    const plan = blankPlan()
    plan.own.output_bucket = 'results'
    const spec = specFrom(plan, { ownWorkflow: null, ownVersion: 0, hasOwn: true, pathOf })
    expect(spec.stages![0]).toMatchObject({ kind: 'run', workflow_id: NEW_WORKFLOW, version: 0 })
    expect(spec.scope!.workflows).toEqual([])
  })

  it('grants the paths the node checks before a run and before each task, not only what lies below', () => {
    expect(runPaths(pathOf, 'results', '')).toEqual(['/realm/g/group/data/node', '/realm/g/group/data/node/results', '/realm/g/group/data/node/results/**'])
    expect(runPaths(pathOf, 'results', 'out')).toEqual(runPaths(pathOf, 'results', 'out/'))
    expect(runPaths(pathOf, 'lost', 'out/')).toEqual([null])
  })

  it('keeps the stored rights of a bucket it cannot place and of what the runs read', () => {
    const plan = blankPlan()
    Object.assign(plan.own, { output_bucket: 'lost', output_prefix: '' })
    plan.triggers = [{ kind: 'data_uploaded', bucket: 'lost', prefix: 'raw/' }]
    const triggers = [...plan.triggers, { kind: 'data_uploaded' as const, bucket: 'old', prefix: '' }]
    const node = '/realm/g/group/data/other'
    const kept = { metadata: [], secrets: [], triggers, read: [`${node}/lost/raw/**`, `${node}/genomes/**`, `${node}/old/**`], write: [node, `${node}/lost`, `${node}/lost/**`] }
    const scope = specFrom(plan, { ownWorkflow: null, ownVersion: 0, hasOwn: true, pathOf, kept }).scope!
    expect(scope.read).toEqual([`${node}/lost/raw/**`, `${node}/genomes/**`])
    expect(scope.write).toEqual(kept.write)
    // Another folder of the watched bucket stays too, and each folder keeps its own node.
    const elsewhere = '/realm/g/group/data/third/lost/ref/**'
    const both = specFrom(plan, { ownWorkflow: null, ownVersion: 0, hasOwn: true, pathOf, kept: { ...kept, read: [elsewhere, `${node}/lost/raw/**`] } }).scope!
    expect(both.read).toEqual([`${node}/lost/raw/**`, elsewhere])
    // So do the whole group and the same folder on two nodes, also when the page knows one of them.
    const wide = '/realm/g/group/data/**'
    const twice = ['/realm/g/group/data/node/in/**', `${node}/in/**`]
    const timed = { ...kept, triggers: [{ kind: 'manual' as const }, { kind: 'data_uploaded' as const, bucket: 'in', prefix: '' }], read: [wide, ...twice] }
    plan.triggers = timed.triggers
    expect(specFrom(plan, { ownWorkflow: null, ownVersion: 0, hasOwn: true, pathOf, kept: timed }).scope!.read).toEqual([...twice, wide])
    // A list that shows the bucket on one node only is no choice of that node; a choice in a form is.
    const third = [`${node}/in/**`, '/realm/g/group/data/third/in/**']
    const watching = { ownWorkflow: null, ownVersion: 0, hasOwn: true, pathOf, kept: { ...timed, read: third } }
    expect(specFrom(plan, watching).scope!.read).toEqual(third)
    expect(specFrom(plan, { ...watching, picked: () => true }).scope!.read).toEqual(['/realm/g/group/data/node/in/**'])
    // What a removed run read does not come back with a new trigger on the same folder.
    expect(specFrom(plan, { ...watching, hasOwn: false, kept: { ...timed, triggers: [], read: third } }).scope!.read).toEqual(['/realm/g/group/data/node/in/**'])
    plan.triggers = [{ kind: 'data_uploaded', bucket: 'lost', prefix: 'raw/' }]
    // Without a run nothing reads them any more.
    expect(specFrom(plan, { ownWorkflow: null, ownVersion: 0, hasOwn: false, pathOf, kept }).scope!.read).toEqual([`${node}/lost/raw/**`])
  })

  it('leaves a bucket it cannot place out of the scope and drops OWN without tools', () => {
    const plan = blankPlan()
    plan.triggers = [{ kind: 'data_uploaded', bucket: 'lost', prefix: 'raw/' }]
    plan.stages = [{ name: 'tell', kind: 'notify', needs: [OWN], audience: 'group_members', message: 'Hi' }]
    const spec = specFrom(plan, { ownWorkflow: null, ownVersion: 0, hasOwn: false, pathOf })
    expect(spec.scope!.read).toEqual([])
    expect(spec.stages![0]!.needs).toEqual([])
  })
})

describe('when a workflow needs its second object', () => {
  it('stays a workflow of tools with one plain Manual trigger', () => {
    expect(needsAutomation(blankPlan())).toBe(false)
  })

  it('needs it for a trigger, a condition, a limit, a step or outside input', () => {
    const cases = [
      (plan: ReturnType<typeof blankPlan>) => (plan.triggers = [{ kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }]),
      (plan: ReturnType<typeof blankPlan>) => (plan.conditions.items = [{ kind: 'file', pattern: '*.fq' }]),
      (plan: ReturnType<typeof blankPlan>) => (plan.starts = [{ kind: 'one_at_a_time', max: 1 }]),
      (plan: ReturnType<typeof blankPlan>) => (plan.limits = { ...plan.limits, walltime_ms: 1000 }),
      (plan: ReturnType<typeof blankPlan>) => (plan.stages = [{ name: 'tell', kind: 'notify', audience: 'group_members', message: 'Hi' }]),
      (plan: ReturnType<typeof blankPlan>) => (plan.outside = true),
    ]
    for (const change of cases) {
      const plan = blankPlan()
      change(plan)
      expect(needsAutomation(plan)).toBe(true)
    }
  })
})

describe('the checks before saving', () => {
  it('asks for a step and for the bucket of the results', () => {
    const plan = blankPlan()
    plan.triggers = [{ kind: 'schedule', every: 'week', at: '6', zone: 'UTC' }]
    const messages = planProblems(plan, false).map((problem) => problem.message)
    expect(messages).toContain('Add a step: a tool, a workflow or a follow-up step.')
    expect(messages).toContain('A trigger: Give the time as HH:MM.')
    expect(planProblems(plan, true).map((problem) => problem.message)).toContain('Its tools: choose a bucket for the results.')
  })

  it('refuses a copy that does not run after the step whose files it takes', () => {
    const plan = blankPlan()
    plan.own.output_bucket = 'results'
    plan.stages = [{ ...newStage('copy', plan, true, { bucket: 'shared' }), needs: [] }]
    expect(planProblems(plan, true).map((problem) => problem.message)).toContain('copy: It must run after the step whose files it takes.')
  })

  it('finds steps that wait for each other', () => {
    const plan = blankPlan()
    plan.stages = [
      { name: 'a', kind: 'notify', needs: ['b'], audience: 'group_members', message: 'a' },
      { name: 'b', kind: 'notify', needs: ['a'], audience: 'group_members', message: 'b' },
    ]
    expect(hasCycle(plan, false)).toBe(true)
    plan.stages[0]!.needs = []
    expect(hasCycle(plan, false)).toBe(false)
  })

  it('refuses a second condition of the same kind', () => {
    expect(conditionProblem({ kind: 'starts', per: 'day', max: 3 }, [{ kind: 'starts', per: 'day', max: 5 }])).toBe('There is a Number of starts per day already.')
    expect(conditionProblem({ kind: 'starts', per: 'hour', max: 3 }, [{ kind: 'starts', per: 'day', max: 5 }])).toBeNull()
    expect(conditionProblem({ kind: 'time_of_day', from: '15:00', to: '15:00', zone: 'UTC' })).toBe('From and To must differ.')
    expect(conditionProblem({ kind: 'file' })).toBe('Give a file name, a size, or both.')
  })
})

describe('a condition tested now', () => {
  const at = new Date('2026-11-27T17:20:00Z')

  it('says whether a time window holds in its zone, also over midnight', () => {
    expect(holdsNow({ kind: 'time_of_day', from: '15:00', to: '17:00', zone: 'UTC' }, at)).toEqual({ held: false, why: 'It is 17:20 in UTC.' })
    expect(holdsNow({ kind: 'time_of_day', from: '18:00', to: '19:00', zone: 'Europe/Berlin' }, at)?.held).toBe(true)
    expect(holdsNow({ kind: 'time_of_day', from: '22:00', to: '06:00', zone: 'Asia/Tokyo' }, at)?.held).toBe(true)
  })

  it('says whether the day holds and leaves a file condition untested', () => {
    expect(holdsNow({ kind: 'weekdays', days: ['fri'], zone: 'UTC' }, at)).toEqual({ held: true, why: 'It is Friday in UTC.' })
    expect(holdsNow({ kind: 'weekdays', days: ['sat'], zone: 'Asia/Tokyo' }, at)?.held).toBe(true)
    expect(holdsNow({ kind: 'file', pattern: '*.fq' }, at)).toBeNull()
  })
})

it('copies a plan with its triggers and no pinned version', () => {
  const { plan } = planFrom(stored(), WORKFLOW)
  plan.own.secrets = { TOKEN: { scope: 'group', name: 'token' } } as never
  const copy = copyPlan(plan)
  expect(copy.own.secrets).toBeUndefined()
  expect(copy.triggers).toEqual(plan.triggers)
  expect(copy.triggers).not.toBe(plan.triggers)
  expect(copy.conditions).toEqual(plan.conditions)
  expect(copy.own.version).toBeUndefined()
  expect(templateFolder('qc/{date}/{filename}')).toBe('qc/')
  expect(templateFolder('{date}/{filename}')).toBe('')
})
