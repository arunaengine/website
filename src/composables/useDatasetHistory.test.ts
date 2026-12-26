import { effectScope, nextTick, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatasetBranch, DatasetVersion } from '@/lib/api'

const sessionEpoch = ref(0)
const datasetChanges = ref<string[]>([])
const route = reactive({ query: {} as Record<string, string> })
const listBranches = vi.fn()
const listTags = vi.fn()
const listConflicts = vi.fn()
const listVersions = vi.fn()
const showVersion = vi.fn()
const resolveUsers = vi.fn()

vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ replace: ({ query }: { query: Record<string, string> }) => (route.query = query) }),
}))
vi.mock('@/composables/useAruna', () => ({
  useAruna: () => ({ apiBaseUrl: ref('https://api.test'), authToken: ref('bearer'), sessionEpoch, datasetChanges }),
}))
vi.mock('@/composables/useUserDirectory', () => ({
  useUserDirectory: () => ({ resolveUsers, cachedUser: (id: string) => (id === 'u1' ? { user_id: 'u1', name: 'Ada Lovelace' } : null) }),
}))
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  listBranches,
  listTags,
  listConflicts,
  listVersions,
  showVersion,
}))

const { ApiError } = await import('@/lib/api')
const { useDatasetHistory } = await import('./useDatasetHistory')

function version(id: string, userId: string | null = null): DatasetVersion {
  return {
    version: id.padEnd(40, '0'),
    parents: [],
    created_at: '2026-09-25T10:00:00Z',
    author: { name: 'Aruna', email: 'git@aruna.local', user_id: userId },
    message: id,
    signed: false,
    branches: [],
    tags: [],
  }
}

