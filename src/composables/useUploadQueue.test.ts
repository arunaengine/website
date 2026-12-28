import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { nextTick, ref } from 'vue'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { S3SessionReference, UploadHandle } from './useS3'

const sessionRevision = ref(0)
const references = new Map<string, S3SessionReference>()
const expired = new Set<string>()
const uploadObject = vi.fn()
const resumeUpload = vi.fn()
const discardUpload = vi.fn(async () => undefined)
const replaceSession = vi.fn(async () => undefined)

function contextKey(nodeId: string | null, groupId: string): string {
  return `${nodeId ?? 'local'}|${groupId}`
}

function referenceKey(reference: S3SessionReference): string {
  return `${reference.nodeId}|${reference.groupId}|${reference.accessKeyId}`
}

let queue: ReturnType<typeof import('./useUploadQueue').useUploadQueue>

beforeAll(async () => {
  vi.doMock('./useS3', () => ({
    useS3: () => ({
      sessionRevision,
      referenceForContext: (nodeId: string | null, groupId: string) =>
        references.get(contextKey(nodeId, groupId)) ?? null,
      sessionState: (reference: S3SessionReference) =>
        expired.has(referenceKey(reference)) ? 'expired' : 'usable',
      uploadObject,
      resumeUpload,
      discardUpload,
      replaceSession,
    }),
    s3ErrorMessage: (error: unknown) => String(error),
    isS3QuotaError: () => false,
    isS3SessionRejected: (error: unknown) =>
      (error as { name?: string } | null)?.name === 'InvalidAccessKeyId',
  }))
  queue = (await import('./useUploadQueue')).useUploadQueue()
})

afterAll(() => {
  vi.doUnmock('./useS3')
})

function file(name: string): File {
  return { name, size: 10, type: 'text/plain' } as File
}

function deferredHandle(uploadId: string | null = null, completionSent = false): {
  handle: UploadHandle
  resolve: () => void
  reject: (error: unknown) => void
} {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((done, fail) => {
    resolve = done
    reject = fail
  })
  return {
    handle: {
      promise,
      abort: vi.fn(async () => undefined),
      uploadId: () => uploadId,
      completionSent: () => completionSent,
    },
    resolve,
    reject,
  }
}

describe('upload queue session attribution', () => {
  it('keeps old context attribution, pauses on expiry, and resumes only after that context is reminted', async () => {
    const sessionA: S3SessionReference = {
      nodeId: 'node-a',
      groupId: 'group-a',
      accessKeyId: 'session-a',
    }
    const sessionB: S3SessionReference = {
      nodeId: 'node-b',
      groupId: 'group-b',
      accessKeyId: 'session-b',
    }
    references.set(contextKey(null, 'group-a'), sessionA)
    references.set(contextKey('node-b', 'group-b'), sessionB)
    const handles = Array.from({ length: 4 }, () => deferredHandle())
    uploadObject.mockReset()
    for (const entry of handles) uploadObject.mockReturnValueOnce(entry.handle)

    queue.enqueue([file('one'), file('two'), file('three'), file('four')], {
      bucket: 'bucket-a',
      prefix: '',
      groupId: 'group-a',
      nodeId: null,
    })

    expect(uploadObject).toHaveBeenCalledTimes(3)
    const fourth = queue.items.value.find((item) => item.name === 'four')
    expect(fourth).toMatchObject({ state: 'queued', session: sessionA })

    // Opening another context does not rewrite queued attribution.
    sessionRevision.value++
    await nextTick()
    expect(fourth?.session).toEqual(sessionA)

    // Rotation keeps the access key, so in-flight work is not restarted.
    sessionRevision.value++
    await nextTick()
    expect(uploadObject).toHaveBeenCalledTimes(3)

    expired.add(referenceKey(sessionA))
    handles[0]!.resolve()
    await vi.waitFor(() => expect(fourth?.pausedForSession).toBe(true))
    expect(fourth).toMatchObject({
      state: 'error',
      session: sessionA,
      error: expect.stringContaining('Upload paused: The S3 session expired'),
    })

    const remintedA: S3SessionReference = {
      nodeId: 'node-a',
      groupId: 'group-a',
      accessKeyId: 'session-a-new',
    }
    references.set(contextKey(null, 'group-a'), remintedA)
    expired.delete(referenceKey(sessionA))
    sessionRevision.value++
    await vi.waitFor(() => expect(uploadObject).toHaveBeenCalledTimes(4))

    expect(uploadObject.mock.calls[3]?.[5]).toEqual(remintedA)
    expect(fourth?.session).toEqual(remintedA)
    expect(fourth?.state).toBe('uploading')

    for (const entry of handles.slice(1)) entry.resolve()
    await nextTick()
  })

  it('presents a session pause separately from a destructive upload error', () => {
    const panel = readFileSync(
      fileURLToPath(new URL('../components/data/TransfersPanel.vue', import.meta.url)),
      'utf8',
    )
    expect(panel).toContain("if (item.pausedForSession) return 'warn'")
    expect(panel).toContain("if (item.pausedForSession) return 'Paused'")
    expect(panel).toContain("item.pausedForSession ? 'text-status-warn' : 'text-destructive'")
    expect(panel).toContain("item.state === 'error' || item.state === 'canceled'")
  })
})

