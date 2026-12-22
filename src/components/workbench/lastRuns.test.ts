import { describe, expect, it, vi } from 'vitest'
import type { CatalogItem } from './catalog'

vi.mock('@/components/compute/starts/nodes', () => ({ askNodes: vi.fn(), useHostNodes: vi.fn() }))
vi.mock('@/components/compute/starts/started', () => ({ useHostedStarts: vi.fn() }))
vi.mock('@/composables/aruna/state', () => ({ sessionEpoch: { value: 1 } }))
vi.mock('@/lib/api/workflows', () => ({ listWorkflowRuns: vi.fn() }))

const { lastRunOf } = await import('./lastRuns')

const workflow = (id: string, automation: string | null = null) =>
  ({ kind: 'workflow', workflow: { workflow_id: id }, automation: automation ? { automation_id: automation } : null }) as unknown as CatalogItem

describe('the last run of a Catalog item', () => {
  const runs = [
    { workflow_id: 'w1', created_at: '2026-12-20T10:00:00Z' },
    { workflow_id: 'w1', created_at: '2026-12-21T12:00:00+02:00' },
    { workflow_id: 'w2', created_at: null },
  ]
  const starts = [{ automation_id: 'a1', created_at: '2026-12-21T11:00:00Z' }]

  it('takes the newest of the runs and the starts of the workflow', () => {
    expect(lastRunOf(workflow('w1'), runs, starts, true)).toBe('2026-12-21T12:00:00+02:00')
    expect(lastRunOf(workflow('w1', 'a1'), runs, starts, true)).toBe('2026-12-21T11:00:00Z')
  })

  it('says never only when every node answered with all its runs', () => {
    expect(lastRunOf(workflow('w3'), runs, starts, true)).toBe('never')
    expect(lastRunOf(workflow('w3'), runs, starts, false)).toBeNull()
    expect(lastRunOf(workflow('w2'), runs, starts, false)).toBeNull()
  })

  it('has no last run for a kind the node keeps no runs of', () => {
    expect(lastRunOf({ kind: 'tool', tool: {} } as unknown as CatalogItem, runs, starts, true)).toBeUndefined()
  })
})
