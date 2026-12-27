import { describe, expect, it, vi } from 'vitest'

const send = vi.fn()
const client = vi.fn((..._place: unknown[]) => ({ send }))
vi.mock('./client', () => ({ client: (...place: unknown[]) => client(...place) }))

const { listDeletedObjects, listObjects, listObjectVersions } = await import('./objects')

describe('object listing', () => {
  it('narrows the folder by name start and keeps names relative to the folder', async () => {
    send.mockResolvedValueOnce({
      CommonPrefixes: [{ Prefix: 'raw/sample_1/' }],
      Contents: [{ Key: 'raw/sample_2.fastq', Size: 3 }],
      IsTruncated: false,
    })

    const page = await listObjects('reef', 'raw/', undefined, null, { nameStart: 'sample_' })

    expect(send.mock.calls[0][0].input).toMatchObject({ Bucket: 'reef', Prefix: 'raw/sample_', Delimiter: '/' })
    expect(page.folders).toEqual([{ prefix: 'raw/sample_1/', name: 'sample_1' }])
    expect(page.objects.map((object) => object.name)).toEqual(['sample_2.fastq'])
    expect(page.staleRanges).toBeUndefined()
  })

  it('counts the marker of the folder, which takes a place on the first page but is no row', async () => {
    send.mockReset().mockResolvedValue({ Contents: [{ Key: 'raw/' }, { Key: 'raw/a.txt' }], IsTruncated: false })
    const page = await listObjects('reef', 'raw/', undefined, null)
    expect(page.objects.map((entry) => entry.key)).toEqual(['raw/a.txt'])
    expect(page.skipped).toBe(1)
  })

  it('keeps the ranges a copy listed while their coordinator could not answer', async () => {
    send.mockImplementationOnce(async (command) => {
      const answer = async () => ({
        output: { Contents: [{ Key: 'raw/a.txt' }], IsTruncated: false },
        response: { headers: { 'x-aruna-stale': 'range=01A, range=01B' } },
      })
      const handler = command.middlewareStack.resolve(answer, {})
      return (await handler({ input: command.input })).output
    })

    const page = await listObjects('reef', 'raw/', undefined, null)

    expect(page.staleRanges).toEqual(['01A', '01B'])
    expect(page.objects.map((object) => object.name)).toEqual(['a.txt'])
  })
})

describe('object copy', () => {
  it('encodes a key that holds a version query so the copy reads that key', async () => {
    const { copyObject } = await import('./objects')
    send.mockResolvedValueOnce({})

    await copyObject({ bucket: 'reef', key: 'raw/a?versionId=x#b c.txt' }, 'reef', 'raw/copy.txt', null)

    const source = send.mock.calls.at(-1)?.[0].input.CopySource
    expect(source).toBe('reef/raw/a%3FversionId%3Dx%23b%20c.txt')
    expect(source).not.toContain('?')
  })
})

describe('folder changes', () => {
  it('deletes a folder of exactly 1000 files and its marker without a request over 1000 keys', async () => {
    const { deletePrefix } = await import('./objects')
    const Contents = Array.from({ length: 1000 }, (_, index) => ({ Key: `raw/${index}.txt` }))
    send.mockReset().mockResolvedValueOnce({ Contents, IsTruncated: false }).mockResolvedValue({})

    expect(await deletePrefix('reef', 'raw/', null)).toEqual({ deleted: 1001, errors: [] })

    const sent = send.mock.calls.slice(1).map(([command]) => command.input.Delete.Objects.map((entry: { Key: string }) => entry.Key))
    expect(sent.map((keys) => keys.length)).toEqual([1000, 1])
    expect(sent.flat()).toContain('raw/')
    send.mockReset()
  })

  it('makes and deletes a folder with the session it is given', async () => {
    const { createFolder, deletePrefix } = await import('./objects')
    const reference = { nodeId: 'node-3', groupId: 'group', accessKeyId: 'key' }
    send.mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockResolvedValueOnce({})
    client.mockClear()

    await createFolder('reef', 'raw/', 'new', 'node-3', reference)
    await deletePrefix('reef', 'raw/new/', 'node-3', reference)

    expect(client.mock.calls).toEqual([['node-3', reference], ['node-3', reference]])
  })
})