describe('upload queue completion status', () => {
  const sessionC: S3SessionReference = {
    nodeId: 'node-c',
    groupId: 'group-c',
    accessKeyId: 'session-c',
  }

  function start(name: string) {
    references.set(contextKey('node-c', 'group-c'), sessionC)
    const deferred = deferredHandle()
    uploadObject.mockReset()
    uploadObject.mockReturnValueOnce(deferred.handle)
    queue.enqueue([file(name)], {
      bucket: 'bucket-c',
      prefix: '',
      groupId: 'group-c',
      nodeId: 'node-c',
    })
    const item = queue.items.value.find((entry) => entry.name === name)!
    return { item, ...deferred }
  }

  function retryReporter(): (attempt: number, error: unknown) => void {
    return uploadObject.mock.calls[0]?.[6] as (attempt: number, error: unknown) => void
  }

  it('marks the item as finishing once every byte is sent', async () => {
    const { item, resolve } = start('finishing')
    await vi.waitFor(() => expect(item.state).toBe('uploading'))
    const progress = uploadObject.mock.calls[0]?.[3] as (loaded: number, total: number) => void

    progress(5, 10)
    expect(item).toMatchObject({ state: 'uploading', progress: 50 })
    expect(item.finishing).toBeUndefined()

    progress(10, 10)
    expect(item).toMatchObject({ state: 'uploading', progress: 100, finishing: true })

    resolve()
    await vi.waitFor(() => expect(item.state).toBe('done'))
    expect(item.finishing).toBeUndefined()
  })

  it('names the completion attempt while the node finishes the object', async () => {
    const { item, resolve } = start('completing')
    await vi.waitFor(() => expect(item.state).toBe('uploading'))

    retryReporter()(2, new Error('connection reset'))

    expect(item.state).toBe('uploading')
    expect(item.error).toBe('Finishing the upload, attempt 2… Error: connection reset')

    resolve()
    await vi.waitFor(() => expect(item.state).toBe('done'))
    expect(item.error).toBeUndefined()
  })

  it('replaces the attempt line with the reason the upload failed', async () => {
    const { item, reject } = start('exhausted')
    await vi.waitFor(() => expect(item.state).toBe('uploading'))

    retryReporter()(3, new Error('connection reset'))
    reject(new Error('NoSuchUpload'))

    await vi.waitFor(() => expect(item.state).toBe('error'))
    expect(item.error).toBe('Error: NoSuchUpload')
  })

  it('aborts the multipart upload when a completing item is canceled', async () => {
    const { item, handle, reject } = start('canceled')
    await vi.waitFor(() => expect(item.state).toBe('uploading'))
    retryReporter()(2, new Error('connection reset'))

    await queue.cancel(item)

    expect(handle.abort).toHaveBeenCalledTimes(1)
    expect(item.state).toBe('canceled')
    expect(item.error).toBeUndefined()
    reject(new Error('Upload aborted.'))
    await vi.waitFor(() => expect(item.state).toBe('canceled'))
  })
})

