import { computed, effectScope, nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/composables/useGroupSelection', () => ({ activeGroupId: { value: '' } }))

import { createCustomRun } from './useCustomRun'

const bakta = { bucket: 'bakta-db', title: 'Bakta database', target: { kind: 'ordinary', node_id: 'node-1', bucket: 'bakta-db' } }

function setup(state: string, rows: unknown[] = [bakta]) {
  const databases = { rows: ref(rows), state: ref(state), ensure: vi.fn() }
  const scope = effectScope()
  const store = scope.run(() =>
    createCustomRun({
      runTarget: { local: computed(() => true), available: computed(() => true), target: ref('local'), compute: ref(null) } as never,
      s3: { activeContext: ref(null), hasActiveKey: ref(false), endpoint: ref(null), ensureSession: async () => {} } as never,
      myGroups: ref([]) as never,
      currentUser: ref({ id: 'user-1' }) as never,
      searchBuckets: (async () => ({ hits: [], nodes_failed: 0, next_cursor: null })) as never,
      isTarget: () => true,
      isLocalNode: (id) => id === 'node-1',
      nodes: computed(() => []),
      getTask: (async () => ({})) as never,
      dataView: ref('tree') as never,
      realmName: computed(() => 'Realm'),
      databases: databases as never,
    }),
  )!
  return { store, scope, databases }
}

const texts = (store: ReturnType<typeof setup>['store']) => store.problems.value.map((problem) => problem.text)

describe('inputs the command reads', () => {
  it('blocks the run while a /work/in path of the command has no input', () => {
    const { store, scope } = setup('ready', [])
    store.applyTemplate('bakta')

    expect(texts(store)).toContain('Add an input for /work/in/db/')
    expect(texts(store)).toContain('Add an input for /work/in/genome.fna.gz')
    expect(store.canRun.value).toBe(false)

    store.addInputEntry({ kind: 'file', url: 's3://lab/genome.fna.gz', path: '/work/in/genome.fna.gz', name: 'genome.fna.gz' })
    expect(texts(store)).not.toContain('Add an input for /work/in/genome.fna.gz')
    scope.stop()
  })
})

describe('the Bakta template', () => {
  it('binds the Bakta database of this node at once when the databases are read', () => {
    const { store, scope } = setup('ready')
    store.applyTemplate('bakta')

    expect(store.inputs.value).toEqual([
      { kind: 'folder', bucket: 'bakta-db', prefix: '', name: 'bakta-db', basePath: '/work/in/db/', files: [], directory: true },
    ])
    expect(texts(store)).not.toContain('Add an input for /work/in/db/')
    scope.stop()
  })

  it('binds the database once a later read lands, and keeps a removal of the user', async () => {
    const { store, scope, databases } = setup('loading')
    store.applyTemplate('bakta')
    expect(store.inputs.value).toEqual([])

    databases.state.value = 'ready'
    await nextTick()
    expect(store.inputs.value.map((entry) => (entry.kind === 'folder' ? entry.basePath : entry.path))).toEqual(['/work/in/db/'])

    store.removeInputEntry(0)
    databases.state.value = 'loading'
    await nextTick()
    databases.state.value = 'ready'
    await nextTick()
    expect(store.inputs.value).toEqual([])
    scope.stop()
  })

  it('keeps an input the user picked before the databases were read', async () => {
    const { store, scope, databases } = setup('loading')
    store.applyTemplate('bakta')
    store.addInputEntry({ kind: 'folder', bucket: 'mine', prefix: 'db/', name: 'db', basePath: '/work/in/db/', files: [], directory: true })

    databases.state.value = 'ready'
    await nextTick()
    expect(store.inputs.value.map((entry) => entry.kind === 'folder' && entry.bucket)).toEqual(['mine'])
    scope.stop()
  })

  it('picks no database of another node and none of two candidates', () => {
    const remote = { ...bakta, target: { kind: 'ordinary', node_id: 'node-2', bucket: 'bakta-db' } }
    const away = setup('ready', [remote])
    away.store.applyTemplate('bakta')
    expect(away.store.inputs.value).toEqual([])
    away.scope.stop()

    const two = setup('ready', [bakta, { ...bakta, bucket: 'bakta-light', target: { ...bakta.target, bucket: 'bakta-light' } }])
    two.store.applyTemplate('bakta')
    expect(two.store.inputs.value).toEqual([])
    two.scope.stop()
  })
})

describe('remembered inputs', () => {
  it('fills a missing input of a later run of the same group, once', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    })
    const state = await import('@/composables/aruna/state')
    state.userInfo.value = { user: { user_id: 'lena', name: 'Lena', attributes: {} }, preferences: {} } as never
    const genome = { kind: 'file', url: 's3://lab/genome.fna.gz', path: '/work/in/genome.fna.gz', name: 'genome.fna.gz' } as const

    const first = setup('ready', [])
    first.store.groupId.value = 'g1'
    first.store.applyTemplate('bakta')
    first.store.addInputEntry(genome)
    first.store.saveInputDefaults()
    expect(storage.size).toBe(0)
    first.store.rememberInputs.value = true
    first.store.saveInputDefaults()
    first.scope.stop()

    const second = setup('ready', [])
    second.store.applyTemplate('bakta')
    second.store.groupId.value = 'g1'
    await nextTick()
    expect(second.store.inputs.value).toEqual([genome])
    second.store.removeInputEntry(0)
    await nextTick()
    expect(second.store.inputs.value).toEqual([])
    second.scope.stop()

    const other = setup('ready', [])
    other.store.applyTemplate('bakta')
    other.store.groupId.value = 'g2'
    await nextTick()
    expect(other.store.inputs.value).toEqual([])
    other.scope.stop()
    state.userInfo.value = null
    vi.unstubAllGlobals()
  })
})
