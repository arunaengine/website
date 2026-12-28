import { expect, it, vi } from 'vitest'

const putTextObject = vi.hoisted(() => vi.fn())
vi.mock('./s3/objects', () => ({ headObject: vi.fn(), putTextObject }))
vi.mock('./s3/session', () => ({ referenceForNode: async () => undefined }))
vi.mock('./groupBuckets', () => ({ bucketNode: vi.fn() }))
vi.mock('./useGroupSelection', () => ({ activeGroupId: { value: 'g1' } }))
vi.mock('./useNotebook', () => ({ missingObject: () => true, NOTEBOOK_CONTENT_TYPE: 'application/x-ipynb+json' }))
vi.mock('./usePortalEvents', () => ({ emitPortalEvent: vi.fn() }))
vi.mock('./usePortalFeatures', () => ({ usePortalFeatures: () => ({ shown: () => true }) }))
vi.mock('@/components/workbench/selection', () => ({ useDeskSelection: () => ({ files: { value: [] } }) }))

const { notebookHost } = await import('./notebookHost')

it('writes a new notebook only where the name is still free', async () => {
  await notebookHost().write('lab', 'notebooks/counts.ipynb', '{}', null)
  // The last value is the version it replaces; null asks the node for a free name.
  expect(putTextObject.mock.calls[0][6]).toBeNull()
})