describe('recursive listing', () => {
  it('skips folder markers unless a caller asks for them', async () => {
    const { listObjectsRecursive } = await import('./objects')
    const page = { Contents: [{ Key: 'raw/' }, { Key: 'raw/a.txt' }, { Key: 'raw/empty/' }], IsTruncated: false }
    send.mockResolvedValueOnce(page).mockResolvedValueOnce(page)

    const plain = await listObjectsRecursive('reef', 'raw/', 10, null)
    const withMarkers = await listObjectsRecursive('reef', 'raw/', 10, null, { markers: true })

    expect(plain.objects.map((object) => object.key)).toEqual(['raw/a.txt'])
    expect(withMarkers.objects.map((object) => object.key)).toEqual(['raw/', 'raw/a.txt', 'raw/empty/'])
  })
})

describe('version listing in parts', () => {
  const row = (id: string) => ({ Key: 'raw/a.txt', VersionId: id, IsLatest: false })

  it('hands back both markers and starts the next part from them', async () => {
    send.mockReset()
    send.mockResolvedValueOnce({ Versions: Array.from({ length: 1000 }, (_, index) => row(`v${index}`)), IsTruncated: true, NextKeyMarker: 'raw/a.txt', NextVersionIdMarker: 'v999' })
    const first = await listObjectVersions('reef', 'raw/a.txt', null)
    expect(first).toMatchObject({ truncated: true, next: { keyMarker: 'raw/a.txt', versionMarker: 'v999' } })

    send.mockResolvedValueOnce({ Versions: [row('v1000')], IsTruncated: false })
    const second = await listObjectVersions('reef', 'raw/a.txt', null, first.next!)
    expect(send.mock.calls[1][0].input).toMatchObject({ KeyMarker: 'raw/a.txt', VersionIdMarker: 'v999' })
    expect(second).toMatchObject({ truncated: false, next: null })
    expect(second.versions.map((entry) => entry.versionId)).toEqual(['v1000'])
  })

  it('stops once the node moves past the asked key onto other keys', async () => {
    send.mockReset()
    send
      .mockResolvedValueOnce({
        Versions: [row('v1'), { Key: 'raw/a.txt.bak', VersionId: 'b1', IsLatest: true }],
        IsTruncated: true,
        NextKeyMarker: 'raw/a.txt.bak',
        NextVersionIdMarker: 'b1',
      })
      .mockResolvedValueOnce({ Versions: [], IsTruncated: false })
    const result = await listObjectVersions('reef', 'raw/a.txt', null)
    expect(send).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ truncated: false, next: null })
    expect(result.versions.map((entry) => entry.versionId)).toEqual(['v1'])
  })

  it('names the folders that hold stored versions beside the deleted files', async () => {
    send.mockReset()
    send.mockResolvedValueOnce({ DeleteMarkers: [{ Key: 'raw/gone.txt', VersionId: 'm1', IsLatest: true }], CommonPrefixes: [{ Prefix: 'raw/old/' }], IsTruncated: false })
    expect((await listDeletedObjects('reef', 'raw/', null)).deleted).toMatchObject([
      { key: 'raw/gone.txt', markerVersionId: 'm1' },
      { key: 'raw/old/', name: 'old', folder: true },
    ])
  })

  it('says more exist when the node is truncated but names no marker, never that it is complete', async () => {
    send.mockReset()
    send.mockResolvedValueOnce({ DeleteMarkers: [{ Key: 'raw/gone.txt', VersionId: 'm1', IsLatest: true }], IsTruncated: true })
    const deleted = await listDeletedObjects('reef', 'raw/', null)
    expect(deleted).toMatchObject({ truncated: true, next: null })
  })
})
