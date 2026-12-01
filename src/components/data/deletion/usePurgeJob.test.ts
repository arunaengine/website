import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const controlStoragePurge = vi.fn()
const getStoragePurgeJob = vi.fn()
const startStoragePurge = vi.fn()
const getStoragePurgeState = vi.fn()

vi.mock('@/lib/storageDeletion', async () => {
  const real = await vi.importActual<typeof import('@/lib/storageDeletion')>('@/lib/storageDeletion')
  return {
    ...real,
    controlStoragePurge: (...args: unknown[]) => controlStoragePurge(...args),
    getStoragePurgeJob: (...args: unknown[]) => getStoragePurgeJob(...args),
    startStoragePurge: (...args: unknown[]) => startStoragePurge(...args),
    getStoragePurgeState: (...args: unknown[]) => getStoragePurgeState(...args),
  }
})

import { usePurgeJob } from './usePurgeJob'

const CLIENT = { baseUrl: 'https://api.test', token: 't' }
const running = (extra: object = {}) => ({ kind: 'storage_purge', state: 'running', progress: { current: 1, unit: 'versions' }, ...extra })

describe('usePurgeJob pause', () => {
  beforeEach(() => {
    getStoragePurgeState.mockReset().mockRejectedValue({ status: 404 })
  })

  it('counts a pause the node accepted until the node says otherwise', async () => {
    startStoragePurge.mockResolvedValue({ job_id: 'j1' })
    controlStoragePurge.mockResolvedValue(undefined)
    getStoragePurgeJob.mockResolvedValueOnce(running())
    let finish: (value: unknown) => void = () => {}
    getStoragePurgeJob.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    const job = usePurgeJob()
    const done = job.run({ scope: { kind: 'bucket', bucket: 'b' }, idempotencyKey: 'k' }, CLIENT)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await job.control('pause', CLIENT)
    expect(controlStoragePurge).toHaveBeenCalledWith('j1', 'pause', CLIENT)
    expect(job.paused.value).toBe(true)
    await job.control('resume', CLIENT)
    expect(job.paused.value).toBe(false)
    finish({ ...running({ paused: true }), state: 'succeeded' })
    await done
    expect(job.paused.value).toBe(true)
  })

  it('keeps the pause off when the node refuses it', async () => {
    startStoragePurge.mockResolvedValue({ job_id: 'j2' })
    controlStoragePurge.mockRejectedValue(new Error('no'))
    getStoragePurgeJob.mockReturnValue(new Promise(() => {}))
    const job = usePurgeJob()
    void job.run({ scope: { kind: 'bucket', bucket: 'b' }, idempotencyKey: 'k' }, CLIENT)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await expect(job.control('pause', CLIENT)).rejects.toThrow('no')
    expect(job.paused.value).toBe(false)
  })

  it('takes the pause from the answer of the node', async () => {
    startStoragePurge.mockResolvedValue({ job_id: 'j3' })
    controlStoragePurge.mockReset().mockResolvedValue({ job_id: 'j3', state: 'running', paused: false, delete_storage_files: true })
    getStoragePurgeJob.mockReturnValue(new Promise(() => {}))
    const job = usePurgeJob()
    void job.run({ scope: { kind: 'bucket', bucket: 'b' }, idempotencyKey: 'k' }, CLIENT)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await job.control('pause', CLIENT)
    expect(job.paused.value).toBe(false)
    controlStoragePurge.mockResolvedValue({ job_id: 'j3', state: 'paused', paused: true, delete_storage_files: true })
    await job.control('pause', CLIENT)
    expect(job.paused.value).toBe(true)
  })

  it('reads the pause from the state route while polling, and stops asking a node without it', async () => {
    startStoragePurge.mockResolvedValue({ job_id: 'j4' })
    getStoragePurgeJob.mockReset().mockResolvedValueOnce(running()).mockResolvedValueOnce({ ...running(), state: 'succeeded' })
    getStoragePurgeState.mockReset().mockResolvedValue({ job_id: 'j4', state: 'paused', paused: true, delete_storage_files: true })
    const job = usePurgeJob()
    await job.run({ scope: { kind: 'bucket', bucket: 'b' }, idempotencyKey: 'k' }, CLIENT)
    expect(getStoragePurgeState).toHaveBeenCalledWith('j4', CLIENT)
    expect(job.paused.value).toBe(true)

    getStoragePurgeState.mockReset().mockRejectedValue({ status: 404 })
    getStoragePurgeJob.mockReset().mockResolvedValueOnce(running()).mockResolvedValueOnce(running()).mockResolvedValueOnce({ ...running(), state: 'succeeded' })
    await job.run({ scope: { kind: 'bucket', bucket: 'b' }, idempotencyKey: 'k2' }, CLIENT)
    expect(getStoragePurgeState).toHaveBeenCalledTimes(1)
  })

  it('drops the late state answer of an older run', async () => {
    startStoragePurge.mockReset().mockImplementation(async () => ({ job_id: 'old' }))
    let oldState: (value: unknown) => void = () => {}
    getStoragePurgeJob.mockReset().mockResolvedValueOnce({ ...running(), progress: { current: 90, unit: 'versions' } })
    getStoragePurgeState.mockReset().mockReturnValueOnce(new Promise((resolve) => (oldState = resolve)))
    const job = usePurgeJob()
    const first = job.run({ scope: { kind: 'bucket', bucket: 'b' }, idempotencyKey: 'k' }, CLIENT)
    await new Promise((resolve) => setTimeout(resolve, 0))

    startStoragePurge.mockImplementation(async () => ({ job_id: 'new' }))
    getStoragePurgeJob.mockResolvedValueOnce({ ...running(), progress: { current: 5, unit: 'versions' } })
    getStoragePurgeState.mockReturnValue(new Promise(() => {}))
    void job.run({ scope: { kind: 'bucket', bucket: 'b' }, idempotencyKey: 'k2' }, CLIENT)
    await new Promise((resolve) => setTimeout(resolve, 0))

    oldState({ job_id: 'old', state: 'running', paused: false, delete_storage_files: true })
    expect(await first).toBeNull()
    expect(job.progress.value).toBeNull()
  })

  it('does not let an older run switch the state route off for the newer one', async () => {
    startStoragePurge.mockReset().mockImplementation(async () => ({ job_id: 'old' }))
    let oldState: (reason: unknown) => void = () => {}
    getStoragePurgeJob.mockReset().mockResolvedValueOnce(running())
    getStoragePurgeState.mockReset().mockReturnValueOnce(new Promise((_, reject) => (oldState = reject)))
    const job = usePurgeJob()
    const first = job.run({ scope: { kind: 'bucket', bucket: 'b' }, idempotencyKey: 'k' }, CLIENT)
    await new Promise((resolve) => setTimeout(resolve, 0))

    startStoragePurge.mockImplementation(async () => ({ job_id: 'new' }))
    getStoragePurgeJob.mockReset().mockResolvedValueOnce(running()).mockResolvedValueOnce({ ...running(), state: 'succeeded' })
    getStoragePurgeState.mockReset().mockResolvedValue({ job_id: 'new', state: 'paused', paused: true, delete_storage_files: true })
    const second = job.run({ scope: { kind: 'bucket', bucket: 'b' }, idempotencyKey: 'k2' }, CLIENT)
    oldState({ status: 404 })
    await first
    await second
    expect(getStoragePurgeState).toHaveBeenCalledWith('new', CLIENT)
    expect(job.paused.value).toBe(true)
  })
})