describe('canceling an upload whose bytes are all sent', () => {
  const session: S3SessionReference = { nodeId: 'node-e', groupId: 'group-e', accessKeyId: 'session-e' }

  async function finishing(name: string) {
    references.set(contextKey('node-e', 'group-e'), session)
    const sent = deferredHandle('upload-e', true)
    uploadObject.mockReset().mockReturnValueOnce(sent.handle)
    queue.enqueue([file(name)], { bucket: 'bucket-e', prefix: '', groupId: 'group-e', nodeId: 'node-e' })
    const item = queue.items.value.find((entry) => entry.name === name)!
    await vi.waitFor(() => expect(item.state).toBe('uploading'))
    ;(uploadObject.mock.calls[0]?.[3] as (loaded: number, total: number) => void)(10, 10)
    await queue.cancel(item)
    expect(sent.handle.abort).toHaveBeenCalledTimes(1)
    return { item, ...sent }
  }

  it('says that the file may be stored, also after the request ended', async () => {
    const { item, reject } = await finishing('ended')
    expect(item).toMatchObject({ state: 'error', error: expect.stringContaining('may already be stored') })

    reject(new Error('Upload aborted.'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(item).toMatchObject({ state: 'error', error: expect.stringContaining('may already be stored') })
  })

  it('names the upload done when the node still confirms the file', async () => {
    const { item, resolve } = await finishing('confirmed')
    resolve()
    await vi.waitFor(() => expect(item.state).toBe('done'))
    expect(item.error).toBeUndefined()
  })
})

describe('upload queue resume', () => {
  const sessionD: S3SessionReference = {
    nodeId: 'node-d',
    groupId: 'group-d',
    accessKeyId: 'session-d',
  }

  function failed(name: string, error: unknown, completionSent = false) {
    references.set(contextKey('node-d', 'group-d'), sessionD)
    const first = deferredHandle('upload-1', completionSent)
    uploadObject.mockReset()
    resumeUpload.mockReset()
    uploadObject.mockReturnValueOnce(first.handle)
    queue.enqueue([file(name)], { bucket: 'bucket-d', prefix: '', groupId: 'group-d', nodeId: 'node-d' })
    const item = queue.items.value.find((entry) => entry.name === name)!
    first.reject(error)
    return item
  }

  it('continues the kept multipart upload on retry', async () => {
    const item = failed('resumed', new Error('part failed'))
    await vi.waitFor(() => expect(item.state).toBe('error'))
    expect(item.uploadId).toBe('upload-1')
    const resumed = deferredHandle()
    resumeUpload.mockReturnValueOnce(resumed.handle)

    queue.retry(item)

    await vi.waitFor(() => expect(resumeUpload).toHaveBeenCalledTimes(1))
    expect(resumeUpload.mock.calls[0]?.slice(0, 4)).toEqual(['bucket-d', 'resumed', expect.anything(), 'upload-1'])
    expect(uploadObject).toHaveBeenCalledTimes(1)
    resumed.resolve()
    await vi.waitFor(() => expect(item.state).toBe('done'))
    expect(item.uploadId).toBeUndefined()
  })

  it('starts over when the node dropped the kept upload', async () => {
    const item = failed('dropped', new Error('part failed'))
    await vi.waitFor(() => expect(item.state).toBe('error'))
    const resumed = deferredHandle('upload-1')
    const fresh = deferredHandle()
    resumeUpload.mockReturnValueOnce(resumed.handle)
    uploadObject.mockReturnValueOnce(fresh.handle)

    queue.retry(item)
    resumed.reject(Object.assign(new Error('gone'), { name: 'NoSuchUpload' }))

    await vi.waitFor(() => expect(uploadObject).toHaveBeenCalledTimes(2))
    fresh.resolve()
    await vi.waitFor(() => expect(item.state).toBe('done'))
  })

  it('does not start over when a canceled part finds the upload gone', async () => {
    const item = failed('given-up', new Error('part failed'))
    await vi.waitFor(() => expect(item.state).toBe('error'))
    const resumed = deferredHandle('upload-1')
    resumeUpload.mockReturnValueOnce(resumed.handle)
    uploadObject.mockReturnValueOnce(deferredHandle().handle)

    queue.retry(item)
    await queue.cancel(item)
    resumed.reject(Object.assign(new Error('gone'), { name: 'NoSuchUpload' }))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(resumed.handle.abort).toHaveBeenCalledTimes(1)
    expect(uploadObject).toHaveBeenCalledTimes(1)
    expect(item.state).toBe('canceled')
  })

  it('does not start over when a sent completion may have stored the file', async () => {
    const item = failed('completed', new Error('completion lost'), true)
    await vi.waitFor(() => expect(item.state).toBe('error'))
    const resumed = deferredHandle('upload-1')
    resumeUpload.mockReturnValueOnce(resumed.handle)

    queue.retry(item)
    resumed.reject(Object.assign(new Error('gone'), { name: 'NoSuchUpload' }))

    await vi.waitFor(() => expect(item.state).toBe('error'))
    expect(item.error).toContain('may already be stored')
    expect(uploadObject).toHaveBeenCalledTimes(1)
    expect(item.uploadId).toBeUndefined()
  })

  it('drops the kept parts when a failed row is dismissed', async () => {
    const item = failed('dismissed', new Error('part failed'))
    await vi.waitFor(() => expect(item.state).toBe('error'))
    discardUpload.mockClear()

    queue.dismiss(item.id)

    expect(discardUpload).toHaveBeenCalledWith('bucket-d', 'dismissed', 'upload-1', 'node-d', sessionD)
  })

  it('replaces a session the node no longer accepts', async () => {
    replaceSession.mockClear()
    const item = failed('rejected', Object.assign(new Error('unknown key'), { name: 'InvalidAccessKeyId' }))

    await vi.waitFor(() => expect(item.pausedForSession).toBe(true))
    expect(replaceSession).toHaveBeenCalledWith(sessionD)
    expect(item.uploadId).toBe('upload-1')
  })

  it('moves to a replacement session that already exists', async () => {
    replaceSession.mockClear()
    const replaced: S3SessionReference = { ...sessionD, accessKeyId: 'session-d2' }
    const item = failed('late', Object.assign(new Error('unknown key'), { name: 'InvalidAccessKeyId' }))
    const resumed = deferredHandle()
    resumeUpload.mockReturnValueOnce(resumed.handle)
    references.set(contextKey('node-d', 'group-d'), replaced)

    await vi.waitFor(() => expect(resumeUpload).toHaveBeenCalledTimes(1))
    expect(replaceSession).not.toHaveBeenCalled()
    expect(item.pausedForSession).toBeUndefined()
    expect(resumeUpload.mock.calls[0]?.[6]).toEqual(replaced)
    resumed.resolve()
    await vi.waitFor(() => expect(item.state).toBe('done'))
  })
})
