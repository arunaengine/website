import { describe, expect, it } from 'vitest'
import type { RouteLocationNormalized } from 'vue-router'
import { dialogOnly } from './scroll'

const at = (path: string, query: Record<string, string> = {}, hash = '') => ({ path, query, hash }) as unknown as RouteLocationNormalized

describe('the place on the page', () => {
  it('stays when only a dialog of the same page opens or closes', () => {
    expect(dialogOnly(at('/app/workbench', { tab: 'monitor', run: 'R1' }, '#monitor-runs'), at('/app/workbench', { tab: 'monitor' }, '#monitor-runs'))).toBe(true)
    expect(dialogOnly(at('/app/workbench', { tab: 'monitor' }), at('/app/workbench', { tab: 'monitor', job: 'J1' }))).toBe(true)
    expect(dialogOnly(at('/app/groups/g1', { tab: 'approvals' }), at('/app/groups/g1', { tab: 'approvals', open: 'workflow:A1' }))).toBe(true)
    expect(dialogOnly(at('/app/compute/workflow-runs/R1', { view: 'tasks', task: '3' }), at('/app/compute/workflow-runs/R1', { view: 'tasks' }))).toBe(true)
    expect(dialogOnly(at('/app/data/b1', { object: 'raw/a.fastq' }), at('/app/data/b1'))).toBe(true)
  })

  it('moves as before for a tab, a pager, another hash or another page', () => {
    expect(dialogOnly(at('/app/workbench', { tab: 'desk' }), at('/app/workbench', { tab: 'monitor' }))).toBe(false)
    expect(dialogOnly(at('/app/compute', { page: '2' }), at('/app/compute', { page: '1' }))).toBe(false)
    expect(dialogOnly(at('/app/data/b1', { object: 'raw/a.fastq', tab: 'versions' }), at('/app/data/b1'))).toBe(false)
    expect(dialogOnly(at('/app/workbench', { tab: 'desk', run: 'R1' }), at('/app/workbench', { tab: 'monitor' }))).toBe(false)
    expect(dialogOnly(at('/app/workbench', { run: 'R1' }, '#monitor-runs'), at('/app/workbench', {}, '#monitor-applets'))).toBe(false)
    expect(dialogOnly(at('/app/compute/R1', { run: 'R1' }), at('/app/workbench', { run: 'R1' }))).toBe(false)
    expect(dialogOnly(at('/app/workbench', { tab: 'monitor' }), at('/app/workbench', { tab: 'monitor' }))).toBe(false)
  })
})
