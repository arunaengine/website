import { computed, effectScope, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api/client'
import type { Applet } from '@/lib/api/applets'
import { appletFailure } from '@/lib/applets/outcome'
import { encodeText } from '@/lib/applets/source'
import { sampleApplet } from '@/lib/applets/testing'
import { sessionEpoch } from '@/composables/aruna/state'
import type { Workspace } from '../workspace'

const getSource = vi.fn()
const commitSource = vi.fn()

vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async (nodeId: string | null) => ({ baseUrl: nodeId ?? 'here' }) }))
vi.mock('@/lib/api/applets', async (original) => ({
  ...(await original<typeof import('@/lib/api/applets')>()),
  getSource: (...args: unknown[]) => getSource(...args),
  commitSource: (...args: unknown[]) => commitSource(...args),
}))

const { useSource } = await import('./store')

const settle = async () => {
  for (let turn = 0; turn < 5; turn++) await nextTick()
  await new Promise((done) => setTimeout(done, 0))
}
const treeOf = (commit: string, files: Record<string, string>) => ({ commit, files: Object.entries(files).map(([path, text]) => ({ path, content: encodeText(text) })) })

// The workspace as a tab sees it: one change at a time to the host node, its failure in plain words.
function workspaceOf(applet: Applet): Workspace {
  const acting = ref('')
  return {
    applet: computed(() => applet),
    access: computed(() => ({ read: true, write: true, admin: false })),
    features: computed(() => ({ applets: true, automations: true })),
    said: ref(null),
    record: { acting } as unknown as Workspace['record'],
    async change(key, call, done, subject) {
      acting.value = key
      try {
        await call({ baseUrl: applet.host_node }, applet)
        return { ok: true, text: done(applet) }
      } catch (cause) {
        const failure = appletFailure(cause, subject)
        return { ok: false, text: failure.text, unconfirmed: failure.unconfirmed }
      } finally {
        acting.value = ''
      }
    },
  }
}

let counter = 0
function start() {
  const applet = sampleApplet({ applet_id: `01KAPPLET00000000000000${String(++counter).padStart(3, '0')}`, repository: '01KREPO000000000000000001', host_node: 'n1' })
  const scope = effectScope()
  const source = scope.run(() => useSource(workspaceOf(applet)))!
  return { applet, scope, source }
}

afterEach(() => vi.clearAllMocks())

