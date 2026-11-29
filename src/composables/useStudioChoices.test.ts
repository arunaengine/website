import { describe, expect, it } from 'vitest'
import type { WorkflowSummary } from '@/lib/api/workflows'
import { copySources } from './useStudioChoices'

const workflow = (workflow_id: string, latest_version: string | null, automation_id: string | null = null) =>
  ({ workflow_id, name: workflow_id, latest_version, automation_id }) as WorkflowSummary

describe('the sources of a copy', () => {
  it('offers a workflow with triggers and steps but no tools of its own', () => {
    const list = [workflow('tools', '2'), workflow('steps only', null, 'automation'), workflow('empty', null), workflow('own', '1')]
    expect(copySources(list, 'own').map((entry) => entry.workflow_id)).toEqual(['tools', 'steps only'])
  })
})
