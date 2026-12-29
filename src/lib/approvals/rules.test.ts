import { describe, expect, it } from 'vitest'
import type { Automation, StageRun } from '@/lib/api/automations'
import type { InstallView } from '@/lib/api/plugins'
import type { Access, Features } from '@/lib/automations/rights'
import { NO_GRANTS, sampleApplet } from '@/lib/applets/testing'
import { appletRow, approvalCount, byAge, DECIDES, endLine, KINDS, offText, openedRow, pluginRow, stepRows, whoLine, workflowRow, type HeldRun, type PartState } from './rules'

const admin: Access = { write: true, admin: true }
const member: Access = { write: true, admin: false }
const unknown: Access = { write: null, admin: null }
const on: Features = { automations: true, applets: true }
const NOW = new Date('2026-11-29T10:00:00Z')

const spec = { triggers: [{ kind: 'manual' }], stages: [], conditions: { mode: 'all', items: [] }, scope: {} } as unknown as Automation['spec']
const automation = (extra: Partial<Automation>) => ({ automation_id: 'a1', name: 'Count genes', lifecycle: 'active', pending: null, approved_by: null, spec, revision: 3, host_node: 'n3', ...extra }) as Automation
const pending = { spec, requested_by: 'u1', requested_at: '2026-11-28T08:00:00Z' }

const stage = (name: string, state: StageRun['state']) => ({ name, state, started_at: '2026-11-28T09:00:00Z', receipt: { expires_at: null } }) as unknown as StageRun
const run = (extra: Partial<HeldRun>) => ({ firing_id: 'f1', automation_id: 'a1', state: 'waiting_for_approval', trigger_kind: 'manual', trigger_event: { kind: 'manual', actor: 'u2', values: {} }, stages: [stage('check', 'succeeded'), stage('review', 'waiting_for_approval')], created_at: '2026-11-28T07:00:00Z', holder: 'n3', ...extra }) as HeldRun

const install = (extra: Partial<InstallView>) => ({ id: 'i1', plugin: 'fastq-qc', version: '0.4.0', status: 'blocked', blocked_reason: null, summary: { title: 'Check FASTQ quality', permissions: [{ permission: 'write', required: true, granted: [] }] }, ...extra }) as unknown as InstallView

describe('rows of what waits', () => {
  it('lists a first approval and a change, never a workflow without a request', () => {
    expect(workflowRow(automation({ lifecycle: 'waiting_for_approval', pending }), true, NOW)).toMatchObject({ kind: 'workflow', what: 'New workflow\u2003Manual', by: { person: 'u1' }, at: pending.requested_at })
    expect(workflowRow(automation({ pending, approved_by: 'u3' }), false, NOW)?.what).toBe('Changed workflow\u2003Approved version still runs')
    expect(workflowRow(automation({ pending, approved_by: 'u3', lifecycle: 'paused', pause_reason: 'owner' }), false, NOW)?.what).toBe('Changed workflow\u2003Paused by a person')
    expect(workflowRow(automation({}), true, NOW)).toBeNull()
    expect(workflowRow(automation({ lifecycle: 'removed', pending }), true, NOW)).toBeNull()
  })

  it('lists each waiting step of a run with its workflow and who started it', () => {
    const rows = stepRows(run({}), 'Share checked reads', () => true, NOW)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'workflow', subject: 'step', name: 'Share checked reads', what: 'Run', by: { person: 'u2' }, at: '2026-11-28T09:00:00Z' })
    const upload = run({ trigger_kind: 'data_uploaded', trigger_event: { kind: 'data_uploaded', bucket: 'raw', key: 'a.fastq', version_id: 'v', path: '/p', size_bytes: null } })
    expect(stepRows(upload, null, () => true, NOW)[0]).toMatchObject({ name: 'A workflow', by: { text: 'The file raw/a.fastq, size not known, was uploaded' } })
    expect(stepRows(run({ state: 'running' }), 'Share', () => true, NOW)).toEqual([])
    const both = run({ stages: [stage('check', 'waiting_for_approval'), stage('review', 'waiting_for_approval')] })
    expect(stepRows(both, 'Share', () => true, NOW).map((row) => row.what)).toEqual(['Run\u2003Step check', 'Run\u2003Step review'])
  })

  it('says what a plugin update asks for and leaves an unstated asker unstated', () => {
    expect(pluginRow(install({}), true)).toMatchObject({ kind: 'plugin', name: 'Check FASTQ quality', what: 'Version 0.4.0 asks for 1 new right. It runs nothing until a group admin approves it.', by: null, at: null })
    expect(pluginRow(install({ requested_by: 'u1', requested_at: Date.parse('2026-11-21T10:05:00Z') }), true)).toMatchObject({ by: { person: 'u1' }, at: '2026-11-21T10:05:00.000Z' })
  })

  it('puts the oldest request first and one without a time last', () => {
    const rows = [pluginRow(install({}), true), workflowRow(automation({ lifecycle: 'waiting_for_approval', pending }), true, NOW)!, ...stepRows(run({}), 'Share', () => true, NOW)]
    expect(byAge(rows).map((row) => row.subject)).toEqual(['workflow', 'step', 'plugin'])
  })
})

