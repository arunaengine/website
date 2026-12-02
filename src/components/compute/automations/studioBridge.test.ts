import { computed, ref, shallowRef } from 'vue'
import { describe, expect, it } from 'vitest'
import type { WorkflowStudio } from '@/composables/useWorkflowStudio'
import type { AutomationStage } from '@/lib/api/automations'
import { blankPlan, type Plan } from '@/lib/automations/plan'
import { addStep, blankModel, type ComposedModel, type ToolCard } from '@/lib/workflows/composedModel'
import { studioBridge } from './studioBridge'

const card = (id: string, inputs: string[], outputs: string[]): ToolCard => ({
  id,
  version: '1',
  title: id,
  inputs: inputs.map((name) => ({ name, kind: 'file' })),
  outputs: outputs.map((name) => ({ name, kind: 'file' })),
} as ToolCard)

function studio(options: { dirty?: boolean; stages?: AutomationStage[] } = {}) {
  let model: ComposedModel = blankModel()
  model = addStep(model, card('trim', ['reads'], ['trimmed'])).model
  model = addStep(model, card('align', ['reads', 'index'], ['bam'])).model
  const plan = shallowRef<Plan>({ ...blankPlan(), stages: options.stages ?? [] })
  const state = shallowRef(model)
  const fake = {
    plan,
    model: state,
    hasTools: computed(() => true),
    workflow: ref(null),
    automation: ref(null),
    name: ref(''),
    description: ref(''),
    dirty: ref(options.dirty ?? true),
    canUndo: ref(false),
    apply: (next: ComposedModel) => (state.value = next),
    applyPlan: (next: Plan) => (plan.value = next),
  } as unknown as WorkflowStudio
  const bridge = studioBridge({
    studio: fake,
    groupId: () => 'g1',
    groupName: () => 'Plant genomics',
    sessionEpoch: () => 1,
    buckets: () => ({ state: 'ready', names: ['reads'] }),
    workflows: () => ({ state: 'ready', list: [] }),
    writable: () => true,
    outer: () => true,
    tools: () => true,
    applets: () => false,
    problems: () => [],
    warnings: () => ['The run step has no output bucket.'],
    approval: () => 'not approved',
  })
  return { bridge, state, plan }
}

const RUN: AutomationStage = { name: 'report', kind: 'run', workflow_id: 'wf2', version: 1, secrets: {} }

describe('the Studio bridge', () => {
  it('wires an output port to an input port and names a wire it replaces', async () => {
    const { bridge, state } = studio()
    const offer = await bridge.propose('wire', { from_step: 'trim', from_port: 'trimmed', to_step: 'align', to_port: 'reads' })
    if (typeof offer === 'string') throw new Error(offer)
    expect(offer.lines).toEqual(['Wire: trim.trimmed to align.reads'])
    expect(offer.apply()).toBeNull()
    expect(state.value.edges.map((edge) => edge.id)).toEqual(['trim/trimmed->align/reads'])
    expect(bridge.summary().wires).toEqual(['trim.trimmed to align.reads'])
    expect(bridge.summary().tools[1]).toMatchObject({ step: 'align', inputs: ['reads', 'index'], outputs: ['bam'] })
    expect(await bridge.propose('wire', { from_step: 'trim', from_port: 'trimmed', to_step: 'align', to_port: 'reads' })).toContain('This changes nothing')
  })

  it('refuses a port a tool does not have and a wire that closes a loop', async () => {
    const { bridge } = studio()
    expect(await bridge.propose('wire', { from_step: 'trim', from_port: 'html', to_step: 'align', to_port: 'reads' })).toContain('trim has no output port html. Its outputs are trimmed.')
    const first = await bridge.propose('wire', { from_step: 'trim', from_port: 'trimmed', to_step: 'align', to_port: 'reads' })
    if (typeof first !== 'string') first.apply()
    expect(await bridge.propose('wire', { from_step: 'align', from_port: 'bam', to_step: 'trim', to_port: 'reads' })).toContain('close a loop')
  })

  it('binds a stored secret to a run step by reference only, and unbinds it', async () => {
    const { bridge, plan } = studio({ stages: [RUN] })
    const offer = await bridge.propose('secret', { step: 'report', secret: 'API_TOKEN', scope: 'group', name: 'lab-token' })
    if (typeof offer === 'string') throw new Error(offer)
    expect(offer.lines).toEqual(['Step report: secret API_TOKEN reads the group secret lab-token'])
    offer.apply()
    expect(plan.value.stages[0]).toMatchObject({ secrets: { API_TOKEN: { scope: 'group', name: 'lab-token' } } })
    const off = await bridge.propose('secret', { step: 'report', secret: 'API_TOKEN', remove: true })
    if (typeof off === 'string') throw new Error(off)
    off.apply()
    expect(plan.value.stages[0]).toMatchObject({ secrets: {} })
    expect(await bridge.propose('secret', { step: 'report', secret: 'API_TOKEN', scope: 'user', name: 'x', value: 'hunter2' })).toContain('A secret value is never written')
    expect(await bridge.propose('secret', { step: 'missing', secret: 'A', scope: 'user', name: 'x' })).toContain('There is no run step missing')
  })

  it('says what keeps the draft from saving and who acts next, without changing it', () => {
    expect(studio().bridge.check()).toEqual({
      saved_name: '',
      unsaved_changes: true,
      errors: [],
      warnings: ['The run step has no output bucket.'],
      ready_to_save: true,
      approval: 'not approved',
      next_step: 'The person saves it with Save version.',
    })
    expect(studio({ dirty: false }).bridge.check().next_step).toBe('The person asks a group admin for approval with Ask for approval.')
  })
})
