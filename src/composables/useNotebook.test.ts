import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const s3 = vi.hoisted(() => ({
  getObjectText: vi.fn(), putTextObject: vi.fn(), headObject: vi.fn(), activateContext: vi.fn(),
  referenceForContext: (nodeId: string, groupId: string) => ({ nodeId, groupId, accessKeyId: 'temporary' }),
}))
vi.mock('@/composables/useS3', () => ({ useS3: () => s3, isS3AuthError: () => false }))
const metadata = vi.hoisted(() => ({ create: vi.fn() }))
const apiBaseUrl = ref('/api/v1')
const currentUser = ref({ id: 'user-a' })
const nodeInfo = ref({ node: { realm_id: 'realm-a', peer_id: 'node-a' } })
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ apiBaseUrl, currentUser, nodeInfo, createMetadata: metadata.create }) }))
import { memoryStorage } from '@/test/storage'

const { createNotebook } = await import('./useNotebook')
const { emptyNotebook, serializeNotebook } = await import('@/lib/notebook/nbformat')
const { readWorkingCopy, workingCopyKey, writeWorkingCopy } = await import('@/lib/notebook/document')
const copyScope = () => JSON.stringify([apiBaseUrl.value, currentUser.value.id, nodeInfo.value.node.realm_id, nodeInfo.value.node.peer_id])


const seed = () => ({ runtime: 'python-notebook', group_id: 'group-1' })

function store(bucket = ref('lab-data'), key = ref('notebooks/counts.ipynb')) {
  return createNotebook(bucket, key, seed)
}

