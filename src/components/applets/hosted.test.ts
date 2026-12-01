import { effectScope, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api/client'
import { sampleApplet } from '@/lib/applets/testing'

const listApplets = vi.fn()
const changeApplet = vi.fn()

vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async (nodeId: string | null) => ({ baseUrl: nodeId ?? 'here' }) }))
vi.mock('@/components/compute/starts/nodes', async (original) => ({
  ...(await original<typeof import('@/components/compute/starts/nodes')>()),
  useHostNodes: () => ref([{ nodeId: null, name: 'Giessen main' }, { nodeId: 'n2', name: 'Marburg storage' }]),
}))
vi.mock('@/lib/api/applets', async (original) => ({
  ...(await original<typeof import('@/lib/api/applets')>()),
  listApplets: (...args: unknown[]) => listApplets(...args),
  changeApplet: (...args: unknown[]) => changeApplet(...args),
}))

const { useHostedApplets } = await import('./hosted')

const settle = async () => {
  for (let turn = 0; turn < 5; turn++) await nextTick()
  await new Promise((done) => setTimeout(done, 0))
}

afterEach(() => vi.clearAllMocks())

describe('the applets of a group', () => {
  it('lists those of every node once, and names a node that did not answer', async () => {
    listApplets.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => {
      if (client.baseUrl === 'n2') throw new TypeError('Failed to fetch')
      return { items: [sampleApplet({ applet_id: 'A1' }), sampleApplet({ applet_id: 'A1' })], next_cursor: null, total: null }
    })
    const scope = effectScope()
    const hosted = scope.run(() => useHostedApplets(ref('g')))!
    await settle()
    expect(hosted.items.value.map((item) => item.applet_id)).toEqual(['A1'])
    expect(hosted.failed.value.map((node) => node.name)).toEqual(['Marburg storage'])
    expect(hosted.loaded.value).toBe(true)
    scope.stop()
  })

  it('keeps the copy the host node answered over an older one from another node', async () => {
    const { nodeInfo } = await import('@/composables/aruna/state')
    nodeInfo.value = { node: { peer_id: 'n1' } } as never
    listApplets.mockImplementation(async (_query: unknown, client: { baseUrl: string }) => {
      const here = client.baseUrl !== 'n2'
      return {
        items: [
          sampleApplet({ applet_id: 'A1', host_node: 'n2', revision: here ? 3 : 4 }),
          sampleApplet({ applet_id: 'A2', host_node: 'n1', revision: here ? 9 : 8 }),
        ],
        next_cursor: null,
        total: null,
      }
    })
    const scope = effectScope()
    const hosted = scope.run(() => useHostedApplets(ref('g')))!
    await settle()
    expect(hosted.items.value.map((item) => [item.applet_id, item.revision])).toEqual([['A1', 4], ['A2', 9]])
    scope.stop()
    nodeInfo.value = null
  })

  it('pauses on the host node with the revision it read and keeps the answer', async () => {
    listApplets.mockResolvedValue({ items: [sampleApplet({ applet_id: 'A1', host_node: 'n2', revision: 7 })], next_cursor: null, total: null })
    changeApplet.mockResolvedValue(sampleApplet({ applet_id: 'A1', host_node: 'n2', lifecycle: 'paused', revision: 8 }))
    const scope = effectScope()
    const hosted = scope.run(() => useHostedApplets(ref('g')))!
    await settle()
    const result = await hosted.change(hosted.items.value[0]!, 'pause')
    expect(changeApplet).toHaveBeenCalledWith('A1', 'pause', 7, { baseUrl: 'n2' })
    expect(result.ok).toBe(true)
    expect(hosted.items.value[0]).toMatchObject({ lifecycle: 'paused', revision: 8 })
    scope.stop()
  })

  it('says a changed record, and reads the list again without sending twice', async () => {
    listApplets.mockResolvedValue({ items: [sampleApplet({ applet_id: 'A1' })], next_cursor: null, total: null })
    changeApplet.mockRejectedValue(new ApiError(409, 'x', undefined, { error: 'the applet changed meanwhile; read it again' }))
    const scope = effectScope()
    const hosted = scope.run(() => useHostedApplets(ref('g')))!
    await settle()
    const reads = listApplets.mock.calls.length
    const result = await hosted.change(hosted.items.value[0]!, 'pause')
    await settle()
    expect(result).toEqual({ ok: false, text: 'Someone changed this applet since you opened it. Nothing changed. Read it again.', unconfirmed: false })
    expect(changeApplet).toHaveBeenCalledTimes(1)
    expect(listApplets.mock.calls.length).toBeGreaterThan(reads)
    scope.stop()
  })

  it('drops the answer of a group that is no longer chosen', async () => {
    let release: (value: unknown) => void = () => undefined
    listApplets.mockImplementationOnce(() => new Promise((done) => (release = done)))
    listApplets.mockResolvedValue({ items: [sampleApplet({ applet_id: 'B1' })], next_cursor: null, total: null })
    const group = ref('g')
    const scope = effectScope()
    const hosted = scope.run(() => useHostedApplets(group))!
    group.value = 'h'
    await settle()
    release({ items: [sampleApplet({ applet_id: 'OLD' })], next_cursor: null, total: null })
    await settle()
    expect(hosted.items.value.map((item) => item.applet_id)).toEqual(['B1'])
    scope.stop()
  })
})
