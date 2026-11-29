// Calls every function of src/lib/api/automations.ts against the simulated node's `handle`, so a
// drift between the module's shapes and the simulated node fails here. Key lists are tied to the
// module's types, so a type change without a matching answer fails too.
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/lib/api/automations'
import type { Simulation } from '../node'
import { ORIGIN, clockedSimulation, groupId, tokenOf } from './testing'

const MONDAY_MS = Date.UTC(2026, 10, 30, 9, 0, 0)
const HOUR_MS = 3_600_000

const AUTOMATION = {
  automation_id: 1, group_id: 1, name: 1, description: 1, host_node: 1, lifecycle: 1, pause_reason: 1, spec: 1, pending: 1, account: 1,
  approved_by: 1, approved_at: 1, created_by: 1, created_at: 1, updated_at: 1, revision: 1, workflow_id: 1,
} satisfies Record<keyof api.Automation, 1>
const SPEC = { triggers: 1, conditions: 1, stages: 1, scope: 1 } satisfies Record<keyof api.AutomationSpec, 1>
const SCOPE = { read: 1, write: 1, metadata: 1, workflows: 1, audiences: 1, secrets: 1, allow_downgrade: 1, allow_outside_input: 1, limits: 1 } satisfies Record<keyof api.AutomationScope, 1>
const LIMITS = {
  max_active_firings: 1, max_concurrent_workflows: 1, per_hour: 1, per_day: 1, bytes_per_day: 1, cpu_cores: 1, ram_bytes: 1, walltime_ms: 1, max_chain_depth: 1, effective: 1,
} satisfies Record<keyof api.AutomationLimits, 1>
const EFFECTIVE = { max_active_firings: 1, max_concurrent_workflows: 1, per_hour: 1, per_day: 1, bytes_per_day: 1, max_chain_depth: 1 } satisfies Record<keyof api.EffectiveLimits, 1>
const RUN = {
  firing_id: 1, automation_id: 1, group_id: 1, revision: 1, attempt: 1, state: 1, trigger_kind: 1, trigger_event: 1, stages: 1, resolutions: 1,
  created_at: 1, updated_at: 1, finished_at: 1, error: 1, reason: 1, conditions_checked: 1,
} satisfies Record<keyof api.AutomationRun, 1>
const STAGE = { name: 1, state: 1, attempt: 1, started_at: 1, finished_at: 1, error: 1, receipt: 1 } satisfies Record<keyof api.StageRun, 1>
const RECEIPT = {
  workflow_run_id: 1, outputs_count: 1, copied: 1, dataset_id: 1, notified: 1, approved_by: 1, rejected_by: 1, expires_at: 1, preview: 1,
} satisfies Record<keyof api.StageReceipt, 1>
const RESOLUTION = { stage: 1, done: 1, actor: 1, note: 1, at: 1 } satisfies Record<keyof api.StageResolution, 1>
const CHECK = { kind: 1, text: 1, held: 1, why: 1 } satisfies Record<keyof api.ConditionCheck, 1>
const KEPT = { event_id: 1, kind: 1, resource: 1, revision: 1, reason: 1, kept_at: 1, actor: 1, event: 1 } satisfies Record<keyof api.KeptEvent, 1>
const DIFF = {
  pending: 1, revision: 1, triggers_added: 1, triggers_removed: 1, conditions_added: 1, conditions_removed: 1, conditions_mode_before: 1, conditions_mode_after: 1,
  read_added: 1, read_removed: 1, write_added: 1, write_removed: 1, metadata_added: 1, metadata_removed: 1, workflows_added: 1, workflows_removed: 1,
  audiences_added: 1, audiences_removed: 1, secrets_added: 1, secrets_removed: 1, allow_downgrade_before: 1, allow_downgrade_after: 1,
  outside_input_before: 1, outside_input_after: 1, stages_added: 1, stages_removed: 1, stages_changed: 1, limits_before: 1, limits_after: 1,
  outside_input: 1, unsandboxed: 1, loop_warnings: 1, applet_warnings: 1, linked_applets: 1,
} satisfies Record<keyof api.AutomationDiff, 1>
const DRY_RUN = { ok: 1, diagnostics: 1, outside_input: 1, unsandboxed: 1, copy_previews: 1, workflows_checked: 1 } satisfies Record<keyof api.AutomationCheck, 1>
const SAVED = { workflow: 1, version: 1, automation: 1, identity_synced: 1 } satisfies Record<keyof api.SaveBundleResponse, 1>

