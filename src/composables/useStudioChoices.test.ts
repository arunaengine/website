import { describe, expect, it } from 'vitest'
import type { Automation } from '@/lib/api/automations'
import type { WorkflowSummary } from '@/lib/api/workflows'
import { copySources } from './useStudioChoices'

const workflow = (workflow_id: string, latest_version: string | null, automation_id: string | null = null) =>
  ({ workflow_id, name: workflow_id, latest_version, automation_id }) as WorkflowSummary
const automation = (automation_id: string, workflow_id: string | null, host_node = 'n3') =>
  ({ automation_id, name: automation_id, workflow_id, host_node }) as Automation

describe('the sources of a copy', () => {
  it('offers a workflow with triggers and steps but no tools of its own', () => {
    const list = [workflow('tools', '2'), workflow('steps only', null, 'automation'), workflow('empty', null), workflow('own', '1')]
    expect(copySources(list, [], 'own').map((entry) => entry.id)).toEqual(['tools', 'steps only'])
  })

  it('offers each workflow once, an automation by itself with the node that holds it', () => {
    const list = [workflow('quality', '3', 'nightly'), workflow('counts', '1')]
    const automations = [automation('nightly', 'quality'), automation('counts start', 'counts'), automation('share', null)]
    expect(copySources(list, automations, null)).toEqual([
      { id: 'quality', name: 'quality', automation: false, node: null },
      { id: 'counts', name: 'counts', automation: false, node: null },
      { id: 'share', name: 'share', automation: true, node: 'n3' },
    ])
  })
})
