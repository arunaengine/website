// Checks the plugin routes of the simulated node through `handle`, shaped as the real node answers.
import { describe, expect, it } from 'vitest'
import type { InstallSummary, InstallView, PluginView, RunView, UpdateView } from '../../src/lib/api/plugins'
import { answer, call, clockedSimulation, groupId, post, tokenOf } from '../workflows/testing'

const artifact = (manifest: object) => {
  const text = new TextEncoder().encode(JSON.stringify(manifest))
  return new Uint8Array([0, 0x61, 0x73, 0x6d, ...text]) as Uint8Array<ArrayBuffer>
}

describe('registry', () => {
  it('publishes for realm admins only, the same bytes once', async () => {
    const { sim } = clockedSimulation()
    const bytes = artifact({ name: 'tiny-plugin', version: '0.0.1', title: 'Tiny', triggers: ['manual'], manual: {} })
    const send = (name: string, body: Uint8Array<ArrayBuffer>) => answer<PluginView & { error?: string }>(sim, '/plugins', { method: 'POST', body: new Blob([body]), token: tokenOf(sim, name) })
    expect((await send('Jonas Weber', bytes)).status).toBe(403)
    const first = await send('Maria Keller', bytes)
    expect(first.status).toBe(201)
    expect(first.body).toMatchObject({ name: 'tiny-plugin', version: '0.0.1', title: 'Tiny', size: bytes.length })
    expect(first.body.digest).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect((await send('Maria Keller', bytes)).body.digest).toBe(first.body.digest)
    const other = await send('Maria Keller', artifact({ name: 'tiny-plugin', version: '0.0.1', title: 'Changed' }))
    expect(other.status).toBe(409)
    expect((await send('Maria Keller', new Uint8Array([1, 2, 3]))).status).toBe(400)
    const listed = await answer<{ plugins: PluginView[] }>(sim, '/plugins', { token: tokenOf(sim, 'Tom Becker') })
    expect(listed.body.plugins.filter((plugin) => plugin.name === 'tiny-plugin')).toHaveLength(1)
  })
})

