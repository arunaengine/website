import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  fetchUrlText: vi.fn(),
}))

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiRequest: mocks.apiRequest,
}))
vi.mock('../useS3', () => ({ fetchUrlText: mocks.fetchUrlText }))
vi.mock('@/lib/profiles/rocrate', () => ({
  resolveProfileArtifacts: async (rocrate: unknown, fetchText: (url: string) => Promise<string>) => {
    await fetchText('https://node-2.example/profiles/lab/shapes.ttl')
    return rocrate
  },
  parseProfileCrateForControls: async () => ({ name: 'Lab', entityRules: [], datasetPropertyRules: [] }),
}))

const { loadProfileCrate, loadRoCrate } = await import('./crates')
const { crateRevisions } = await import('./state')

beforeEach(() => {
  mocks.apiRequest.mockReset().mockResolvedValue({ rocrate: { '@graph': [] } })
  mocks.fetchUrlText.mockReset().mockResolvedValue('shapes')
})

describe('loadProfileCrate', () => {
  it('reads the artifacts of a group profile with its owning group', async () => {
    await loadProfileCrate('doc-group', { groupId: 'group-a' })

    expect(mocks.fetchUrlText).toHaveBeenCalledWith('https://node-2.example/profiles/lab/shapes.ttl', { groupId: 'group-a' })
  })

  it('leaves the group to the reader when the profile names none', async () => {
    await loadProfileCrate('doc-public')

    expect(mocks.fetchUrlText).toHaveBeenCalledWith('https://node-2.example/profiles/lab/shapes.ttl', {})
  })

  it('hands over the revision of the crate a forced load reads', async () => {
    await loadProfileCrate('doc-edited')
    mocks.apiRequest.mockResolvedValue({ rocrate: { '@graph': [] }, revision: 'revision-2' })
    const onRevision = vi.fn()
    await loadProfileCrate('doc-edited', { force: true, onRevision })

    expect(onRevision).toHaveBeenCalledExactlyOnceWith('revision-2')
  })
})

describe('loadRoCrate', () => {
  it('keeps the revision of the crate it caches', async () => {
    mocks.apiRequest.mockResolvedValueOnce({ rocrate: { '@graph': [] }, revision: 'first' }).mockResolvedValueOnce({ rocrate: { '@graph': [] }, revision: 'second' })
    await loadRoCrate('doc-revised')
    expect(crateRevisions.get('doc-revised')).toBe('first')
    await loadRoCrate('doc-revised', { force: true })
    expect(crateRevisions.get('doc-revised')).toBe('second')
  })
})
