// An applet's own host answers as the node's edge does: framed by the portal only while it is live
// and not private, never on a custom domain, and not at all while its node is offline.
import { describe, expect, it } from 'vitest'
import { appletArea } from './store'
import { ORIGIN, clockedSimulation } from '../workflows/testing'

const page = async (sim: ReturnType<typeof clockedSimulation>['sim'], host: string, path = '/') => sim.handle(new Request(`${ORIGIN}/__sim/applets/edge/${host}${path}`))

describe('the applet edge of the simulated node', () => {
  it('lets the portal frame a live applet on its own host, with the gateway policy', async () => {
    const { sim } = clockedSimulation()
    const answer = await page(sim, 'sheet-check.apps.example.org')
    expect(answer.status).toBe(200)
    const policy = answer.headers.get('Content-Security-Policy') ?? ''
    expect(policy).toContain("script-src 'self'")
    expect(policy.endsWith(`frame-ancestors ${ORIGIN}`)).toBe(true)
    expect(answer.headers.get('X-Frame-Options')).toBeNull()
    expect(await answer.text()).toContain('<script src="/app.js">')
    expect((await page(sim, 'sheet-check.apps.example.org', '/app.js')).headers.get('Content-Type')).toContain('javascript')
  })

  it('refuses every frame of a paused, private or custom-domain applet', async () => {
    const { sim } = clockedSimulation()
    for (const host of ['leaf-images.apps.example.org', 'primer-order.apps.example.org']) {
      const answer = await page(sim, host)
      expect(answer.headers.get('Content-Security-Policy')).toMatch(/frame-ancestors 'none'$/)
      expect(answer.headers.get('X-Frame-Options')).toBe('DENY')
    }
    const custom = await page(sim, 'trials.plant-lab.example.org')
    expect(custom.headers.get('Content-Security-Policy')).toMatch(/frame-ancestors 'none'$/)
    const embedded = await page(sim, 'read-qc-runs.apps.example.org')
    expect(embedded.headers.get('Content-Security-Policy')).toMatch(new RegExp(`frame-ancestors https://wiki.plant-lab.example.org ${ORIGIN}$`))
    expect((await page(sim, 'nothing.apps.example.org')).status).toBe(404)
  })

  it('follows a pause and a node taken offline', async () => {
    const { sim } = clockedSimulation()
    appletArea(sim.state).applets.find((entry) => entry.slug === 'sheet-check')!.lifecycle = 'paused'
    expect((await page(sim, 'sheet-check.apps.example.org')).headers.get('X-Frame-Options')).toBe('DENY')
    sim.state.scenario.offlineNode = 'n1'
    expect((await page(sim, 'submit-reads.apps.example.org')).headers.get('x-sim-drop')).toBe('1')
  })

  it('serves the own files of a live web app, and nothing it does not hold', async () => {
    const { sim } = clockedSimulation()
    const first = await page(sim, 'soil-atlas.apps.example.org')
    expect(first.headers.get('Content-Security-Policy')).toContain("script-src 'self'")
    expect(await first.text()).toContain('<title>Soil atlas</title>')
    expect((await page(sim, 'soil-atlas.apps.example.org', '/app.js')).headers.get('Content-Type')).toBe('text/javascript')
    expect((await page(sim, 'soil-atlas.apps.example.org', '/secret.txt')).status).toBe(404)
  })
})
