import { computed, effectScope, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api/client'
import type { Applet, AppletDraft } from '@/lib/api/applets'
import { appletFailure } from '@/lib/applets/outcome'
import { sampleApplet } from '@/lib/applets/testing'
import { sessionEpoch } from '@/composables/aruna/state'
import type { Workspace } from '../workspace'

const listDrafts = vi.fn()
const captureDraft = vi.fn()
const keepDraft = vi.fn()
const getJob = vi.fn()

vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async (nodeId: string | null) => ({ baseUrl: nodeId ?? 'here' }) }))
vi.mock('@/lib/api/applets', async (original) => ({
  ...(await original<typeof import('@/lib/api/applets')>()),
  listDrafts: (...args: unknown[]) => listDrafts(...args),
  captureDraft: (...args: unknown[]) => captureDraft(...args),
  keepDraft: (...args: unknown[]) => keepDraft(...args),
}))
vi.mock('@/lib/jobs', async (original) => ({ ...(await original<typeof import('@/lib/jobs')>()), getJob: (...args: unknown[]) => getJob(...args) }))

const { FOLLOW_MS, useDrafts } = await import('./follow')

// A timer the test runs by hand: no real waiting.
function handTimer() {
  const waiting: Array<{ run: () => void; ms: number }> = []
  return {
    waiting,
    set: (run: () => void, ms: number) => waiting.push({ run, ms }),
    clear: () => waiting.splice(0),
    async fire() {
      const next = waiting.shift()
      next?.run()
      await new Promise((done) => setTimeout(done, 0))
    },
  }
}

function workspaceOf(applet: Applet): Workspace {
  return {
    applet: computed(() => applet),
    access: computed(() => ({ read: true, write: true, admin: false })),
    features: computed(() => ({ applets: true, automations: true })),
    said: ref(null),
    record: { acting: ref('') } as unknown as Workspace['record'],
    async change(_key, call, done, subject) {
      try {
        await call({ baseUrl: applet.host_node }, applet)
        return { ok: true, text: done(applet) }
      } catch (cause) {
        const failure = appletFailure(cause, subject)
        return { ok: false, text: failure.text, unconfirmed: failure.unconfirmed }
      }
    },
  }
}

const draft = (change: Partial<AppletDraft>): AppletDraft => ({ build_id: 'B1', job_id: 'J1', state: 'building', commit: 'c1', started_by: 'u1', started_at: '2026-11-29T08:00:00Z', expires_at: '2026-11-30T08:00:00Z', reason: null, ...change })
const page = (drafts: AppletDraft[]) => ({ max: 6, remaining: 6 - drafts.length, ttl_hours: 24, drafts })

function start() {
  const timer = handTimer()
  const scope = effectScope()
  const list = scope.run(() => useDrafts(workspaceOf(sampleApplet({ host_node: 'n1', repository: 'R1' })), timer))!
  return { timer, scope, list }
}

afterEach(() => vi.clearAllMocks())

describe('the drafts of an applet', () => {
  it('follows a running build until its job ended, without a fixed wait', async () => {
    listDrafts.mockResolvedValue(page([draft({})]))
    getJob.mockResolvedValueOnce({ state: 'running' }).mockResolvedValueOnce({ state: 'succeeded' })
    const { timer, scope, list } = start()
    await list.read()
    expect(listDrafts).toHaveBeenCalledWith(expect.any(String), { baseUrl: 'n1' })
    expect(list.jobs.value).toEqual({ J1: 'running' })
    expect(timer.waiting.map((entry) => entry.ms)).toEqual([FOLLOW_MS])
    await timer.fire()
    expect(list.jobs.value).toEqual({ J1: 'ended' })
    expect(timer.waiting).toHaveLength(0)
    scope.stop()
  })

  it('keeps a job it may not read as not known and asks again only without an answer', async () => {
    listDrafts.mockResolvedValue(page([draft({}), draft({ build_id: 'B2', job_id: 'J2' })]))
    getJob.mockImplementation(async (id: string) => {
      if (id === 'J1') throw new ApiError(404, 'Not found')
      throw new TypeError('Failed to fetch')
    })
    const { timer, scope, list } = start()
    await list.read()
    expect(list.jobs.value).toEqual({ J1: 'unknown' })
    expect(timer.waiting).toHaveLength(1)
    await timer.fire()
    expect(getJob.mock.calls.map((call) => call[0])).toEqual(['J1', 'J2', 'J2'])
    scope.stop()
  })

  it('collects a failed build and says why in plain words', async () => {
    listDrafts.mockResolvedValue(page([draft({})]))
    getJob.mockResolvedValue({ state: 'failed' })
    captureDraft.mockResolvedValue(draft({ state: 'failed', reason: 'the build ended failed' }))
    const { scope, list } = start()
    await list.read()
    const result = await list.collect(list.drafts.value!.drafts[0]!)
    expect(captureDraft).toHaveBeenCalledTimes(1)
    expect(result.text).toContain('failed. The build failed. Its job log says why.')
    scope.stop()
  })

  it('keeps a ready draft once and names the version it made', async () => {
    listDrafts.mockResolvedValue(page([draft({ state: 'ready' })]))
    keepDraft.mockResolvedValue({ version: 3, commit: 'c1', state: 'private' })
    const { scope, list } = start()
    await list.read()
    const result = await list.keep(list.drafts.value!.drafts[0]!)
    expect(keepDraft).toHaveBeenCalledTimes(1)
    expect(result.text).toContain('Version 3 was made from the draft')
    expect(list.kept.value).toBe(3)
    scope.stop()
  })

  it('stops following once the tab is gone and ignores an answer of an ended session', async () => {
    let answer: (value: unknown) => void = () => {}
    listDrafts.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { timer, scope, list } = start()
    const reading = list.read()
    sessionEpoch.value++
    answer(page([draft({})]))
    await reading
    expect(list.drafts.value).toBeNull()
    expect(getJob).not.toHaveBeenCalled()
    listDrafts.mockResolvedValue(page([draft({})]))
    getJob.mockResolvedValue({ state: 'running' })
    await list.read()
    scope.stop()
    expect(timer.waiting).toHaveLength(0)
  })
})