describe('installs', () => {
  it('lists for group admins and refuses members', async () => {
    const { sim } = clockedSimulation()
    const plant = groupId(sim, 'Plant genomics')
    const admin = await answer<{ installs: InstallView[] }>(sim, `/plugin-installs?group=${plant}`, { token: tokenOf(sim, 'Jonas Weber') })
    expect(admin.body.installs.map((install) => [install.plugin, install.status])).toEqual(expect.arrayContaining([['dataset-announcer', 'active'], ['orcid-sync', 'paused'], ['fastq-qc', 'blocked']]))
    expect((await answer(sim, `/plugin-installs?group=${plant}`, { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(403)
  })

  it('checks settings, rights and secrets before it installs what the preview showed', async () => {
    const { sim } = clockedSimulation()
    const plant = groupId(sim, 'Plant genomics')
    const jonas = tokenOf(sim, 'Jonas Weber')
    const realm = sim.state.world.realmId
    const ask = (body: object, preview = true) => answer<InstallSummary & InstallView & { error: string }>(sim, `/plugins/chat-notify/installs${preview ? '?preview=true' : ''}`, { token: jonas, ...post({ group: plant, ...body }) })
    expect((await ask({})).body.error).toBe('settings: `channel` needs a value')
    expect((await ask({ settings: { channel: 3 } })).body.error).toBe('settings: `channel` has the wrong type or an invalid value')
    expect((await ask({ settings: { channel: '#data' }, grants: { read: ['/elsewhere/**'] } })).body.error).toBe('`/elsewhere/**` is not a read resource of this group')
    const checked = await ask({ settings: { channel: '#data' }, grants: { read: [`/${realm}/g/${plant}/meta/**`] } })
    expect(checked.status).toBe(200)
    expect(checked.body.permissions).toEqual([{ permission: 'read', required: true, granted: [`/${realm}/g/${plant}/meta/**`] }])
    expect(checked.body.secrets).toEqual([{ slot: 'chat_hook', kind: 'header', secret: 'group:chat-hook', value: true }])
    const done = await ask({ id: checked.body.id, version: checked.body.digest, settings: { channel: '#data' }, grants: { read: [`/${realm}/g/${plant}/meta/**`] } }, false)
    expect(done.status).toBe(201)
    expect(done.body.id).toBe(checked.body.id)
    const zenodo = await answer<{ error: string }>(sim, '/plugins/zenodo-mirror/installs?preview=true', { token: jonas, ...post({ group: plant }) })
    expect(zenodo.body.error).toBe('no bearer secret `group:zenodo-token` for `zenodo_token`')
    const runner = await answer<{ error: string }>(sim, '/plugins/cluster-runner/installs?preview=true', { token: jonas, ...post({ group: plant }) })
    expect(runner.status).toBe(400)
  })

  it('blocks an update that writes until write is granted, and moves back', async () => {
    const { sim } = clockedSimulation()
    const plant = groupId(sim, 'Plant genomics')
    const jonas = tokenOf(sim, 'Jonas Weber')
    const list = (await answer<{ installs: InstallView[] }>(sim, `/plugin-installs?group=${plant}`, { token: jonas })).body.installs
    const announcer = list.find((install) => install.plugin === 'dataset-announcer')!
    const versions = (await answer<{ plugins: PluginView[] }>(sim, '/plugins', { token: jonas })).body.plugins.filter((plugin) => plugin.name === 'dataset-announcer')
    const newer = versions.find((plugin) => plugin.version === '0.2.0')!
    const updated = await answer<UpdateView>(sim, `/plugin-installs/${announcer.id}/version`, { token: jonas, method: 'PUT', body: JSON.stringify({ version: newer.digest }) })
    expect(updated.body.missing).toEqual(['write'])
    expect(updated.body.install.status).toBe('blocked')
    expect(updated.body.install.requested_by).toBe(list.find((install) => install.plugin === 'fastq-qc')!.granted_by)
    expect(updated.body.install.requested_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?\+00:00$/)
    expect(list.find((install) => install.plugin === 'fastq-qc')).toMatchObject({ status: 'blocked', requested_by: null, requested_at: null })
    expect((await answer(sim, `/plugin-installs/${announcer.id}/runs`, { token: jonas, ...post({ input: { dataset: 'x' } }) })).status).toBe(409)
    const stale = await answer<{ error: string }>(sim, `/plugin-installs/${announcer.id}/grants`, { token: jonas, method: 'PUT', body: JSON.stringify({ grants: {}, expected_revision: announcer.revision }) })
    expect(stale.status).toBe(409)
    const approved = await answer<InstallView>(sim, `/plugin-installs/${announcer.id}/grants`, { token: jonas, method: 'PUT', body: JSON.stringify({ grants: {}, expected_revision: updated.body.install.revision }) })
    expect(approved.body).toMatchObject({ status: 'active', requested_by: null, requested_at: null })
    const back = await answer<UpdateView>(sim, `/plugin-installs/${announcer.id}/version`, { token: jonas, method: 'PUT', body: JSON.stringify({ version: versions.find((plugin) => plugin.version === '0.1.0')!.digest }) })
    expect(back.body.install).toMatchObject({ version: '0.1.0', status: 'active' })
    expect(back.body.install.summary.permissions.map((line) => line.permission)).toEqual(['read'])
  })
})

describe('runs', () => {
  it('queues a run by hand, settles it and retries a failed one', async () => {
    const { sim, clock } = clockedSimulation()
    const plant = groupId(sim, 'Plant genomics')
    const jonas = tokenOf(sim, 'Jonas Weber')
    const announcer = (await answer<{ installs: InstallView[] }>(sim, `/plugin-installs?group=${plant}`, { token: jonas })).body.installs.find((install) => install.plugin === 'dataset-announcer')!
    const refused = await answer<{ error: string }>(sim, `/plugin-installs/${announcer.id}/runs`, { token: jonas, ...post({ input: {} }) })
    expect(refused.body.error).toBe('the manual form: `dataset` needs a value')
    const queued = await answer<RunView>(sim, `/plugin-installs/${announcer.id}/runs`, { token: jonas, ...post({ input: { dataset: '01JD3XQ7M2V8K4R6T9B1N5H0PC' } }) })
    expect(queued).toMatchObject({ status: 201, body: { state: 'queued', trigger: 'manual' } })
    clock.ms += 2000
    const read = await answer<RunView>(sim, `/plugin-installs/${announcer.id}/runs/${queued.body.id}`, { token: jonas })
    expect(read.body.state).toBe('succeeded')
    expect(read.body.log.length).toBeGreaterThan(0)
    const runs = (await answer<{ runs: RunView[] }>(sim, `/plugin-installs/${announcer.id}/runs`, { token: jonas })).body.runs
    const failed = runs.find((run) => run.state === 'failed')!
    expect((await answer<RunView>(sim, `/plugin-installs/${announcer.id}/runs/${failed.id}/retry`, { token: jonas, method: 'POST' })).body).toMatchObject({ state: 'queued', attempts: 0 })
    expect((await answer<RunView>(sim, `/plugin-installs/${announcer.id}/runs/${failed.id}`, { token: jonas })).body.log).toEqual([])
    expect((await call(sim, `/plugin-installs/${announcer.id}/delivery`, { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(403)
  })

  it('keeps the log of a run resolved as not done', async () => {
    const { sim } = clockedSimulation()
    const plant = groupId(sim, 'Plant genomics')
    const jonas = tokenOf(sim, 'Jonas Weber')
    const announcer = (await answer<{ installs: InstallView[] }>(sim, `/plugin-installs?group=${plant}`, { token: jonas })).body.installs.find((install) => install.plugin === 'dataset-announcer')!
    const open = (await answer<{ runs: RunView[] }>(sim, `/plugin-installs/${announcer.id}/runs`, { token: jonas })).body.runs.find((run) => run.state === 'needs-attention')!
    const path = `/plugin-installs/${announcer.id}/runs/${open.id}`
    const before = (await answer<RunView>(sim, path, { token: jonas })).body.log
    expect((await answer<RunView>(sim, `${path}/resolve`, { token: jonas, ...post({ done: false }) })).body.state).toBe('failed')
    const after = (await answer<RunView>(sim, path, { token: jonas })).body
    expect([after.state, after.log]).toEqual(['failed', before])
    expect(after).not.toHaveProperty('logState')
  })
})