describe('who decides', () => {
  it('lets a group admin with WRITE decide a workflow, never a member or an unknown person', () => {
    const waits = automation({ lifecycle: 'waiting_for_approval', pending })
    expect(DECIDES.workflow(waits, admin, on)).toBe(true)
    expect(DECIDES.workflow(waits, { write: false, admin: true }, on)).toBe(false)
    expect(DECIDES.workflow(waits, member, on)).toBe(false)
    expect(DECIDES.workflow(waits, unknown, on)).toBe(false)
    // Reject keeps the approved spec, so it stays open while the feature is off.
    expect(DECIDES.workflow(waits, admin, { automations: false, applets: false })).toBe(true)
  })

  it('closes a step whose time to decide has passed', () => {
    const waiting = run({})
    const expired = { ...stage('review', 'waiting_for_approval'), receipt: { expires_at: '2026-11-29T09:00:00Z' } } as unknown as StageRun
    expect(DECIDES.step(waiting, waiting.stages[1]!, admin, on, NOW.getTime())).toBe(true)
    expect(DECIDES.step(waiting, expired, admin, on, NOW.getTime())).toBe(false)
    expect(DECIDES.step(waiting, waiting.stages[1]!, member, on, NOW.getTime())).toBe(false)
  })

  it('says who decides once, and what a person who may not decide can do', () => {
    expect(whoLine('Plant genomics', [...KINDS], true)).toBe("A group admin of Plant genomics decides workflows, runs that wait at a step and plugin updates. A member who writes the group's data decides applet versions, a group admin those that ask for grants.")
    expect(whoLine('Plant genomics', [KINDS[1]!], false)).toBe('A group admin of Plant genomics decides plugin updates. You can read what waits.')
    expect(whoLine('Plant genomics', [...KINDS], false, true)).toContain('You can reject applet versions and approve those without grants.')
    expect(whoLine('Plant genomics', [...KINDS], false, false)).toContain('You can read what waits.')
  })
})

describe('applet versions', () => {
  const writer = { read: true, write: true, admin: false }
  const groupAdmin = { read: true, write: true, admin: true }
  const reader = { read: true, write: false, admin: false }
  const appletsOn = { applets: true, automations: true }
  const appletsOff = { applets: false, automations: true }
  const waiting = (grants = NO_GRANTS) => sampleApplet({ live_version: 1, versions: [...sampleApplet().versions, { version: 2, commit: null, state: 'private', created_by: 'u1', created_at: '2026-11-27T08:00:00Z', approved_by: null }],
    pending: { version: 2, access: 'public', grants, origins: [], requested_by: 'u1', requested_at: '2026-11-28T08:00:00Z' } })
  const reads = { ...NO_GRANTS, read: ['/r/g/g1/data/n1/raw/**'] }

  it('lets a member who writes decide a version without grants, and only a group admin approve grants', () => {
    expect(DECIDES.applet(waiting(), writer, appletsOn)).toEqual({ approve: true, reject: true })
    expect(DECIDES.applet(waiting(reads), writer, appletsOn)).toEqual({ approve: false, reject: true })
    expect(DECIDES.applet(waiting(reads), groupAdmin, appletsOn)).toEqual({ approve: true, reject: true })
    expect(DECIDES.applet(waiting(), reader, appletsOn)).toEqual({ approve: false, reject: false })
  })

  it('keeps Reject while applets are off and leaves Approve out', () => {
    expect(DECIDES.applet(waiting(), groupAdmin, appletsOff)).toEqual({ approve: false, reject: true })
    expect(DECIDES.applet(waiting(), groupAdmin, { applets: null, automations: null })).toEqual({ approve: false, reject: true })
  })

  it('makes a row only for a version that waits, said in a few words', () => {
    const row = appletRow(waiting(reads), true)
    expect(row).toMatchObject({ key: 'applet:01KAPPLET0000000000000001', kind: 'applet', name: 'Submit reads', by: { person: 'u1' }, at: '2026-11-28T08:00:00Z', decides: true })
    expect(row?.what).toBe('Version 2, update of version 1, 1 grant.')
    expect(appletRow(sampleApplet(), true)).toBeNull()
    expect(appletRow({ ...waiting(), lifecycle: 'taken_down' }, true)).toBeNull()
  })

  it('says a withdrawal in its own words', () => {
    expect(endLine('withdraw', 'Submit reads')?.text).toBe('Withdrew the request for Submit reads.')
  })
})

