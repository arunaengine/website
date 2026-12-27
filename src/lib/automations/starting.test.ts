import { describe, expect, it } from 'vitest'
import type { Automation, AutomationRun, AutomationStage, KeptEvent } from '@/lib/api/automations'
import { mayStart, type Access, type Features } from './rights'
import { againLead, keptOf, runLead, startFields, startWhy, studioTo } from './starting'

const member: Access = { write: true, admin: false }
const reader: Access = { write: false, admin: false }
const unknown: Access = { write: null, admin: null }
const on: Features = { automations: true, applets: true }
const off: Features = { automations: false, applets: true }

const tool = (name: string, values: object = {}): Extract<AutomationStage, { kind: 'run' }> => ({ name, kind: 'run', workflow_id: 'W1', version: 2, values_json: JSON.stringify(values) })
const tell: AutomationStage = { name: 'tell', kind: 'notify', audience: 'group_admins', message: 'Done.' }

function workflow(extra: Partial<Automation> = {}, triggers: Automation['spec']['triggers'] = [{ kind: 'manual' }], stages: AutomationStage[] = [tool('count'), tell]): Automation {
  return {
    automation_id: 'A1', group_id: 'G1', name: 'Nightly check', description: '', host_node: 'N3', lifecycle: 'active', pause_reason: null,
    spec: { triggers, conditions: { mode: 'all', items: [] }, stages, scope: {} as Automation['spec']['scope'] },
    pending: null, account: null, approved_by: 'U1', approved_at: null, created_by: 'U1', created_at: '', updated_at: '', revision: 3, workflow_id: null, ...extra,
  }
}

const upload = { kind: 'data_uploaded', bucket: 'raw', key: 'a.fastq', version_id: 'V1', path: '/p', size_bytes: 10 } as const
function run(extra: Partial<AutomationRun> = {}): AutomationRun {
  return {
    firing_id: 'F1', automation_id: 'A1', group_id: 'G1', revision: 3, attempt: 1, state: 'succeeded', trigger_kind: 'manual',
    trigger_event: { kind: 'manual', actor: 'U1', values: {} }, stages: [], resolutions: [], created_at: '', updated_at: '', finished_at: null, error: null, reason: null, conditions_checked: [], ...extra,
  }
}
const keptUpload: KeptEvent = { event_id: 'E1', kind: 'data_uploaded', resource: 'raw/a.fastq', revision: 'V1', reason: 'paused', kept_at: '', actor: null, event: { ...upload } }

describe('Run of a workflow', () => {
  it('leads a workflow with several steps to the launch page of the whole workflow on its node', () => {
    expect(runLead(workflow(), member, on, 'Plant genomics')).toEqual({ kind: 'whole', to: { name: 'automation-launch', params: { automationId: 'A1' }, query: { node: 'N3' } } })
  })

  it('leads a workflow of one tool step to the launch page of those tools, also with automatic starts off', () => {
    const lead = runLead(workflow({}, [{ kind: 'manual' }], [tool('count')]), member, off, 'Plant genomics')
    expect(lead).toEqual({ kind: 'tools', to: { name: 'workflow-launch', params: { workflowId: 'W1' }, query: { version: '2', automation: 'A1' } } })
  })

  it('says why for a reader, a paused workflow, no Manual trigger and starts off', () => {
    expect(runLead(workflow(), reader, on, 'Plant genomics')).toEqual({ kind: 'why', text: 'You have read-only access in Plant genomics, so you cannot start runs.' })
    expect(runLead(workflow({ lifecycle: 'paused' }), member, on, 'G')).toEqual({ kind: 'why', text: 'Nightly check is paused, so it cannot start until it is on.' })
    expect(runLead(workflow({}, [{ kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }]), member, on, 'G')).toMatchObject({ text: 'Nightly check has no Manual trigger, so nobody can start it by hand.' })
    expect(runLead(workflow(), member, off, 'Plant genomics')).toMatchObject({ text: 'Automatic workflow starts are turned off for Plant genomics, so Nightly check cannot start.' })
  })

  it('claims nothing while rights or features are unknown', () => {
    expect(runLead(workflow(), unknown, on, 'G')).toBeNull()
    expect(runLead(workflow(), member, { automations: null, applets: null }, 'G')).toBeNull()
  })

  it('allows a start by hand exactly where the rights do', () => {
    for (const access of [member, reader]) {
      for (const features of [on, off]) {
        for (const lifecycle of ['active', 'paused', 'draft'] as const) {
          const found = workflow({ lifecycle })
          expect(startWhy(found, access, features, 'G', 'hand') === '').toBe(mayStart(found, access, features))
        }
      }
    }
  })
})