beforeEach(() => {
  apiBaseUrl.value = '/api/v1'
  currentUser.value = { id: 'user-a' }
  nodeInfo.value = { node: { realm_id: 'realm-a', peer_id: 'node-a' } }
  vi.useFakeTimers()
  vi.stubGlobal('localStorage', memoryStorage())
  s3.getObjectText.mockReset()
  s3.putTextObject.mockReset().mockResolvedValue({ versionId: null })
  s3.headObject.mockReset().mockRejectedValue({ name: 'NotFound' })
  metadata.create.mockReset().mockResolvedValue({ document_id: 'snapshot-dataset' })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('createNotebook', () => {
  it('reads and saves a notebook on the node that holds its bucket', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    s3.activateContext.mockClear()
    const notebook = createNotebook(ref('lab-data'), ref('notebooks/counts.ipynb'), seed, ref('node-b'))
    await notebook.load()
    expect(s3.activateContext).toHaveBeenCalledWith('node-b', 'group-1')
    expect(s3.getObjectText.mock.calls[0].slice(2)).toEqual(['node-b', undefined, { nodeId: 'node-b', groupId: 'group-1', accessKeyId: 'temporary' }])
    notebook.setSource(notebook.cells.value[0].id, 'remote edit')
    await notebook.save()
    expect(s3.putTextObject.mock.calls[0].slice(4)).toEqual(['node-b', { nodeId: 'node-b', groupId: 'group-1', accessKeyId: 'temporary' }, null])
  })

  it('does not restore another account or node working copy', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    s3.putTextObject.mockRejectedValue(new Error('offline'))
    const notebook = store()
    await notebook.load()
    notebook.setSource(notebook.cells.value[0].id, 'private code')
    notebook.flushCopy()
    currentUser.value = { id: 'user-b' }
    expect(notebook.notebook.value).toBeNull()
    await notebook.load()
    expect(notebook.cells.value[0].source).toBe('')
    currentUser.value = { id: 'user-a' }
    apiBaseUrl.value = 'https://another.example/api/v1'
    await notebook.load()
    expect(notebook.cells.value[0].source).toBe('')
    apiBaseUrl.value = '/api/v1'
    nodeInfo.value = { node: { realm_id: 'realm-a', peer_id: 'node-b' } }
    await notebook.load()
    expect(notebook.cells.value[0].source).toBe('')
    nodeInfo.value = { node: { realm_id: 'realm-a', peer_id: 'node-a' } }
    await notebook.load()
    expect(notebook.cells.value[0].source).toBe('private code')
  })

  it('ignores a read that completes after another notebook opened', async () => {
    const first = emptyNotebook({ version: 1, runtime: 'python-notebook', workspace_bucket: 'lab-data', group_id: 'group-1' })
    first.cells[0].source = 'old document'
    let finish = (_value: string) => {}
    const delayed = new Promise<string>((resolve) => { finish = resolve })
    s3.getObjectText.mockReturnValueOnce(delayed).mockRejectedValue({ name: 'NoSuchKey' })
    const key = ref('notebooks/a.ipynb')
    const notebook = store(ref('lab-data'), key)
    const loading = notebook.load()
    await vi.advanceTimersByTimeAsync(0)
    key.value = 'notebooks/b.ipynb'
    await notebook.load()
    finish(serializeNotebook(first))
    await loading
    expect(notebook.cells.value[0].source).toBe('')
    notebook.setSource(notebook.cells.value[0].id, 'new document')
    await notebook.save()
    expect(s3.putTextObject.mock.calls[0]).toEqual([
      'lab-data', 'notebooks/b.ipynb', expect.stringContaining('new document'),
      'application/x-ipynb+json', 'node-a', { nodeId: 'node-a', groupId: 'group-1', accessKeyId: 'temporary' }, null,
    ])
  })

  it('does not clear a new document edit when the old save finishes', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    let finish = () => {}
    s3.putTextObject.mockReturnValue(new Promise<void>((resolve) => { finish = resolve }))
    const key = ref('notebooks/a.ipynb')
    const notebook = store(ref('lab-data'), key)
    await notebook.load()
    notebook.setSource(notebook.cells.value[0].id, 'old edit')
    const saving = notebook.save()
    key.value = 'notebooks/b.ipynb'
    await notebook.load()
    notebook.setSource(notebook.cells.value[0].id, 'new edit')
    finish()
    expect(await saving).toBe(false)
    expect(notebook.dirty.value).toBe(true)
    expect(notebook.cells.value[0].source).toBe('new edit')
  })

  it('clears the previous document on a failed read', async () => {
    s3.getObjectText.mockRejectedValueOnce({ name: 'NoSuchKey' }).mockRejectedValue(new Error('unavailable'))
    const notebook = store()
    await notebook.load()
    await notebook.load()
    expect(notebook.loadError.value).toBe('unavailable')
    expect(notebook.notebook.value).toBeNull()
    expect(await notebook.save()).toBe(false)
  })

  it('reads the stored notebook', async () => {
    const stored = emptyNotebook({
      version: 1,
      runtime: 'deno-notebook',
      workspace_bucket: 'lab-data',
      group_id: 'group-2',
    })
    stored.cells[0].source = 'print(1)'
    s3.getObjectText.mockResolvedValue(serializeNotebook(stored))
    const notebook = store()
    await notebook.load()
    expect(notebook.cells.value[0].source).toBe('print(1)')
    expect(notebook.meta.value?.runtime).toBe('deno-notebook')
    // The group it was opened as wins over a stored id, which may be stale.
    expect(notebook.meta.value?.group_id).toBe('group-1')
    expect(notebook.meta.value?.mount).toBeUndefined()
    expect(notebook.isNew.value).toBe(false)
  })

  it('starts an empty notebook when the object is absent', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    const notebook = store()
    await notebook.load()
    expect(notebook.isNew.value).toBe(true)
    expect(notebook.cells.value).toHaveLength(1)
    expect(notebook.meta.value).toMatchObject({ runtime: 'python-notebook', workspace_bucket: 'lab-data' })
    // A new notebook mirrors its whole bucket; a stored one keeps what it ran with.
    expect(notebook.meta.value?.mount).toEqual({ prefix: '', path: '/work/data' })
    expect(notebook.loadError.value).toBeNull()
  })

  it('keeps an edit in this browser until it is saved', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    s3.putTextObject.mockResolvedValue({ versionId: 'v1' })
    const notebook = store()
    await notebook.load()
    notebook.setSource(notebook.cells.value[0].id, 'print(2)')
    expect(notebook.dirty.value).toBe(true)
    // The copy is written on a trailing timer, not on every keystroke.
    expect(readWorkingCopy(copyScope(), 'lab-data', 'notebooks/counts.ipynb')).toBeNull()
    notebook.flushCopy()
    expect(readWorkingCopy(copyScope(), 'lab-data', 'notebooks/counts.ipynb')?.text).toContain('print(2)')

    await notebook.save()
    expect(s3.putTextObject).toHaveBeenCalledOnce()
    expect(notebook.dirty.value).toBe(false)
    expect(readWorkingCopy(copyScope(), 'lab-data', 'notebooks/counts.ipynb')).toBeNull()
  })

  it('keeps a notebook edited during a save unsaved', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    let release = () => {}
    s3.putTextObject.mockImplementation(
      () => new Promise((resolve) => {
        release = () => resolve({ versionId: 'v1' })
      }),
    )
    const notebook = store()
    await notebook.load()
    const cell = notebook.cells.value[0]
    notebook.setSource(cell.id, 'print(2)')
    const saved = notebook.save()
    await vi.advanceTimersByTimeAsync(0)
    notebook.setSource(cell.id, 'print(3)')
    release()
    await saved

    expect(notebook.dirty.value).toBe(true)
    notebook.flushCopy()
    expect(readWorkingCopy(copyScope(), 'lab-data', 'notebooks/counts.ipynb')?.text).toContain('print(3)')
  })

  it('writes an unsaved edit under the notebook it belongs to', async () => {
    // The page may already show another notebook when the timer fires.
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    s3.putTextObject.mockRejectedValue(new Error('offline'))
    const key = ref('notebooks/a.ipynb')
    const notebook = store(ref('lab-data'), key)
    await notebook.load()
    notebook.setSource(notebook.cells.value[0].id, 'print(1)')

    key.value = 'notebooks/b.ipynb'
    await notebook.load()

    expect(readWorkingCopy(copyScope(), 'lab-data', 'notebooks/a.ipynb')?.text).toContain('print(1)')
    expect(readWorkingCopy(copyScope(), 'lab-data', 'notebooks/b.ipynb')).toBeNull()
    expect(notebook.cells.value[0].source).toBe('')
  })

  it('saves the previous document once when the route changes', async () => {
    // Opening another notebook changes the route before the read happens.
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    s3.putTextObject.mockResolvedValue({ versionId: 'v1' })
    const key = ref('notebooks/a.ipynb')
    const notebook = store(ref('lab-data'), key)
    await notebook.load()

    notebook.setSource(notebook.cells.value[0].id, 'print(1)')
    key.value = 'notebooks/b.ipynb'
    notebook.flushCopy()
    await notebook.save()
    await vi.advanceTimersByTimeAsync(0)

    expect(readWorkingCopy(copyScope(), 'lab-data', 'notebooks/b.ipynb')).toBeNull()
    expect(s3.putTextObject).toHaveBeenCalledOnce()
    expect(s3.putTextObject.mock.calls[0].slice(1, 3)).toEqual(['notebooks/a.ipynb', expect.stringContaining('print(1)')])
    expect(notebook.notebook.value).toBeNull()
  })

  function storedAndCopy() {
    const stored = emptyNotebook({ version: 1, runtime: 'python-notebook', workspace_bucket: 'lab-data', group_id: 'group-1' })
    stored.cells[0].source = 'print(1)'
    s3.getObjectText.mockResolvedValue(serializeNotebook(stored))
    // The copy carries a stale group; the opened group must win over it too.
    const unsaved = emptyNotebook({ version: 1, runtime: 'python-notebook', workspace_bucket: 'lab-data', group_id: 'group-2' })
    unsaved.cells[0].source = 'print(99)'
    localStorage.setItem(
      workingCopyKey(copyScope(), 'lab-data', 'notebooks/counts.ipynb'),
      JSON.stringify({ text: serializeNotebook(unsaved), changed_at_ms: 5_000, base_etag: 'e1' }),
    )
  }

  it('applies and saves a working copy that began from the stored file', async () => {
    storedAndCopy()
    s3.headObject.mockResolvedValue({ etag: 'e1' })
    s3.putTextObject.mockResolvedValue({ versionId: 'v2' })
    const notebook = store()
    await notebook.load()
    expect(notebook.cells.value[0].source).toBe('print(99)')
    await vi.advanceTimersByTimeAsync(0)
    expect(s3.putTextObject).toHaveBeenCalledOnce()
    expect(s3.putTextObject.mock.calls[0][2]).toContain('print(99)')
    expect(s3.putTextObject.mock.calls[0][2]).toContain('"group_id": "group-1"')
    expect(notebook.meta.value?.group_id).toBe('group-1')
    expect(notebook.dirty.value).toBe(false)
    expect(readWorkingCopy(copyScope(), 'lab-data', 'notebooks/counts.ipynb')).toBeNull()
  })

  function notebookText(source: string) {
    const stored = emptyNotebook({ version: 1, runtime: 'python-notebook', workspace_bucket: 'lab-data', group_id: 'group-1' })
    stored.cells[0].source = source
    return serializeNotebook(stored)
  }

  it('does not save over a notebook that was saved elsewhere', async () => {
    const { held, write } = storage(notebookText('mine'))
    const notebook = store()
    await notebook.load()
    // Another tab saves in the meantime.
    write(notebookText('theirs'))
    notebook.setSource(notebook.cells.value[0].id, 'mine too')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(held.text).toContain('theirs')
    expect(notebook.saveError.value).toContain('was changed elsewhere')
    expect(notebook.dirty.value).toBe(true)
    // Neither a later edit nor leaving the page writes it.
    notebook.setSource(notebook.cells.value[0].id, 'still mine')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await notebook.flushSave()).toBe(false)
    expect(held.text).toContain('theirs')
    expect(notebook.saveError.value).toContain('was changed elsewhere')

    // The person decides to keep this one; from then on it saves by itself again.
    expect(await notebook.save(true)).toBe(true)
    expect(held.text).toContain('still mine')
    expect(notebook.conflict.value).toBe(false)
    expect(notebook.saveError.value).toBeNull()
    notebook.setSource(notebook.cells.value[0].id, 'more')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(held.text).toContain('more')
  })

  it('does not write an unsaved copy over a notebook that was saved elsewhere', async () => {
    const { held } = storage(notebookText('theirs'))
    writeWorkingCopy(copyScope(), 'lab-data', 'notebooks/counts.ipynb', notebookText('mine'), 5_000, 'e0')
    const notebook = store()
    await notebook.load()
    await vi.advanceTimersByTimeAsync(0)
    expect(notebook.cells.value[0].source).toBe('mine')
    expect(held.text).toContain('theirs')
    expect(notebook.saveError.value).toContain('was changed elsewhere')
    expect(readWorkingCopy(copyScope(), 'lab-data', 'notebooks/counts.ipynb')?.text).toContain('mine')
  })

  it('knows its own save again that arrived without an answer', async () => {
    const { held, write } = storage(notebookText('stored'))
    const notebook = store()
    await notebook.load()
    s3.putTextObject.mockImplementationOnce(async (_bucket: string, _key: string, text: string) => {
      write(text)
      throw new Error('offline')
    })
    notebook.setSource(notebook.cells.value[0].id, 'first')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(notebook.saveError.value).toBe('offline')
    notebook.setSource(notebook.cells.value[0].id, 'second')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(held.text).toContain('second')
    expect(notebook.dirty.value).toBe(false)
  })

  /** One notebook in a bucket that checks the condition of each write, as the node does. */
  function storage(text: string | null) {
    const held = { text, count: 1, at: Date.now() }
    const head = () => ({ etag: `e${held.count}`, versionId: `v${held.count}`, lastModified: new Date(held.at) })
    const write = (next: string) => {
      Object.assign(held, { text: next, count: held.count + 1, at: Date.now() })
      return head()
    }
    s3.headObject.mockImplementation(async () => held.text === null ? Promise.reject({ name: 'NotFound' }) : head())
    s3.getObjectText.mockImplementation(async () => held.text ?? Promise.reject({ name: 'NoSuchKey' }))
    s3.putTextObject.mockImplementation(async (...call: unknown[]) => {
      const refused = call[6] !== undefined && call[6] !== (held.text === null ? null : head().etag)
      if (refused) throw Object.assign(new Error('refused'), { $metadata: { httpStatusCode: 412 } })
      return write(call[2] as string)
    })
    return { held, write }
  }

  /** Every write takes a while to arrive. */
  function slowWrites() {
    const arrive = s3.putTextObject.getMockImplementation()!
    s3.putTextObject.mockImplementation(async (...call) => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      return arrive(...call)
    })
  }

  async function opened() {
    const notebook = store()
    await notebook.load()
    await vi.advanceTimersByTimeAsync(0)
    return { notebook, type: (source: string) => notebook.setSource(notebook.cells.value[0].id, source) }
  }

  it('keeps edits made without a network when somebody else saved after them', async () => {
    const { held, write } = storage(notebookText('stored'))
    const { type } = await opened()
    s3.putTextObject.mockRejectedValueOnce(new Error('offline'))
    type('mine')
    await vi.advanceTimersByTimeAsync(60_000)
    write(notebookText('theirs'))
    const { notebook } = await opened()
    expect(notebook.cells.value[0].source).toBe('mine')
    expect(notebook.saveError.value).toContain('was changed elsewhere')
    expect(held.text).toContain('theirs')
    expect(await notebook.save(true)).toBe(true)
    expect(held.text).toContain('mine')
  })

  it('asks before it saves a kept copy whose stored version was never known', async () => {
    const { held, write } = storage(notebookText('stored'))
    s3.headObject.mockRejectedValueOnce(new Error('no head'))
    const first = await opened()
    write(notebookText('theirs'))
    await vi.advanceTimersByTimeAsync(10)
    first.type('mine')
    first.notebook.flushCopy()
    const { notebook } = await opened()
    expect(held.text).toContain('theirs')
    expect(notebook.cells.value[0].source).toBe('mine')
    expect(notebook.saveError.value).toContain('was changed elsewhere')
  })

  it.each([['stored', notebookText('stored')], ['new', null]])('lets one of two saves at the same time through: %s notebook', async (_kind, text) => {
    const { held } = storage(text)
    const [one, two] = [await opened(), await opened()]
    // Both look before either write arrives.
    slowWrites()
    one.type('from one')
    two.type('from two')
    await vi.advanceTimersByTimeAsync(2_100)
    expect(held.text).toContain('from one')
    expect(one.notebook.dirty.value).toBe(false)
    expect(two.notebook.dirty.value).toBe(true)
    expect(two.notebook.saveError.value).toContain('was changed elsewhere')
  })

  it('knows its own save again that arrives while the notebook is opened anew', async () => {
    const { held } = storage(notebookText('stored'))
    const { notebook, type } = await opened()
    slowWrites()
    type('mine')
    await notebook.load()
    await vi.advanceTimersByTimeAsync(100)
    expect(notebook.cells.value[0].source).toBe('mine')
    expect(notebook.saveError.value).toBeNull()
    expect(notebook.dirty.value).toBe(false)
    expect(held.text).toContain('mine')
  })

  it('saves a linked notebook whose ETag cannot be a condition', async () => {
    const { held } = storage(notebookText('stored'))
    s3.headObject.mockResolvedValue({ etag: 'W/seen' })
    const { notebook, type } = await opened()
    type('mine')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(notebook.saveError.value).toBeNull()
    expect(held.text).toContain('mine')
  })

  it('keeps the edits of a tab in conflict while another tab goes on saving', async () => {
    storage(notebookText('stored'))
    const [one, two] = [await opened(), await opened()]
    for (const [tab, source] of [[two, 'from two'], [one, 'from one'], [two, 'two again']] as const) {
      tab.type(source)
      await vi.advanceTimersByTimeAsync(2_000)
    }
    expect(one.notebook.conflict.value).toBe(true)
    expect(two.notebook.dirty.value).toBe(false)
    const { notebook } = await opened()
    expect(notebook.cells.value[0].source).toBe('from one')
    expect(notebook.conflict.value).toBe(true)
  })

  it('goes on saving after a save that never arrived', async () => {
    const { held } = storage(notebookText('stored'))
    s3.headObject.mockRejectedValueOnce(new Error('no head'))
    const { notebook, type } = await opened()
    s3.putTextObject.mockRejectedValueOnce(new Error('offline'))
    type('first')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(notebook.saveError.value).toBe('offline')
    type('second')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(notebook.saveError.value).toBeNull()
    expect(held.text).toContain('second')
  })

  it('keeps the unsaved edits of notebooks of one name on two nodes apart', async () => {
    const { held } = storage(notebookText('stored'))
    const { notebook, type } = await opened()
    type('for this node')
    notebook.flushCopy()
    const on = async (node: string) => {
      const other = createNotebook(ref('lab-data'), ref('notebooks/counts.ipynb'), seed, ref(node))
      await other.load()
      return other
    }
    const far = await on('node-b')
    expect(far.cells.value[0].source).toBe('stored')
    expect(held.text).toContain('stored')
    far.setSource(far.cells.value[0].id, 'for the other node')
    far.flushCopy()
    expect((await on('node-b')).cells.value[0].source).toBe('for the other node')
    // Named or not, the connected node is the same place.
    expect((await on('node-a')).cells.value[0].source).toBe('for this node')
  })

  it.each([['stored', notebookText('stored'), 'e1'], ['new', null, null]])('goes on saving a kept copy whose first save never arrived: %s notebook', async (_kind, text, base) => {
    const { held } = storage(text)
    writeWorkingCopy(copyScope(), 'lab-data', 'notebooks/counts.ipynb', notebookText('mine'), 5_000, base)
    s3.putTextObject.mockRejectedValueOnce(new Error('offline'))
    const { notebook, type } = await opened()
    expect(notebook.saveError.value).toBe('offline')
    type('mine too')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(notebook.saveError.value).toBeNull()
    expect(held.text).toContain('mine too')
  })

  it('forgets the kept copy of a save that ends after the page was left', async () => {
    const { held, write } = storage(notebookText('stored'))
    const key = ref('notebooks/counts.ipynb')
    const notebook = store(ref('lab-data'), key)
    await notebook.load()
    slowWrites()
    notebook.setSource(notebook.cells.value[0].id, 'mine')
    key.value = 'notebooks/other.ipynb'
    await vi.advanceTimersByTimeAsync(100)
    expect(held.text).toContain('mine')
    write(notebookText('theirs'))
    const again = await opened()
    expect(again.notebook.cells.value[0].source).toBe('theirs')
    expect(again.notebook.conflict.value).toBe(false)
  })

  it('sends an edit made during a save also when the page is left before it ends', async () => {
    const { held } = storage(notebookText('stored'))
    const key = ref('notebooks/counts.ipynb')
    const notebook = store(ref('lab-data'), key)
    await notebook.load()
    slowWrites()
    notebook.setSource(notebook.cells.value[0].id, 'first')
    const saving = notebook.save()
    await vi.advanceTimersByTimeAsync(5)
    notebook.setSource(notebook.cells.value[0].id, 'second')
    key.value = 'notebooks/other.ipynb'
    await vi.advanceTimersByTimeAsync(100)
    await saving
    expect(held.text).toContain('second')
    const again = await opened()
    expect(again.notebook.cells.value[0].source).toBe('second')
    expect(again.notebook.conflict.value).toBe(false)
  })

  it('keeps an edit whose own save fails after the page was left on the version saved before it', async () => {
    const { held } = storage(notebookText('stored'))
    const key = ref('notebooks/counts.ipynb')
    const notebook = store(ref('lab-data'), key)
    await notebook.load()
    // The first save takes so long that the edit made during it is kept in the browser meanwhile.
    const put = s3.putTextObject.getMockImplementation()!
    s3.putTextObject.mockImplementationOnce(async (...input) => {
      await new Promise((resolve) => setTimeout(resolve, 1_800))
      return put(...input)
    }).mockRejectedValueOnce(new Error('offline'))
    notebook.setSource(notebook.cells.value[0].id, 'first')
    const saving = notebook.save()
    await vi.advanceTimersByTimeAsync(5)
    notebook.setSource(notebook.cells.value[0].id, 'second')
    await vi.advanceTimersByTimeAsync(1_200)
    key.value = 'notebooks/other.ipynb'
    await vi.advanceTimersByTimeAsync(1_000)
    await saving.catch(() => undefined)
    expect(held.text).toContain('first')
    const again = await opened()
    expect(again.notebook.cells.value[0].source).toBe('second')
    expect(again.notebook.conflict.value).toBe(false)
  })

  it('keeps the working copy when the stored version cannot be read', async () => {
    storedAndCopy()
    s3.headObject.mockRejectedValue(new Error('no head'))
    s3.putTextObject.mockResolvedValue({ versionId: 'v2' })
    const notebook = store()
    await notebook.load()
    expect(notebook.cells.value[0].source).toBe('print(99)')
  })

  it('saves two seconds after the last edit', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    s3.putTextObject.mockResolvedValue({ versionId: 'v1' })
    const notebook = store()
    await notebook.load()
    const cell = notebook.cells.value[0]
    notebook.setSource(cell.id, 'print(2)')
    await vi.advanceTimersByTimeAsync(1_999)
    notebook.setSource(cell.id, 'print(3)')
    await vi.advanceTimersByTimeAsync(1_999)
    expect(s3.putTextObject).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(s3.putTextObject).toHaveBeenCalledOnce()
    expect(s3.putTextObject.mock.calls[0][2]).toContain('print(3)')
    expect(notebook.dirty.value).toBe(false)
  })

  it('saves an edit made during a save right after it', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    let release = () => {}
    s3.putTextObject.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ versionId: 'v1', etag: 'e1' }) }))
    s3.putTextObject.mockResolvedValue({ versionId: 'v2', etag: 'e2' })
    const notebook = store()
    await notebook.load()
    const cell = notebook.cells.value[0]
    notebook.setSource(cell.id, 'print(2)')
    const saved = notebook.save()
    await vi.advanceTimersByTimeAsync(0)
    notebook.setSource(cell.id, 'print(3)')
    notebook.flushCopy()
    release()
    await saved
    expect(notebook.dirty.value).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(readWorkingCopy(copyScope(), 'lab-data', 'notebooks/counts.ipynb')?.base_etag).toBe('e1')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(s3.putTextObject).toHaveBeenCalledTimes(2)
    expect(notebook.dirty.value).toBe(false)
  })

  it('retries a failed save once the notebook is quiet', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    s3.putTextObject.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ versionId: 'v1' })
    const notebook = store()
    await notebook.load()
    notebook.setSource(notebook.cells.value[0].id, 'print(2)')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(notebook.saveError.value).toBe('offline')
    expect(notebook.dirty.value).toBe(true)
    await notebook.autosave()
    expect(s3.putTextObject).toHaveBeenCalledTimes(2)
    expect(notebook.saveError.value).toBeNull()
    expect(notebook.dirty.value).toBe(false)
  })

  it('flushes waiting edits on demand', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    s3.putTextObject.mockResolvedValue({ versionId: 'v1' })
    const notebook = store()
    await notebook.load()
    expect(await notebook.flushSave()).toBe(true)
    expect(s3.putTextObject).not.toHaveBeenCalled()
    notebook.setSource(notebook.cells.value[0].id, 'print(2)')
    expect(await notebook.flushSave()).toBe(true)
    expect(s3.putTextObject).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(s3.putTextObject).toHaveBeenCalledOnce()
  })

  it('adds, moves and removes cells', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    const notebook = store()
    await notebook.load()
    const first = notebook.cells.value[0]
    const second = notebook.addCell('markdown', undefined, '# Title')
    expect(notebook.cells.value.map((cell) => cell.id)).toEqual([first.id, second.id])

    notebook.moveCell(second.id, -1)
    expect(notebook.cells.value.map((cell) => cell.id)).toEqual([second.id, first.id])

    notebook.removeCell(second.id)
    expect(notebook.cells.value.map((cell) => cell.id)).toEqual([first.id])

    // The last cell removed leaves one empty code cell behind.
    notebook.removeCell(first.id)
    expect(notebook.cells.value).toHaveLength(1)
    expect(notebook.cells.value[0].cell_type).toBe('code')
  })

  it('converts cell types while preserving text and unrelated metadata', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    const notebook = store()
    await notebook.load()
    const cell = notebook.cells.value[0]
    notebook.setSource(cell.id, 'echo hello')
    cell.metadata = { custom: true, aruna: { job_id: 'retained-job' } }
    notebook.appendOutput(cell.id, { output_type: 'stream', name: 'stdout', text: 'old' })
    notebook.setCellType(cell.id, 'bash')
    expect(cell.source).toBe('%%bash\necho hello')
    expect(cell.outputs).toEqual([])
    notebook.setCellType(cell.id, 'markdown')
    expect(cell.cell_type).toBe('markdown')
    expect(cell.source).toBe('echo hello')
    expect(cell.metadata).toEqual({ custom: true, aruna: { job_id: 'retained-job' } })
    notebook.setCellType(cell.id, 'pipeline')
    expect(cell.cell_type).toBe('markdown')
    notebook.setSource(cell.id, '')
    notebook.setCellType(cell.id, 'pipeline')
    expect(cell.metadata.aruna).toEqual({ job_id: 'retained-job', kind: 'pipeline' })
    notebook.setCellType(cell.id, 'code')
    expect(cell.metadata.aruna).toEqual({ job_id: 'retained-job' })
    expect(notebook.dirty.value).toBe(true)
  })

  it('embeds PNG attachments without replacing existing images', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    const notebook = store()
    await notebook.load()
    const cell = notebook.addCell('markdown', undefined, '# Images')
    notebook.addAttachment(cell.id, 'plot.png', 'first')
    notebook.addAttachment(cell.id, 'plot.png', 'second')
    expect(cell.attachments?.['plot.png']).toEqual({ 'image/png': 'first' })
    expect(Object.values(cell.attachments!)).toContainEqual({ 'image/png': 'second' })
    expect(cell.source).toContain('attachment:plot.png')
    expect(notebook.dirty.value).toBe(true)
  })

  it.each([false, true])('captures fixed notebook bytes and refuses a changed document: changed=%s', async (changed) => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    const notebook = store()
    await notebook.load()
    const cell = notebook.cells.value[0]
    notebook.setSource(cell.id, 'print(42)')
    notebook.appendOutput(cell.id, { output_type: 'stream', name: 'stdout', text: '42' })
    let upload = () => {}
    let release = () => {}
    const entered = new Promise<void>((resolve) => { upload = resolve })
    // Only the snapshot upload is held; a save on the way out goes through.
    s3.putTextObject.mockImplementationOnce(async () => { upload(); await new Promise<void>((resolve) => { release = resolve }); return { versionId: 'frozen-version' } })
    const result = notebook.capture()
    const outcome = result.then((id) => id, (error: Error) => error.message)
    await entered
    if (changed) currentUser.value = { id: 'other-user' }
    else notebook.setSource(cell.id, 'newer draft')
    release()
    if (changed) {
      expect(await outcome).toContain('changed during capture')
      expect(metadata.create).not.toHaveBeenCalled()
    } else {
      expect(await outcome).toBe('snapshot-dataset')
      expect(s3.putTextObject.mock.calls[0][2]).toContain('print(42)')
      expect(s3.putTextObject.mock.calls[0][2]).not.toContain('newer draft')
      expect(cell.source).toBe('newer draft')
      const input = metadata.create.mock.calls[0][0]
      expect(input).toMatchObject({ group_id: 'group-1', public: false })
      const file = input.rocrate['@graph'].find((entity: Record<string, unknown>) => entity['@type'] === 'File')
      expect(file.contentUrl).toContain('?versionId=frozen-version')
      expect(file['@id']).toMatch(/^https:\/\/w3id.org\/aruna\/data\/[0-9a-f]{64}$/)
    }
  })

  it('does not create a run-crate without a pinned snapshot version', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    s3.putTextObject.mockResolvedValue({ versionId: null })
    const notebook = store()
    await notebook.load()
    await expect(notebook.capture()).rejects.toThrow('without a version')
    expect(metadata.create).not.toHaveBeenCalled()
  })

  it('records what a cell run reported', async () => {
    s3.getObjectText.mockRejectedValue({ name: 'NoSuchKey' })
    const notebook = store()
    await notebook.load()
    const cell = notebook.cells.value[0]
    notebook.appendOutput(cell.id, { output_type: 'stream', name: 'stdout', text: 'hi\n' })
    notebook.noteCellRun(cell.id, { execution_count: 3, started_at_ms: 10, job_id: '01JOB' })
    expect(cell.outputs).toHaveLength(1)
    expect(cell.execution_count).toBe(3)
    expect(cell.metadata.aruna).toMatchObject({ job_id: '01JOB', started_at_ms: 10 })

    notebook.clearOutputs(cell.id)
    expect(cell.outputs).toHaveLength(0)
    expect(cell.execution_count).toBeNull()
  })
})