const keys = (value: unknown) => Object.keys(value as object).sort()
const expectShape = (value: unknown, shape: object) => expect(keys(value)).toEqual(Object.keys(shape).sort())

function expectAutomation(value: api.Automation) {
  expectShape(value, AUTOMATION)
  expectShape(value.spec, SPEC)
  expectShape(value.spec.scope, SCOPE)
  expectShape(value.spec.scope.limits, LIMITS)
  expectShape(value.spec.scope.limits.effective, EFFECTIVE)
}

function expectRun(value: api.AutomationRun) {
  expectShape(value, RUN)
  for (const stage of value.stages) {
    expectShape(stage, STAGE)
    expectShape(stage.receipt, RECEIPT)
  }
  for (const resolution of value.resolutions) expectShape(resolution, RESOLUTION)
  for (const check of value.conditions_checked) expectShape(check, CHECK)
}

/** Sends the module's fetch calls into the simulation; `n3` hosts the seeded automations. */
function connect(sim: Simulation) {
  vi.stubGlobal('window', { location: { origin: ORIGIN } })
  vi.stubGlobal('fetch', (input: URL | string, init?: RequestInit) => sim.handle(new Request(String(input), init)))
  return (name: string, node = 'n3') => ({ baseUrl: node === 'n1' ? `${ORIGIN}/api/v1` : `${ORIGIN}/__sim/nodes/${node}/api/v1`, token: tokenOf(sim, name) })
}

async function refusal(work: Promise<unknown>) {
  return api.automationRefusal(await work.then(() => null, (error: unknown) => error))
}

const notice = {
  triggers: [{ kind: 'manual' as const }],
  stages: [{ name: 'tell', kind: 'notify' as const, audience: 'group_admins' as const, message: 'Done' }, { name: 'ok', kind: 'approval' as const, message: 'Go on?' }],
  scope: { audiences: ['group_admins' as const] },
}

afterEach(() => vi.unstubAllGlobals())

