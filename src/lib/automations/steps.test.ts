import { describe, expect, it } from 'vitest'
import type { AutomationStage, StageRun } from '@/lib/api/automations'
import { copyFolder, runSteps, stepError, stepKind } from './steps'

const receipt = { workflow_run_id: null, outputs_count: 0, copied: [], dataset_id: null, notified: null, approved_by: null, rejected_by: null, expires_at: null, preview: null }
const stage = (extra: Partial<StageRun> = {}): StageRun => ({ name: 'share', state: 'succeeded', attempt: 1, started_at: null, finished_at: null, error: null, receipt, ...extra })
const copy: AutomationStage = { name: 'share', kind: 'copy', from_stage: 'check', dest_bucket: 'results', dest_template: 'shared/{filename}' }

describe('the steps of a start', () => {
  it('uses the workflow only while it has the revision that made the run', () => {
    const automation = { revision: 4, spec: { stages: [copy] } as never }
    expect(runSteps({ revision: 4 }, automation)).toEqual([copy])
    expect(runSteps({ revision: 3 }, automation)).toBeNull()
    expect(runSteps({ revision: 3 }, null)).toBeNull()
  })

  it('names a step from the workflow, else from what the run recorded', () => {
    expect(stepKind(stage(), copy)).toBe('Copy files')
    expect(stepKind(stage({ receipt: { ...receipt, workflow_run_id: 'r' } }), null)).toBe('Run a workflow')
    expect(stepKind(stage({ state: 'waiting_for_approval' }), null)).toBe('Wait for approval')
    expect(stepKind(stage({ receipt: { ...receipt, notified: 0 } }), null)).toBe('Send a notice')
    expect(stepKind(stage({ state: 'pending' }), null)).toBeNull()
  })

  it('finds the folder a copy wrote to and says errors in plain words', () => {
    expect(copyFolder([{ source_key: 'a', source_version: 'v', dest_bucket: 'results', dest_key: 'shared/2026/a.txt', dest_version: 'w', bytes: 1 }])).toEqual({ bucket: 'results', prefix: 'shared/2026/' })
    expect(copyFolder([])).toBeNull()
    const rejected = { ...receipt, rejected_by: 'admin' }
    expect(stepError(stage({ state: 'failed', error: 'rejected by approver', receipt: rejected }))).toEqual({ text: 'A group admin rejected this step.', reported: null })
    expect(stepError(stage({ state: 'failed', error: 'Reads too short', receipt: rejected }))?.text).toBe('A group admin rejected this step. Their note: Reads too short')
    expect(stepError(stage({ state: 'needs_attention', error: 'copy plan lost' }))?.reported).toBe('copy plan lost')
    expect(stepError(stage())).toBeNull()
  })
})
