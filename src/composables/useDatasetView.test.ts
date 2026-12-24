import { effectScope, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiRequest = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api')>()), apiRequest }))
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { id: 'd1' }, query: {} }) }))
vi.mock('@/composables/useDeviceSync', () => ({ useOfflineDoc: () => ({}) }))
vi.mock('@/composables/useRepository', () => ({ useGroupRights: () => ({ canWriteMeta: ref(true) }) }))

const { fullCrates } = await import('@/composables/aruna/state')
const { useDatasetView } = await import('./useDatasetView')

const crate = (name: string) => ({ '@graph': [{ '@id': './', '@type': 'Dataset', name }] })

beforeEach(() => {
  apiRequest.mockReset().mockResolvedValue({ rocrate: crate('Merged') })
  fullCrates.value = { d1: crate('Before the merge') }
})

describe('useDatasetView', () => {
  it('reads the dataset again and keeps the old copy on screen until the answer', async () => {
    const scope = effectScope()
    const view = scope.run(() => useDatasetView())!

    const read = view.fetchCrate('d1')
    expect(view.currentCrate.value).toEqual(crate('Before the merge'))
    await read

    expect(apiRequest).toHaveBeenCalledExactlyOnceWith('/metadata/d1/rocrate', { query: { view: 'full' } }, expect.anything())
    expect(view.currentCrate.value).toEqual(crate('Merged'))
    scope.stop()
  })
})
