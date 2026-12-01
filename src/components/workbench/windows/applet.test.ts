import { describe, expect, it, vi } from 'vitest'
import type { AppletSettings } from '@/lib/api/applets'
import { sampleApplet } from '@/lib/applets/testing'
import { APPLET_SANDBOX, SETTINGS_FRESH_MS, appletShow, clearHostSettings, hostSettings, offered } from './applet'

const { getAppletSettings } = vi.hoisted(() => ({ getAppletSettings: vi.fn() }))
vi.mock('@/lib/api/applets', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api/applets')>()), getAppletSettings }))
vi.mock('@/composables/aruna/state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/composables/aruna/state')>()),
  nodeClientReady: async (nodeId: string) => ({ baseUrl: `https://${nodeId}.test/api/v1` }),
}))
import { fileOf, fileViewSettings, placeOf } from './file'
import { readFailure } from './reading'

const PORTAL = 'https://portal.example.org'
const settings = (change: Partial<NonNullable<AppletSettings['hosting']>> = {}, featureOn: boolean | null = true): AppletSettings => ({
  hosting: { applet_domain: 'apps.example.org', custom_domains: true, guests: true, embedding: true, max_origins: 8, portal_origin: PORTAL, ...change },
  building: null,
  feature_on: featureOn,
})

describe('appletShow', () => {
  it('frames a live, non-private applet on its own host when the node names this portal', () => {
    expect(appletShow(sampleApplet({ access: 'group_members' }), settings(), PORTAL, false)).toEqual({ kind: 'frame', address: 'https://submit-reads.apps.example.org/' })
  })

  it('never frames an applet that would load in the portal origin, where its scripts would act as the portal', () => {
    // A portal served below the applet domain, on the applet's own host.
    const portal = 'https://submit-reads.apps.example.org'
    const shown = appletShow(sampleApplet(), settings({ portal_origin: portal }), portal, false)
    expect(shown).toEqual({ kind: 'card', reason: 'origin', open: 'https://submit-reads.apps.example.org/' })
    // The same host on another port is another origin and may be framed.
    const other = 'https://submit-reads.apps.example.org:8443'
    expect(appletShow(sampleApplet(), settings({ portal_origin: other }), other, false).kind).toBe('frame')
  })

  it('shows the card wherever the node would refuse the frame', () => {
    const card = (applet = sampleApplet(), found: AppletSettings | null = settings(), origin = PORTAL, desktop = false) => {
      const shown = appletShow(applet, found, origin, desktop)
      return shown.kind === 'card' ? [shown.reason, shown.open] : ['frame', null]
    }
    const open = 'https://submit-reads.apps.example.org/'
    expect(card(sampleApplet({ lifecycle: 'paused', serving: 'paused' }))).toEqual(['paused', null])
    expect(card(sampleApplet({ access: 'private' }))).toEqual(['private', null])
    expect(card(sampleApplet({ lifecycle: 'waiting_for_approval', serving: 'preview' }))).toEqual(['waiting', null])
    expect(card(sampleApplet({ lifecycle: 'taken_down', serving: 'gone' }))).toEqual(['taken_down', null])
    expect(card(sampleApplet({ serving: 'feature_paused' }))).toEqual(['off', null])
    expect(card(sampleApplet(), settings({}, false))).toEqual(['off', null])
    expect(card(sampleApplet(), settings({ portal_origin: null }))).toEqual(['origin', open])
    expect(card(sampleApplet(), settings(), 'http://tauri.localhost')).toEqual(['origin', open])
    expect(card(sampleApplet(), settings(), PORTAL, true)).toEqual(['desktop', open])
    expect(card(sampleApplet(), null)).toEqual(['unknown', open])
    expect(card(sampleApplet(), { ...settings(), hosting: null })).toEqual(['unhosted', null])
    // A host outside the applet domain, such as a custom domain, is never framed.
    expect(card(sampleApplet({ host: 'trials.plant-lab.example.org' }))).toEqual(['origin', 'https://trials.plant-lab.example.org/'])
  })

  it('offers only live, non-private applets that are served, in a frame without top navigation', () => {
    expect(offered(sampleApplet())).toBe(true)
    expect(offered(sampleApplet({ lifecycle: 'paused', serving: 'paused' }))).toBe(false)
    expect(offered(sampleApplet({ access: 'private' }))).toBe(false)
    expect(offered(sampleApplet({ serving: 'feature_paused' }))).toBe(false)
    expect(APPLET_SANDBOX.split(' ')).not.toContain('allow-top-navigation')
    expect(APPLET_SANDBOX.split(' ')).not.toContain('allow-modals')
  })
})