describe('the count of the tab', () => {
  it('counts only once every asked kind answered; off and refused kinds count nothing', () => {
    expect(approvalCount(['ready', 'ready'], 3)).toBe(3)
    expect(approvalCount(['ready', 'refused'], 0)).toBe(0)
    expect(approvalCount(['off', 'ready'], 2)).toBe(2)
    expect(approvalCount(['ready', 'loading'], 2)).toBeNull()
    expect(approvalCount(['unknown', 'ready'], 1)).toBeNull()
  })
})

describe('the line after a review', () => {
  it('confirms a decision and says when nothing waits any more', () => {
    expect(endLine('approve', 'Count genes')).toEqual({ tone: 'success', text: 'Approved Count genes.' })
    expect(endLine('reject', 'Count genes')?.text).toBe('Rejected Count genes.')
    expect(endLine('meantime', 'Count genes')?.tone).toBe('warning')
    expect(endLine('decided', 'Check FASTQ quality')?.text).toContain('was decided or withdrawn')
    expect(endLine('stale', 'Count genes')).toBeNull()
  })
})

describe('an item named in the address', () => {
  const rows = [workflowRow(automation({ lifecycle: 'waiting_for_approval', pending }), true, NOW)!]
  const parts = (workflow: PartState, plugin: PartState = 'ready', applet: PartState = 'ready') => ({ workflow: { state: workflow }, plugin: { state: plugin }, applet: { state: applet } })

  it('finds its row, or says it no longer waits once its kind is read', () => {
    expect(openedRow('workflow:a1', rows, parts('loading'))).toBe(rows[0])
    expect(openedRow('workflow:a2', rows, parts('ready'))).toBe('gone')
    expect(openedRow('applet:x1', rows, parts('ready'))).toBe('gone')
  })

  it('waits while its kind is read or unknown, and says nothing where the person may not see it', () => {
    expect(openedRow('workflow:a2', rows, parts('loading'))).toBeNull()
    expect(openedRow('step:f1:review', rows, parts('unknown'))).toBeNull()
    expect(openedRow('plugin:i1', rows, parts('ready', 'refused'))).toBe('hidden')
    expect(openedRow('workflow:a2', rows, parts('off'))).toBe('hidden')
  })
})

describe('why a kind is off', () => {
  const workflow = KINDS.find((kind) => kind.key === 'workflow')!

  it('names Workflows off for the group, not the realm, when automatic starts only need them', () => {
    const features = {
      workflows: { state: 'off' as const, reason: 'group' as const },
      automations: { state: 'off' as const, reason: 'dependency' as const, dependency: 'workflows' as const },
    }
    expect(offText(workflow, features, 'Plant genomics')).toBe('workflows are turned off for Plant genomics')
  })

  it('names Runs off on this node two steps down, and the kind itself when it is off', () => {
    const chain = {
      runs: { state: 'off' as const, reason: 'node' as const },
      workflows: { state: 'off' as const, reason: 'dependency' as const, dependency: 'runs' as const },
      automations: { state: 'off' as const, reason: 'dependency' as const, dependency: 'workflows' as const },
    }
    expect(offText(workflow, chain, 'Plant genomics')).toBe('runs are turned off on this node')
    expect(offText(workflow, { automations: { state: 'off', reason: 'realm' } }, 'Plant genomics')).toBe('automatic workflow starts are turned off in this realm')
  })

  it('says nothing while the feature is on or not known', () => {
    expect(offText(workflow, { automations: { state: 'on', reason: 'default' } }, 'Plant genomics')).toBeNull()
    expect(offText(workflow, { automations: { state: 'unknown', reason: 'unreadable' } }, 'Plant genomics')).toBeNull()
    expect(offText(workflow, undefined, 'Plant genomics')).toBeNull()
  })
})
