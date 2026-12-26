import { effectScope, ref } from 'vue'
import { expect, it, vi } from 'vitest'

const ownIri = 'https://w3id.org/aruna/profile/doc-b'
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { id: 'dataset-1' } }) }))
vi.mock('@/composables/useDeviceSync', () => ({ useOfflineDoc: () => ({}) }))
vi.mock('@/composables/useRepository', () => ({ useGroupRights: () => ({ canWriteMeta: ref(false), writesDocument: () => false }) }))
vi.mock('@/composables/useAruna', () => ({
  useAruna: () => ({
    metadata: ref([{ ulid: 'dataset-1', profileId: 'genomics', conformsToIds: [ownIri], roCrate: {} }]),
    profiles: ref(['doc-a', 'doc-b'].map((documentId) => ({ id: 'genomics', documentId, name: `Rules of ${documentId}`, entityRules: [] }))),
    bootstrapped: ref(false),
    loadRoCrate: vi.fn(async () => ({})),
    fullCrates: ref({}),
    cratePending: ref({}),
  }),
}))

import { useDatasetView } from './useDatasetView'

it('reads the declared profile when groups share its path name', () => {
  const scope = effectScope()
  const view = scope.run(() => useDatasetView())!
  expect(view.currentProfile.value?.documentId).toBe('doc-b')
  scope.stop()
})