describe('the source of an applet', () => {
  it('reads main from the host node and opens the page first', async () => {
    getSource.mockResolvedValue(treeOf('c1', { 'app.js': 'a', 'index.html': '<p>x</p>' }))
    const { scope, source } = start()
    await settle()
    expect(getSource).toHaveBeenCalledWith(expect.any(String), { contents: true }, { baseUrl: 'n1' })
    expect(source.state.value.load).toBe('ready')
    expect(source.state.value.open).toBe('index.html')
    scope.stop()
  })

  it('stays not known when the node does not answer, never empty', async () => {
    getSource.mockRejectedValue(new TypeError('Failed to fetch'))
    const { scope, source } = start()
    await settle()
    expect(source.state.value.load).toBe('failed')
    expect(source.state.value.read).toBeNull()
    expect(source.state.value.error).toBeTruthy()
    scope.stop()
  })

  it('sends one commit on the commit read and keeps text typed while it was on its way', async () => {
    getSource.mockResolvedValue(treeOf('c1', { 'index.html': 'a' }))
    const { scope, source } = start()
    await settle()
    source.state.value.edits['index.html'] = 'b'
    commitSource.mockImplementation(async () => {
      source.state.value.edits['style.css'] = 'typed meanwhile'
      return 'c2c2c2c2c2'
    })
    getSource.mockResolvedValue(treeOf('c2c2c2c2c2', { 'index.html': 'b' }))
    const outcome = await source.commit('Change the page')
    await settle()
    expect(commitSource).toHaveBeenCalledTimes(1)
    expect(commitSource.mock.calls[0]![1]).toEqual({ base: 'c1', message: 'Change the page', files: { 'index.html': encodeText('b') } })
    expect(outcome).toEqual({ ok: true, text: 'Committed 1 file to main at c2c2c2c. It makes no version yet.' })
    expect(source.state.value.edits).toEqual({ 'style.css': 'typed meanwhile' })
    expect(source.state.value.read?.commit).toBe('c2c2c2c2c2')
    scope.stop()
  })

  it('shows main as not known when it cannot be read after a commit, never the tree before it', async () => {
    getSource.mockResolvedValue(treeOf('c1', { 'index.html': 'a' }))
    const { scope, source } = start()
    await settle()
    source.state.value.edits['index.html'] = 'b'
    commitSource.mockResolvedValue('c2c2c2c2c2')
    getSource.mockRejectedValue(new TypeError('Failed to fetch'))
    const outcome = await source.commit('Change the page')
    await settle()
    expect(outcome.ok).toBe(true)
    expect(source.state.value.read).toBeNull()
    expect(source.state.value.load).toBe('failed')
    expect(source.state.value.error).toBe('The node that hosts this applet did not answer.')

    getSource.mockResolvedValue(treeOf('c2c2c2c2c2', { 'index.html': 'b' }))
    await source.read(true)
    expect(source.state.value.load).toBe('ready')
    expect(source.state.value.read?.commit).toBe('c2c2c2c2c2')
    expect(commitSource).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('keeps every edit when main moved, sends nothing again, and puts the edits on the new main', async () => {
    getSource.mockResolvedValue(treeOf('c1', { 'index.html': 'a', 'app.js': 'x' }))
    const { scope, source } = start()
    await settle()
    source.state.value.edits['index.html'] = 'mine'
    commitSource.mockRejectedValue(new ApiError(412, 'Precondition failed', 'Precondition failed', { error: 'main moved since the base commit' }))
    const outcome = await source.commit('Change the page')
    expect(outcome.moved).toBe(true)
    expect(outcome.text).toContain('your edits are kept')
    expect(source.state.value.edits).toEqual({ 'index.html': 'mine' })
    getSource.mockResolvedValue(treeOf('c9c9c9c9', { 'index.html': 'theirs', 'app.js': 'x' }))
    await source.read(true)
    expect(source.state.value.edits).toEqual({ 'index.html': 'mine' })
    expect(source.state.value.note).toBe('Main moved to c9c9c9c. index.html also changed there. Your text stays; compare it before you commit.')
    expect(commitSource).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('reads main again without an answer and never sends the commit a second time', async () => {
    getSource.mockResolvedValue(treeOf('c1', { 'index.html': 'a' }))
    const { scope, source } = start()
    await settle()
    source.state.value.edits['index.html'] = 'b'
    commitSource.mockRejectedValue(new TypeError('Failed to fetch'))
    getSource.mockResolvedValue(treeOf('c2', { 'index.html': 'b' }))
    const outcome = await source.commit('Change the page')
    await settle()
    expect(outcome.unconfirmed).toBe(true)
    expect(commitSource).toHaveBeenCalledTimes(1)
    expect(source.kinds.value.size).toBe(0)
    scope.stop()
  })

  it('says a commit too large for the node before sending it', async () => {
    getSource.mockResolvedValue(treeOf('c1', { 'data.json': '{}' }))
    const { scope, source } = start()
    await settle()
    source.state.value.edits['data.json'] = 'x'.repeat(900 * 1024)
    const outcome = await source.commit('Add data')
    expect(outcome.ok).toBe(false)
    expect(outcome.text).toContain('data.json is 900 KiB.')
    expect(commitSource).not.toHaveBeenCalled()
    scope.stop()
  })

  it('drops the edits of a session that ended and ignores its late answer', async () => {
    let answer: (value: unknown) => void = () => {}
    getSource.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { scope, source } = start()
    await settle()
    source.state.value.edits['index.html'] = 'mine'
    sessionEpoch.value++
    await settle()
    expect(source.state.value.edits).toEqual({})
    answer(treeOf('old', { 'index.html': 'a' }))
    await settle()
    expect(source.state.value.read).toBeNull()
    scope.stop()
  })
})
