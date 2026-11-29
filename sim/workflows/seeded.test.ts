// Every workflow with triggers that the simulated node seeds is one the node itself would store
// (dag.rs validate_spec), so the Studio opens each without an error.
import { describe, expect, it } from 'vitest'
import { appletArea } from '../applets/store'
import { normalSpec, specProblem } from './rules'
import { workflowArea } from './store'
import { clockedSimulation } from './testing'

describe('the seeded workflows with triggers', () => {
  it('pass the rules the node checks on a save', () => {
    const { sim } = clockedSimulation()
    appletArea(sim.state)
    const found = workflowArea(sim.state).automations.map((entry) => [entry.name, specProblem(normalSpec(entry.spec))])
    expect(found.length).toBeGreaterThan(0)
    expect(found.filter(([, problem]) => problem !== null)).toEqual([])
  })
})
