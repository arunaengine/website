// The simulated computer: the shell's commands, a join from a minted code, and the folder decisions.
import { describe, expect, it } from 'vitest'
import { createSimulation, type Simulation } from '../node'
import { body, tokenOf } from '../datasets/testing'

const DESKTOP = 'http://desktop.localhost:5173'

function clocked() {
  const clock = { now: Date.UTC(2026, 10, 28, 12, 0, 0) }
  return { clock, sim: createSimulation({ seed: 7, now: () => clock.now, wait: async () => undefined }) }
}

async function shell(sim: Simulation, command: string, args: unknown = {}) {
  const response = await sim.handle(new Request(`${DESKTOP}/__sim/desktop/${command}`, { method: 'POST', body: JSON.stringify(args) }))
  return { status: response.status, ...((await response.json()) as { answer?: any; error?: string }) }
}

function device(sim: Simulation, path: string, token: string, init: RequestInit = {}) {
  return sim.handle(new Request(`${DESKTOP}/__sim/nodes/d1/api/v1${path}`, { ...init, headers: { Authorization: `Bearer ${token}` } }))
}

describe('the desktop shell', () => {
  it('is injected under the desktop host only', async () => {
    const { sim } = clocked()
    const script = async (origin: string) => (await sim.handle(new Request(`${origin}/__sim/desktop.js`))).text()
    expect(await script(DESKTOP)).toContain('__ARUNA_DESKTOP__')
    expect(await script('http://127.0.0.1:5173')).not.toContain('__ARUNA_DESKTOP__')
  })

  it('refuses a command the real shell does not know', async () => {
    const { sim } = clocked()
    expect(await shell(sim, 'format_disk')).toMatchObject({ status: 404, error: 'unknown command: format_disk' })
  })

  it('leaves the realm without a computer until the desktop is opened', async () => {
    const { sim } = clocked()
    const realm = () => body(sim.handle(new Request('http://127.0.0.1:5173/api/v1/system/realm')))
    expect((await realm()).nodes).toHaveLength(3)
    await shell(sim, 'node_status')
    expect((await realm()).nodes.at(-1)).toMatchObject({ kind: 'user', connection_status: 'seen' })
  })

  it('joins the realm with a minted code and then talks to its own node', async () => {
    const { sim, clock } = clocked()
    await shell(sim, 'set_scene', { scene: 'first' })
    expect((await shell(sim, 'shell_context')).answer.realmUrl).toBeUndefined()
    await shell(sim, 'validate_realm', { input: 'aruna.example.org' })
    expect((await shell(sim, 'shell_context')).answer).toMatchObject({ realmUrl: 'https://aruna.example.org', apiBaseUrl: `${DESKTOP}/api/v1` })

    const token = tokenOf(sim, 'Tom Becker')
    const minted = await body(sim.handle(new Request(`${DESKTOP}/api/v1/access/onboarding/secrets`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ mode: 'User' }) })))
    await shell(sim, 'enroll_apply', { secret: minted.onboarding_secret, label: 'bench-pc' })
    expect((await shell(sim, 'node_status')).answer).toMatchObject({ enrolled: false, enrolling: true })
    clock.now += 6_000
    expect((await shell(sim, 'node_status')).answer).toMatchObject({ enrolled: true, enrolling: false, state: 'running' })
    expect((await shell(sim, 'shell_context')).answer.apiBaseUrl).toBe(`${DESKTOP}/__sim/nodes/d1/api/v1`)
    const status = await body(sim.handle(new Request(`${DESKTOP}/api/v1/access/onboarding/secrets/${minted.enrollment_id}/status`, { headers: { Authorization: `Bearer ${token}` } })))
    expect(status.status).toBe('claimed')
  })

  it('stops answering while the node is paused', async () => {
    const { sim, clock } = clocked()
    await shell(sim, 'node_settings_set', { settings: { paused: true } })
    expect((await shell(sim, 'node_status')).answer.state).toBe('stopped')
    expect((await device(sim, '/device/folders', tokenOf(sim, 'Lena Fischer'))).headers.get('x-sim-drop')).toBe('1')
    await shell(sim, 'node_settings_set', { settings: { paused: false } })
    expect((await shell(sim, 'node_status')).answer.state).toBe('starting')
    clock.now += 3_000
    expect((await device(sim, '/device/folders', tokenOf(sim, 'Lena Fischer'))).status).toBe(200)
  })
})

describe('linked folders', () => {
  it('answer 404 on a server node', async () => {
    const { sim } = clocked()
    expect((await sim.handle(new Request('http://127.0.0.1:5173/api/v1/device/folders'))).status).toBe(404)
  })

  it('take a decision only for the file that was shown', async () => {
    const { sim } = clocked()
    const token = tokenOf(sim, 'Lena Fischer')
    const { folders } = await body(device(sim, '/device/folders', token))
    const [folder] = folders
    expect(folder.counters).toMatchObject({ conflicts: 1, pending_replacements: 1, remote_deleted: 1, errors: 1 })
    const { entries } = await body(device(sim, `/device/folders/${folder.folder_id}/entries?state=conflict`, token))
    const act = (expected: object) => device(sim, `/device/folders/${folder.folder_id}/entries/${encodeURIComponent(entries[0].path)}/actions`, token, { method: 'POST', body: JSON.stringify({ action: 'keep_local', expected }) })
    expect((await act({ fingerprint: 'other', blake3: 'other' })).status).toBe(412)
    expect(await body(act(entries[0].local))).toMatchObject({ state: 'in_sync' })
    const after = await body(device(sim, `/device/folders/${folder.folder_id}`, token))
    expect(after.counters.conflicts).toBe(0)
  })

  it('finish an upload when its time is over', async () => {
    const { sim, clock } = clocked()
    const token = tokenOf(sim, 'Lena Fischer')
    const states = async () => (await body(device(sim, '/device/transfers', token))).uploads.map((entry: { state: string }) => entry.state)
    expect(await states()).toEqual(['transferring', 'transferring', 'retrying'])
    clock.now += 100_000
    expect(await states()).toEqual(['done', 'done', 'retrying'])
  })
})