describe('Run again of a start', () => {
  it('fills a start by hand in again and starts a schedule start by hand without values', () => {
    expect(againLead(run(), workflow(), null, member, on, 'G')).toMatchObject({ kind: 'whole', to: { query: { node: 'N3', again: 'F1' } } })
    const scheduled = run({ trigger_kind: 'schedule', trigger_event: { kind: 'schedule', at: '' } })
    expect(againLead(scheduled, workflow({}, [{ kind: 'manual' }, { kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }]), null, member, on, 'G')).toMatchObject({ kind: 'whole', to: { query: { node: 'N3' } } })
    expect(againLead(scheduled, workflow({}, [{ kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }]), null, member, on, 'G')).toMatchObject({ kind: 'why' })
  })

  it('fills the tools in from the workflow run of a one tool start', () => {
    const done = run({ stages: [{ name: 'count', state: 'succeeded', attempt: 1, started_at: null, finished_at: null, error: null, receipt: { workflow_run_id: 'R9' } as never }] })
    expect(againLead(done, workflow({}, [{ kind: 'manual' }], [tool('count')]), null, member, on, 'G')).toEqual({
      kind: 'tools', to: { name: 'workflow-launch', params: { workflowId: 'W1' }, query: { version: '2', automation: 'A1', again: 'R9', node: 'N3' } },
    })
  })

  it('starts an event start again only while the node keeps its event', () => {
    const fromUpload = run({ trigger_kind: 'data_uploaded', trigger_event: { ...upload }, state: 'skipped' })
    const uploads = workflow({}, [{ kind: 'data_uploaded', bucket: 'raw' }])
    expect(againLead(fromUpload, uploads, null, member, on, 'G')).toBeNull()
    expect(againLead(fromUpload, uploads, [keptUpload], member, on, 'G')).toMatchObject({ kind: 'whole', to: { query: { event: 'E1' } } })
    expect(againLead(fromUpload, uploads, [], member, on, 'G')).toEqual({ kind: 'why', text: 'The node keeps no copy of the upload that started this run, so it cannot start again.' })
  })

  it('offers nothing while a start goes on and says why for a deleted workflow', () => {
    expect(againLead(run({ state: 'running' }), workflow(), null, member, on, 'G')).toBeNull()
    expect(againLead(run(), null, null, member, on, 'G')).toMatchObject({ kind: 'why', text: 'The workflow of this run was deleted, so it cannot start again.' })
  })

  it('matches a kept event by its content whatever the order of its keys', () => {
    const reordered = { size_bytes: 10, path: '/p', version_id: 'V1', key: 'a.fastq', bucket: 'raw', kind: 'data_uploaded' } as const
    expect(keptOf({ trigger_event: reordered }, [keptUpload])?.event_id).toBe('E1')
    expect(keptOf({ trigger_event: { ...upload, version_id: 'V2' } }, [keptUpload])).toBeNull()
  })
})

describe('values of a start by hand', () => {
  it('asks each trigger value of the steps once, also the ones an upload would bring', () => {
    const spec = workflow({}, [{ kind: 'manual' }, { kind: 'data_uploaded', bucket: 'raw' }], [
      tool('count', { sample: '{{trigger.sample}}', note: 'From {{trigger.sample}} on {{trigger.lane}}', file: '{{trigger.key}}', all: '{{trigger.values}}' }),
      { ...tool('report'), inputs_json: JSON.stringify({ reads: '{{trigger.reads}}' }) },
    ]).spec
    expect(startFields(spec).map((field) => [field.key, field.input, field.stage])).toEqual([['sample', 'sample', 'count'], ['lane', 'note', 'count'], ['key', 'file', 'count'], ['reads', 'reads', 'report']])
  })

  it('asks for the bucket and the key of an address under their own names', () => {
    const spec = workflow({}, [{ kind: 'manual' }, { kind: 'data_uploaded', bucket: 'raw' }], [
      tool('count', { reads: 's3://{{trigger.bucket}}/{{trigger.key}}', note: 'From {{trigger.lane}}' }),
    ]).spec
    expect(startFields(spec).map((field) => [field.key, field.part])).toEqual([['bucket', true], ['key', true], ['lane', undefined]])
  })

  it('reads a value by the input that takes it alone, whatever the order of the inputs', () => {
    const triggers = [{ kind: 'manual' }, { kind: 'data_uploaded', bucket: 'raw' }] as Parameters<typeof workflow>[1]
    // An event brings `size_bytes`; `threads` comes only by hand.
    for (const key of ['size_bytes', 'threads']) {
      for (const inputs of [{ size: `{{trigger.${key}}}`, note: `With {{trigger.${key}}}` }, { note: `With {{trigger.${key}}}`, size: `{{trigger.${key}}}` }]) {
        const [field] = startFields(workflow({}, triggers, [tool('count', inputs)]).spec)
        expect([field?.input, field?.part]).toEqual(['size', undefined])
      }
    }
  })

  it('passes over steps whose values do not parse', () => {
    expect(startFields(workflow({}, [{ kind: 'manual' }], [{ ...tool('count'), values_json: '{not json' }]).spec)).toEqual([])
  })
})

describe('the Studio of a workflow with triggers', () => {
  it('names the node that holds the workflow, and leaves the node out only when none is known', () => {
    expect(studioTo('flow', 'node-3')).toEqual({ name: 'automation-edit', params: { automationId: 'flow' }, query: { node: 'node-3' } })
    expect(studioTo('flow', null)).toEqual({ name: 'automation-edit', params: { automationId: 'flow' }, query: {} })
  })
})