describe('File view settings', () => {
  it('keep one file with its node and group, and refuse a folder', () => {
    const settings = fileViewSettings({ nodeId: 'n2', bucket: 'plant-data', key: 'runs/qc/report.html' }, 'plant')
    expect(fileOf(settings)).toEqual({ nodeId: 'n2', bucket: 'plant-data', key: 'runs/qc/report.html' })
    expect(settings.group).toBe('plant')
    expect(fileOf({ file: { nodeId: 'n2', bucket: 'plant-data', key: 'runs/' } })).toBeNull()
    expect(fileOf({ file: { nodeId: null, bucket: 'plant-data', key: 'a.tsv' } })).toBeNull()
    expect(placeOf({ nodeId: 'n2', bucket: 'plant-data', key: 'runs/qc/report.html' })).toBe('plant-data/runs/qc')
  })

  it('tell a deleted file, a refused read and a silent node apart', () => {
    expect(readFailure(Object.assign(new Error('x'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } }))).toBe('gone')
    expect(readFailure(Object.assign(new Error('x'), { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } }))).toBe('denied')
    expect(readFailure(new TypeError('Failed to fetch'))).toBe('offline')
    expect(readFailure(Object.assign(new Error('x'), { $metadata: { httpStatusCode: 503 } }))).toBe('offline')
    expect(readFailure(Object.assign(new Error('x'), { $metadata: { httpStatusCode: 500 } }))).toBe('other')
  })
})

describe('the host settings of an applet', () => {
  it('reads them again once they are old, and at once after the Desk forgot them', async () => {
    let clock = 0
    const now = () => clock
    getAppletSettings.mockResolvedValueOnce(settings()).mockResolvedValueOnce(settings({ portal_origin: null })).mockResolvedValue(settings({ embedding: false }))
    clearHostSettings()

    expect((await hostSettings('g1', 'n2', now)).hosting?.portal_origin).toBe(PORTAL)
    clock = SETTINGS_FRESH_MS - 1
    expect((await hostSettings('g1', 'n2', now)).hosting?.portal_origin).toBe(PORTAL)
    expect(getAppletSettings).toHaveBeenCalledTimes(1)

    clock = SETTINGS_FRESH_MS
    expect((await hostSettings('g1', 'n2', now)).hosting?.portal_origin).toBeNull()
    expect(getAppletSettings).toHaveBeenLastCalledWith('g1', { baseUrl: 'https://n2.test/api/v1' })

    clearHostSettings()
    expect((await hostSettings('g1', 'n2', now)).hosting?.embedding).toBe(false)
    expect(getAppletSettings).toHaveBeenCalledTimes(3)
  })

  it('never keeps a failed read', async () => {
    clearHostSettings()
    getAppletSettings.mockReset()
    getAppletSettings.mockRejectedValueOnce(new Error('node down')).mockResolvedValue(settings())
    await expect(hostSettings('g1', 'n3', () => 0)).rejects.toThrow('node down')
    await Promise.resolve()
    expect((await hostSettings('g1', 'n3', () => 0)).hosting?.portal_origin).toBe(PORTAL)
  })
})
