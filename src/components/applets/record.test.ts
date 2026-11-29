import { effectScope, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api/client'
import { changeApplet as realChange } from '@/lib/api/applets'
import { UNCONFIRMED_TEXT } from '@/lib/automations/outcome'
import { sampleApplet } from '@/lib/applets/testing'

const getApplet = vi.fn()
const getAppletSettings = vi.fn()
const changeApplet = vi.fn()

vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async (nodeId: string | null) => ({ baseUrl: nodeId ?? 'here' }) }))
vi.mock('@/lib/api/applets', async (original) => ({
  ...(await original<typeof import('@/lib/api/applets')>()),
  getApplet: (...args: unknown[]) => getApplet(...args),
  getAppletSettings: (...args: unknown[]) => getAppletSettings(...args),
  changeApplet: (...args: unknown[]) => changeApplet(...args),
}))

const { useApplet } = await import('./record')

const settle = async () => {
  for (let turn = 0; turn < 5; turn++) await nextTick()
  await new Promise((done) => setTimeout(done, 0))
}
const pause = (client: Parameters<typeof realChange>[3], applet: { applet_id: string; revision: number }) => changeApplet(applet.applet_id, 'pause', applet.revision, client)

afterEach(() => vi.clearAllMocks())

describe('one applet in its workspace', () => {
  it('reads the applet again from its host node when another node answered', async () => {
    getApplet.mockImplementation(async (_id: string, client: { baseUrl: string }) => sampleApplet({ host_node: 'n2', serving: client.baseUrl === 'n2' ? 'live' : 'gone' }))
    getAppletSettings.mockResolvedValue({ hosting: null, building: null, feature_on: true })
    const scope = effectScope()
    const record = scope.run(() => useApplet(ref('A1'), ref(null)))!
    await settle()
    expect(getApplet.mock.calls.map((call) => call[1].baseUrl)).toEqual(['here', 'n2'])
    expect(record.applet.value?.serving).toBe('live')
    expect(getAppletSettings).toHaveBeenCalledWith(sampleApplet().group_id, { baseUrl: 'n2' })
    scope.stop()
  })

  it('stays unknown when the host does not answer, and missing when the node knows no such applet', async () => {
    getApplet.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const scope = effectScope()
    const record = scope.run(() => useApplet(ref('A1'), ref('n1')))!
    await settle()
    expect(record.loadState.value).toBe('error')
    expect(record.applet.value).toBeNull()
    getApplet.mockRejectedValueOnce(new ApiError(404, 'Not Found'))
    await record.reload()
    expect(record.loadState.value).toBe('missing')
    scope.stop()
  })

  it('sends a change once to the host with the revision read, and keeps an older read from undoing it', async () => {
    getApplet.mockResolvedValue(sampleApplet({ host_node: 'n1', revision: 3 }))
    getAppletSettings.mockResolvedValue({ hosting: null, building: null, feature_on: true })
    changeApplet.mockResolvedValue(sampleApplet({ host_node: 'n1', lifecycle: 'paused', revision: 4 }))
    const scope = effectScope()
    const record = scope.run(() => useApplet(ref('A1'), ref('n1')))!
    await settle()
    const result = await record.act('pause', pause, (next) => `${next.name} is paused.`)
    expect(changeApplet).toHaveBeenCalledWith(sampleApplet().applet_id, 'pause', 3, { baseUrl: 'n1' })
    expect(result).toEqual({ ok: true, text: 'Submit reads is paused.' })
    await record.reload()
    expect(record.applet.value).toMatchObject({ lifecycle: 'paused', revision: 4 })
    scope.stop()
  })

  it('reads the applet again after a change without an answer and never sends it again', async () => {
    getApplet.mockResolvedValue(sampleApplet({ host_node: 'n1' }))
    getAppletSettings.mockResolvedValue({ hosting: null, building: null, feature_on: true })
    changeApplet.mockRejectedValue(new TypeError('Failed to fetch'))
    const scope = effectScope()
    const record = scope.run(() => useApplet(ref('A1'), ref('n1')))!
    await settle()
    const reads = getApplet.mock.calls.length
    const result = await record.act('pause', pause, () => 'paused')
    await settle()
    expect(result).toEqual({ ok: false, text: UNCONFIRMED_TEXT, unconfirmed: true })
    expect(changeApplet).toHaveBeenCalledTimes(1)
    expect(getApplet.mock.calls.length).toBeGreaterThan(reads)
    scope.stop()
  })
})
