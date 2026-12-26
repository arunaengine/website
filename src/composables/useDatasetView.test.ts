import { effectScope, ref, watch } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PROCESS_RUN_PROFILE_URI } from '@/lib/profiles/builtinProfiles'

const apiRequest = vi.hoisted(() => vi.fn())
const poll = vi.hoisted(() => ({ run: () => {} }))
vi.mock('@vueuse/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useIntervalFn: (run: () => void) => void (poll.run = run),
}))
vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api')>()), apiRequest }))
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { id: 'd1' }, query: {} }) }))
vi.mock('@/composables/useDeviceSync', () => ({ useOfflineDoc: () => ({}) }))
vi.mock('@/composables/useRepository', () => ({ useGroupRights: () => ({ canWriteMeta: ref(false), writesDocument: (...document: string[]) => document.join() === 'g1,datasets/soil/a,d1' }) }))

const { fullCrates } = await import('@/composables/aruna/state')
const { useDatasetView } = await import('./useDatasetView')

const crate = (name: string) => ({ '@graph': [{ '@id': './', '@type': 'Dataset', name }] })
const run = (actionStatus: string) => ({
  '@graph': [
    { '@id': 'ro-crate-metadata.json', about: { '@id': './' } },
    { '@id': './', '@type': 'Dataset', conformsTo: { '@id': PROCESS_RUN_PROFILE_URI }, mentions: { '@id': '#run-1' } },
    { '@id': '#run-1', '@type': 'CreateAction', actionStatus },
  ],
})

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

    expect(apiRequest).toHaveBeenCalledExactlyOnceWith('/metadata/d1/rocrate', expect.objectContaining({ query: { view: 'full' } }), expect.anything())
    expect(view.currentCrate.value).toEqual(crate('Merged'))
    scope.stop()
  })

  it('offers changes to a reader who may write this dataset only', () => {
    const scope = effectScope()
    const view = scope.run(() => useDatasetView())!
    const summary = { document_id: 'd1', group_id: 'g1', graph_iri: '', public: false, replicas: 1, created_at: '', updated_at: '' }
    view.fetchedSummary.value = { ...summary, document_path: 'datasets/soil/a' }
    expect(view.canWrite.value).toBe(true)
    view.fetchedSummary.value = { ...summary, document_path: 'datasets/air/a' }
    expect(view.canWrite.value).toBe(false)
    scope.stop()
  })

  it('reads a running run again and changes the page only when its record changed', async () => {
    fullCrates.value = { d1: run('ActiveActionStatus') }
    apiRequest.mockResolvedValueOnce({ rocrate: run('ActiveActionStatus') }).mockResolvedValueOnce({ rocrate: run('CompletedActionStatus') })
    const scope = effectScope()
    const view = scope.run(() => useDatasetView())!
    const changed = vi.fn()
    scope.run(() => watch(view.currentCrate, changed, { flush: 'sync' }))

    poll.run()
    expect(apiRequest).toHaveBeenCalledTimes(1)
    poll.run()
    await vi.waitFor(() => expect(view.runProvenance.value?.actionStatus).toBe('CompletedActionStatus'))
    expect(changed).toHaveBeenCalledTimes(1)

    poll.run()
    expect(apiRequest).toHaveBeenCalledTimes(2)
    scope.stop()
  })
})