describe('usePurgeJob polling', () => {
  const operation = { scope: { kind: 'bucket', bucket: 'b' }, idempotencyKey: 'k' } as const
  beforeEach(() => {
    getStoragePurgeState.mockReset().mockRejectedValue({ status: 404 })
  })
  afterEach(() => vi.useRealTimers())

  it('keeps asking a job the node did not answer for, waits longer each time and clears the warning once it answers', async () => {
    vi.useFakeTimers()
    startStoragePurge.mockReset().mockResolvedValue({ job_id: 'j5' })
    getStoragePurgeJob.mockReset()
      .mockResolvedValueOnce(running())
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce(running({ progress: { current: 4, unit: 'versions' } }))
      .mockResolvedValueOnce({ ...running(), state: 'succeeded' })
    const job = usePurgeJob()
    const done = job.run(operation, CLIENT)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(getStoragePurgeJob).toHaveBeenCalledTimes(2)
    expect(job.pollError.value).toBeTruthy()
    expect(job.status.value?.state).toBe('running')
    expect(job.submission.value?.job_id).toBe('j5')

    await vi.advanceTimersByTimeAsync(1_999)
    expect(getStoragePurgeJob).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(getStoragePurgeJob).toHaveBeenCalledTimes(3)
    await job.control('pause', CLIENT)
    expect(controlStoragePurge).toHaveBeenLastCalledWith('j5', 'pause', CLIENT)

    await vi.advanceTimersByTimeAsync(4_000)
    expect(getStoragePurgeJob).toHaveBeenCalledTimes(4)
    expect(job.pollError.value).toBeNull()
    expect(job.progress.value?.current).toBe(4)
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(done).resolves.toMatchObject({ state: 'succeeded' })
  })

  it('ends with the refusal when the node no longer shows the job', async () => {
    startStoragePurge.mockReset().mockResolvedValue({ job_id: 'j6' })
    getStoragePurgeJob.mockReset().mockRejectedValueOnce({ status: 404 })
    const job = usePurgeJob()
    await expect(job.run(operation, CLIENT)).rejects.toEqual({ status: 404 })
    expect(job.pollError.value).toBeNull()
  })
})
