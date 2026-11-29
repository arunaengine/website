// The visitor sign-in on the simulated node: who gets a code, the host stand-in's start and callback,
// and that a code works once, within its lifetime, on its own host only.
import { describe, expect, it } from 'vitest'
import { ORIGIN, answer, clockedSimulation, groupId, post, tokenOf } from '../workflows/testing'
import type { Simulation } from '../node'

async function appletByName(sim: Simulation, name: string) {
  const plant = groupId(sim, 'Plant genomics')
  const listed = await answer<{ items: Array<{ applet_id: string; host: string; host_node: string; name: string }> }>(sim, `/applets?group_id=${plant}&limit=100`, { token: tokenOf(sim, 'Lena Fischer') })
  return listed.body.items.find((item) => item.name === name)!
}

const code = (sim: Simulation, person: string, id: string, host: string, preview = false) =>
  answer<{ code: string; expires_in: number }>(sim, `/applets/${id}/signin-code`, { ...post({ host, preview }), token: tokenOf(sim, person) })

const host = (sim: Simulation, path: string) => sim.handle(new Request(`${ORIGIN}/__sim/hosts/${path}`))

describe('the visitor sign-in on the simulated node', () => {
  it('gives a code only to a person the applet lets in, and a preview only to its creator or a writer', async () => {
    const { sim } = clockedSimulation()
    const qc = await appletByName(sim, 'Read QC runs today')
    expect((await code(sim, 'Tom Becker', qc.applet_id, qc.host)).status).toBe(404)
    expect((await code(sim, 'Lena Fischer', qc.applet_id, qc.host)).status).toBe(200)
    expect((await code(sim, 'Lena Fischer', qc.applet_id, 'reads.plant-lab.example.org')).status).toBe(400)
    const table = await appletByName(sim, 'Isolate assembly table')
    expect((await code(sim, 'Jonas Weber', table.applet_id, table.host, true)).status).toBe(200)
    expect((await code(sim, 'Tom Becker', table.applet_id, table.host, true)).status).toBe(403)
  })

  it('sends the start to the portal sign-in page and redeems a code once on its own host', async () => {
    const { sim, clock } = clockedSimulation()
    const qc = await appletByName(sim, 'Read QC runs today')
    const started = await host(sim, `${qc.host}/_aruna/auth/start?return=${encodeURIComponent('//evil.example.com/')}`)
    expect(started.status).toBe(302)
    const target = new URL(started.headers.get('Location')!)
    expect(target.origin + target.pathname).toBe(`${ORIGIN}/applets/signin`)
    expect(Object.fromEntries(target.searchParams)).toMatchObject({ applet: qc.applet_id, host: qc.host, node: qc.host_node, return: '/', preview: '0' })
    const state = target.searchParams.get('state')!

    const minted = (await code(sim, 'Lena Fischer', qc.applet_id, qc.host)).body.code
    const back = (value: string) => host(sim, `${qc.host}/_aruna/auth/callback?code=${value}&state=${state}&return=/form`)
    const done = await back(minted)
    expect(done.status).toBe(200)
    expect(await done.text()).toContain('Signed in as Lena Fischer')
    expect((await back(minted)).status).toBe(400)

    const next = new URL((await host(sim, `${qc.host}/_aruna/auth/start`)).headers.get('Location')!).searchParams.get('state')!
    const late = (await code(sim, 'Lena Fischer', qc.applet_id, qc.host)).body.code
    clock.ms += 31_000
    expect((await host(sim, `${qc.host}/_aruna/auth/callback?code=${late}&state=${next}`)).status).toBe(400)
  })

  it('shows a preview of the newest private version, and no sign-in at a custom domain', async () => {
    const { sim } = clockedSimulation()
    const table = await appletByName(sim, 'Isolate assembly table')
    const state = new URL((await host(sim, `${table.host}/_aruna/auth/start?preview=1`)).headers.get('Location')!).searchParams.get('state')!
    const minted = (await code(sim, 'Jonas Weber', table.applet_id, table.host, true)).body.code
    expect(await (await host(sim, `${table.host}/_aruna/auth/callback?code=${minted}&state=${state}`)).text()).toContain('Preview of version 2')
    expect((await host(sim, 'trials.plant-lab.example.org/_aruna/auth/start')).status).toBe(404)
  })
})
