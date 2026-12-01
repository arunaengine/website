import { effectScope, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ sessionEpoch: { value: 1 }, nodeClientReady: vi.fn() }))
const exportTableFile = vi.hoisted(() => vi.fn())
const saveBlob = vi.hoisted(() => vi.fn())
vi.mock('@/composables/aruna/state', async () => {
  const { ref: vueRef } = await import('vue')
  const epoch = vueRef(1)
  state.sessionEpoch = epoch
  return { sessionEpoch: epoch, nodeClientReady: state.nodeClientReady }
})
vi.mock('@/composables/useKeyedRead', () => ({ saveBlob }))
vi.mock('@/lib/api/tables', () => ({ exportTableFile }))

const { useTableDownload } = await import('./useTableDownload')
const { ApiError } = await import('@/lib/api/client')

const table = { namespace: 'lab', table: 'samples' }
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function mount() {
  const bucket = ref('lake')
  const nodeId = ref<string | null>('node-2')
  const scope = effectScope()
  const download = scope.run(() => useTableDownload(bucket, nodeId))!
  return { bucket, download }
}

describe('table download', () => {
  beforeEach(() => {
    state.nodeClientReady.mockReset().mockResolvedValue({ baseUrl: 'https://node-2.test/api/v1' })
    exportTableFile.mockReset()
    saveBlob.mockReset()
  })

  it('saves a pinned snapshot of the table under the name the node gives', async () => {
    const blob = new Blob(['id\n'])
    exportTableFile.mockResolvedValueOnce({ blob, filename: 'lab_samples.csv', contentType: 'text/csv' })
    const { download } = mount()

    await download.download(table, 'csv', { snapshotId: '3051729675574597004' })

    expect(state.nodeClientReady).toHaveBeenCalledWith('node-2')
    expect(exportTableFile).toHaveBeenCalledWith('lake', 'lab', 'samples', { format: 'csv', snapshotId: '3051729675574597004' }, { baseUrl: 'https://node-2.test/api/v1' })
    expect(saveBlob).toHaveBeenCalledWith(blob, 'lab_samples.csv')
    expect(download.downloading.value).toBeNull()
  })

  it('names the way to a larger table when the node refuses the file as too large', async () => {
    exportTableFile.mockRejectedValueOnce(new ApiError(413, 'payload too large'))
    const { download } = mount()

    await download.download(table, 'parquet')

    expect(download.error.value).toContain('larger than 32 MiB')
    expect(download.error.value).toContain('store the result as a file')
    expect(saveBlob).not.toHaveBeenCalled()
  })

  it('saves no file that arrives after another bucket opened', async () => {
    let answer: (value: unknown) => void = () => {}
    exportTableFile.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { bucket, download } = mount()

    const pending = download.download(table, 'csv')
    await settle()
    bucket.value = 'other'
    await settle()
    answer({ blob: new Blob([]), filename: 'lab_samples.csv', contentType: 'text/csv' })
    await pending

    expect(saveBlob).not.toHaveBeenCalled()
    expect(download.downloading.value).toBeNull()
  })
})