function branch(name: string, protectedBranch: boolean): DatasetBranch {
  return { name, protected: protectedBranch, version: name, head: version(name) }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

async function settle() {
  for (let round = 0; round < 5; round += 1) await nextTick()
}

function start(documentId = ref('d1'), active = () => true) {
  const scope = effectScope()
  const history = scope.run(() => useDatasetHistory(documentId, () => true, active))!
  return { history, documentId }
}

beforeEach(() => {
  sessionEpoch.value = 0
  route.query = {}
  for (const mock of [listBranches, listTags, listConflicts, listVersions, showVersion, resolveUsers]) mock.mockReset()
  listBranches.mockResolvedValue([branch('main', true), branch('draft/a', false), branch('aruna', true)])
  listTags.mockResolvedValue([])
  listConflicts.mockResolvedValue([])
  resolveUsers.mockResolvedValue([])
})

describe('useDatasetHistory', () => {
  it('lists main in full and a draft without what main shares', async () => {
    listVersions.mockResolvedValue({ versions: [version('a')], next_cursor: null })
    const { history } = start()
    await settle()
    expect(listVersions).toHaveBeenLastCalledWith('d1', { branch: 'main', since: undefined, limit: 50 }, expect.anything())
    history.branch.value = 'draft/a'
    await settle()
    expect(listVersions).toHaveBeenLastCalledWith('d1', { branch: 'draft/a', since: 'main', limit: 50 }, expect.anything())
  })

  it('drops a version page that answers for the previous document', async () => {
    const late = deferred<{ versions: DatasetVersion[] }>()
    listVersions.mockReturnValueOnce(late.promise).mockResolvedValue({ versions: [version('b')] })
    const { history, documentId } = start()
    await settle()
    documentId.value = 'd2'
    await settle()
    late.resolve({ versions: [version('a')] })
    await settle()
    expect(history.versions.value?.map((entry) => entry.message)).toEqual(['b'])
  })

  it('reads the versions again after a write, also one made while the tab was closed', async () => {
    const tab = ref(true)
    listVersions.mockResolvedValueOnce({ versions: [version('a')], next_cursor: null })
    const { history } = start(ref('written'), () => tab.value)
    await settle()
    listVersions.mockResolvedValueOnce({ versions: [version('b'), version('a')], next_cursor: null })
    datasetChanges.value = [...datasetChanges.value, 'other', 'written']
    await settle()
    expect(history.versions.value).toHaveLength(2)

    tab.value = false
    await settle()
    datasetChanges.value = [...datasetChanges.value, 'written']
    await settle()
    expect(listVersions).toHaveBeenCalledTimes(2)
    listVersions.mockResolvedValueOnce({ versions: [version('c'), version('b'), version('a')], next_cursor: null })
    tab.value = true
    await settle()
    expect(history.versions.value).toHaveLength(3)

    datasetChanges.value = [...datasetChanges.value, 'other']
    await settle()
    expect(listVersions).toHaveBeenCalledTimes(3)
  })

  it('keeps versions while refreshing', async () => {
    listVersions.mockResolvedValueOnce({ versions: [version('a')], next_cursor: null })
    const { history } = start()
    await settle()
    listVersions.mockReturnValue(new Promise(() => undefined))
    void history.refresh()
    await settle()
    expect(listVersions).toHaveBeenCalledTimes(2)
    expect(history.state.value).toBe('ready')
    expect(history.versions.value?.map((entry) => entry.message)).toEqual(['a'])
  })

  it('resolves node-made authors once per page', async () => {
    listVersions.mockResolvedValue({ versions: [version('a', 'u1'), version('b', 'u1'), version('c')] })
    const { history } = start()
    await settle()
    expect(resolveUsers).toHaveBeenCalledTimes(1)
    expect(resolveUsers).toHaveBeenCalledWith(['u1', 'u1'])
    expect(history.versions.value?.map(history.author)).toEqual(['Ada Lovelace', 'Ada Lovelace', 'Aruna'])
  })

  it('tells an older node apart from a dataset without versions', async () => {
    listBranches.mockRejectedValueOnce(new ApiError(404, 'Not Found'))
    const older = start()
    await settle()
    expect(older.history.supported.value).toBe(false)

    listVersions.mockRejectedValue(new ApiError(404, 'no versions', 'branch_missing'))
    const fresh = start(ref('d3'))
    await settle()
    expect(fresh.history.supported.value).toBe(true)
    expect(fresh.history.state.value).toBe('missing')
  })

  it('falls back to main when the branch in the url is gone', async () => {
    route.query = { branch: 'draft/old' }
    listVersions.mockResolvedValue({ versions: [] })
    const { history } = start()
    await settle()
    expect(history.branch.value).toBe('main')
  })

  it('lists the aruna branch last and hides its conflicts', async () => {
    listVersions.mockResolvedValue({ versions: [] })
    listConflicts.mockResolvedValue([
      { id: 'c1', branch: 'aruna', tag: null, version: version('x') },
      { id: 'c2', branch: 'main', tag: null, version: version('y') },
    ])
    const { history } = start()
    await settle()
    expect(history.branches.value?.map((entry) => entry.name)).toEqual(['main', 'draft/a', 'aruna'])
    expect(history.conflicts.value.map((conflict) => conflict.id)).toEqual(['c2'])
  })

  it('shows the one version of a tag', async () => {
    route.query = { branch: 'tag:v1.0' }
    listTags.mockResolvedValue([{ name: 'v1.0', version: 'a' }])
    showVersion.mockResolvedValue({ ...version('a'), files: [] })
    const { history } = start()
    await settle()
    expect(showVersion).toHaveBeenCalledWith('d1', 'v1.0', expect.anything())
    expect(listVersions).not.toHaveBeenCalled()
    expect(history.tagName.value).toBe('v1.0')
    expect(history.versions.value?.map((entry) => entry.message)).toEqual(['a'])

    listTags.mockResolvedValue([])
    await history.refresh()
    await settle()
    expect(history.branch.value).toBe('main')
  })
  it('loads nothing until the history tab opens', async () => {
    listVersions.mockResolvedValue({ versions: [version('a')], next_cursor: null })
    const open = ref(false)
    const scope = effectScope()
    const history = scope.run(() => useDatasetHistory(ref('d1'), () => true, () => open.value))!
    await settle()
    expect(listBranches).not.toHaveBeenCalled()
    expect(listVersions).not.toHaveBeenCalled()
    expect(listConflicts).toHaveBeenCalledTimes(1)

    open.value = true
    await settle()
    expect(listBranches).toHaveBeenCalledTimes(1)
    expect(history.versions.value).not.toBeNull()
    scope.stop()
  })
})