describe('the automations API against the simulated node', () => {
  it('reads, writes and decides a workflow that starts by itself', async () => {
    const clocked = clockedSimulation()
    clocked.clock.ms = MONDAY_MS
    const as = connect(clocked.sim)
    const plant = groupId(clocked.sim, 'Plant genomics')
    const lena = as('Lena Fischer')
    const jonas = as('Jonas Weber')

    const page = await api.listAutomations({ group_id: plant, limit: 2 }, lena)
    expect(page.items).toHaveLength(2)
    expect(page.next_cursor).not.toBeNull()
    page.items.forEach(expectAutomation)
    const rest = await api.listAutomations({ group_id: plant, cursor: page.next_cursor!, lifecycle: 'active' }, lena)
    expect(rest.items.every((item) => item.lifecycle === 'active')).toBe(true)

    const made = await api.createAutomation({ group_id: plant, name: 'Tell the admins', spec: notice }, lena)
    expectAutomation(made)
    expect(made.lifecycle).toBe('draft')
    expect((await api.getAutomation(made.automation_id, lena)).revision).toBe(made.revision)
    const described = await api.updateAutomation(made.automation_id, { expected_revision: made.revision, description: 'Asks before it goes on.' }, lena)
    expect(await refusal(api.updateAutomation(made.automation_id, { expected_revision: made.revision, name: 'Old' }, lena))).toMatchObject({ kind: 'stale' })

    const asked = await api.changeAutomation(made.automation_id, 'request-approval', described.revision, lena)
    expect(asked.lifecycle).toBe('waiting_for_approval')
    const diff = await api.getAutomationDiff(made.automation_id, lena)
    expectShape(diff, DIFF)
    expect(diff.stages_added).toEqual(['tell', 'ok'])
    expectShape(await api.checkAutomation(made.automation_id, { key: 'run1/a.fastq' }, lena), DRY_RUN)
    const graph = await api.getAutomationGraph(made.automation_id, lena)
    expect(graph.nodes.map((node) => node.id)).toEqual(['trigger:0', 'stage:tell', 'stage:ok'])

    expect(await refusal(api.changeAutomation(made.automation_id, 'approve', null, lena))).toMatchObject({ kind: 'forbidden' })
    const approved = await api.changeAutomation(made.automation_id, 'approve', null, jonas)
    expect(approved).toMatchObject({ lifecycle: 'active', pending: null })
    expect((await api.changeAutomation(made.automation_id, 'pause', approved.revision, lena)).lifecycle).toBe('paused')
    expect((await api.changeAutomation(made.automation_id, 'resume', null, lena)).lifecycle).toBe('active')
    expect(await refusal(api.changeAutomation(made.automation_id, 'resume', null, lena))).toMatchObject({ kind: 'conflict', detail: 'only approved paused automations can resume' })
    expect(await refusal(api.changeAutomation(made.automation_id, 'reject', null, jonas)).then((found) => found?.kind ?? 'none')).toBe('none')

    const started = await api.startAutomation(made.automation_id, { sample: 's1' }, lena)
    if (started.outcome !== 'started') throw new Error('the start was skipped')
    expectRun(started.run)
    expect(started.run.stages.map((stage) => stage.state)).toEqual(['succeeded', 'waiting_for_approval'])
    expect(await refusal(api.deleteAutomation(made.automation_id, lena))).toMatchObject({ kind: 'busy' })
    const decided = await api.decideRunStage(started.run.firing_id, 'ok', true, 'Fine', jonas)
    expect(decided.state).toBe('succeeded')
    expectRun(decided)

    const second = await api.startAutomation(made.automation_id, null, lena)
    const cancelled = await api.cancelAutomationRun(second.run.firing_id, lena)
    expect(cancelled.state).toBe('cancelled')
    expect(await refusal(api.resumeAutomationRun(second.run.firing_id, lena))).toMatchObject({ kind: 'conflict', detail: 'only failed firings can be resumed' })
    const third = await api.startAutomation(made.automation_id, null, lena)
    expect((await api.decideRunStage(third.run.firing_id, 'ok', false, null, jonas)).state).toBe('failed')

    const runs = await api.listAutomationRuns({ automation_id: made.automation_id, limit: 2 }, lena)
    expect(runs.items).toHaveLength(2)
    expect(runs.next_cursor).not.toBeNull()
    runs.items.forEach(expectRun)
    expect((await api.listAutomationRuns({ group_id: plant, state: 'cancelled' }, lena)).items.map((run) => run.firing_id)).toContain(second.run.firing_id)
    expectRun(await api.getAutomationRun(third.run.firing_id, lena))

    await api.deleteAutomation(made.automation_id, lena)
    await expect(api.deleteAutomation(made.automation_id, lena)).resolves.toBeUndefined()
    expect(await refusal(api.getAutomation(made.automation_id, lena))).toMatchObject({ kind: 'not_found' })
  })

  it('resolves, resumes and starts kept events', async () => {
    const clocked = clockedSimulation()
    clocked.clock.ms = MONDAY_MS
    const as = connect(clocked.sim)
    const plant = groupId(clocked.sim, 'Plant genomics')
    const lena = as('Lena Fischer')
    const jonas = as('Jonas Weber')
    const named = async (name: string) => (await api.listAutomations({ group_id: plant }, lena)).items.find((item) => item.name === name)!

    const share = await named('Share results')
    await api.changeAutomation(share.automation_id, 'approve', null, jonas)
    const run = await api.startAutomation(share.automation_id, null, lena)
    clocked.clock.ms += HOUR_MS
    await api.decideRunStage(run.run.firing_id, 'agree', true, null, jonas)
    expect((await api.getAutomationRun(run.run.firing_id, lena)).state).toBe('needs_attention')
    const resolved = await api.resolveRunStage(run.run.firing_id, { stage: 'copy', done: false, note: 'Not there' }, lena)
    expect(resolved.state).toBe('failed')
    expectShape(resolved.resolutions[0], RESOLUTION)
    const resumed = await api.resumeAutomationRun(run.run.firing_id, lena)
    expect(resumed.attempt).toBe(2)

    const ingest = await named('Ingest new reads')
    const kept = await api.listKeptEvents(ingest.automation_id, lena)
    expect(kept.length).toBeGreaterThan(0)
    kept.forEach((event) => expectShape(event, KEPT))
    expect(await refusal(api.startKeptEvents(ingest.automation_id, [kept[0]!.event_id], lena))).toMatchObject({ kind: 'not_active' })
    await api.changeAutomation(ingest.automation_id, 'resume', null, lena)
    const fromEvents = await api.startKeptEvents(ingest.automation_id, [kept[0]!.event_id], lena)
    expect(fromEvents).toHaveLength(1)
    fromEvents.forEach(expectRun)
  })

  it('saves a bundle and tells each start refusal apart', async () => {
    const clocked = clockedSimulation()
    clocked.clock.ms = MONDAY_MS
    const as = connect(clocked.sim)
    const { sim } = clocked
    const plant = groupId(sim, 'Plant genomics')
    const lena = as('Lena Fischer')
    const jonas = as('Jonas Weber')
    const named = async (name: string) => (await api.listAutomations({ group_id: plant }, lena)).items.find((item) => item.name === name)!

    const bucket = sim.state.world.buckets.find((entry) => entry.groupId === plant && entry.nodeSlug === 'n3')!.name
    const nil = '00000000000000000000000000'
    const saved = await api.saveWorkflowBundle({
      group_id: plant,
      workflow: { name: 'Plot', source: { uwe_yaml: 'uwe_version: "1"\nname: hello\nsteps:\n  plot:\n    tool: plot-counts\n    version: 0.1.0\n' } },
      automation: { name: 'Plot daily', spec: { triggers: [{ kind: 'manual' }], stages: [{ name: 'run', kind: 'run', workflow_id: nil, version: 0, output_bucket: bucket, output_prefix: 'saved/' }], scope: { workflows: [{ workflow_id: nil, version: 0 }] } } },
    }, lena)
    expectShape(saved, SAVED)
    expectAutomation(saved.automation)
    expect(saved.workflow.automation_id).toBe(saved.automation.automation_id)

    const hello = await named('Say hello on demand')
    expect((await api.startAutomation(hello.automation_id, null, lena)).outcome).toBe('started')
    expect(await refusal(api.startAutomation(hello.automation_id, null, lena))).toMatchObject({ kind: 'limited', retryAfter: 30 })
    expect(await refusal(api.startAutomation((await named('Ingest new reads')).automation_id, null, lena))).toMatchObject({ kind: 'not_active' })
    expect(await refusal(api.createAutomation({ group_id: plant, name: ' ', spec: notice }, lena))).toMatchObject({ kind: 'invalid' })
    expect(await refusal(api.getAutomation(hello.automation_id, as('Lena Fischer', 'n1')))).toMatchObject({ kind: 'not_found' })

    const review = await named('Count genes in office hours')
    await api.changeAutomation(review.automation_id, 'approve', review.revision, jonas)
    clocked.clock.ms = Date.UTC(2026, 10, 30, 21, 0, 0)
    const skipped = await api.startAutomation(review.automation_id, null, lena)
    expect(skipped).toMatchObject({ outcome: 'skipped', run: { state: 'skipped' } })
    if (skipped.outcome === 'skipped') expect(skipped.message).toBe(skipped.run.reason)
    expectRun(skipped.run)

    await sim.handle(new Request(`${ORIGIN}/api/v1/system/realm/features`, {
      method: 'PUT', headers: { Authorization: `Bearer ${tokenOf(sim, 'Maria Keller')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ features: { automations: { mode: 'scoped', default: true, groups: { [plant]: false } } } }),
    }))
    expect(await refusal(api.startAutomation(review.automation_id, null, lena))).toMatchObject({ kind: 'feature_off', feature: 'automations', scope: 'group' })
  })
})
