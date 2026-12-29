import { computed, effectScope, nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

const header = vi.hoisted(() => ({ id: { value: '' } }))
vi.mock('@/composables/useGroupSelection', () => ({ activeGroupId: header.id }))

import { inlineDependencies } from '@/lib/quickDependencies'
import { TES_NETWORK_TAG, runtimeById } from '@/lib/quickRuntimes'
import { createCustomRun } from './useCustomRun'

const node = (nodeId: string, kind: string, executorKinds: string[]) =>
  ({ nodeId, kind, label: nodeId, executorKinds, info: { labels: {} } }) as never

describe('run placement nodes', () => {
  it('matches no device for a realm run and offers none of its executors', () => {
    const scope = effectScope()
    const store = scope.run(() =>
      createCustomRun({
        runTarget: { local: computed(() => false), available: computed(() => true), target: ref('realm') } as never,
        s3: { activeContext: ref(null), hasActiveKey: ref(false), endpoint: ref(null) } as never,
        myGroups: ref([]) as never,
        currentUser: ref(null) as never,
        searchBuckets: (async () => ({ hits: [], nodes_failed: 0 })) as never,
        isTarget: () => true,
        isLocalNode: () => false,
        nodes: computed(() => [node('node-2', 'server', ['kubernetes']), node('laptop', 'user', ['docker'])]),
        getTask: (async () => ({})) as never,
        dataView: ref('tree') as never,
        realmName: computed(() => 'Realm'),
      }),
    )!

    expect(store.nodeMatches.value.matches.map((entry) => entry.nodeId)).toEqual(['node-2'])
    expect(store.nodeMatches.value.total).toBe(1)
    expect(store.executorKindOptions.value.map((option) => option.value)).toEqual(['kubernetes'])
    scope.stop()
  })
})

describe('run buckets', () => {
  it('lists the group buckets of every node but devices, and reads a picked script from its node', async () => {
    const searchBuckets = vi.fn(async () => ({
      hits: [
        { bucket: 'demo', node_id: 'node-2', group_id: 'g1' },
        { bucket: 'shared', node_id: 'node-2', group_id: 'g1' },
        { bucket: 'shared', node_id: 'node-1', group_id: 'g1' },
        { bucket: 'laptop-files', node_id: 'laptop', group_id: 'g1' },
        { bucket: 'other', node_id: 'node-1', group_id: 'g2' },
      ],
      nodes_failed: 0,
      next_cursor: null,
    }))
    const getObjectText = vi.fn(async () => 'print(1)')
    const ensureSession = vi.fn(async () => {})
    const hasActiveKey = ref(false)
    const scope = effectScope()
    const store = scope.run(() =>
      createCustomRun({
        runTarget: { local: computed(() => false), available: computed(() => true), target: ref('realm') } as never,
        s3: { activeContext: ref(null), hasActiveKey, endpoint: ref(null), getObjectText, ensureSession, referenceForNode: async (nodeId: string, groupId: string) => ({ nodeId, groupId, accessKeyId: 'key' }) } as never,
        myGroups: ref([]) as never,
        currentUser: ref({ id: 'user-1' }) as never,
        searchBuckets: searchBuckets as never,
        isTarget: (id) => id !== 'laptop',
        isLocalNode: (id) => id === 'node-1',
        nodes: computed(() => []),
        getTask: (async () => ({})) as never,
        dataView: ref('tree') as never,
        realmName: computed(() => 'Realm'),
      }),
    )!
    store.groupId.value = 'g1'
    await vi.waitFor(() => expect(store.stagingBucket.value).toBe('demo'))

    expect(searchBuckets).toHaveBeenCalledWith('', expect.objectContaining({ groupId: 'g1' }))
    expect(store.buckets.value).toEqual(['demo', 'shared'])
    // One name on two nodes: the pickers search, so a choice names its node.
    expect(store.bucketsLoaded.value).toBe(false)
    expect(store.stagingNode.value).toBe('node-2')
    store.stagingBucket.value = 'shared'
    expect(store.stagingNode.value).toBeNull()
    store.rememberBucket({ bucket: 'shared', nodeId: 'node-2', groupId: 'g1' })
    expect(store.stagingNode.value).toBe('node-2')
    // The first storage session has the list read again, which keeps that choice.
    const reads = searchBuckets.mock.calls.length
    hasActiveKey.value = true
    await vi.waitFor(() => expect(searchBuckets.mock.calls.length).toBeGreaterThan(reads))
    await vi.waitFor(() => expect(store.bucketsLoading.value).toBe(false))
    expect(store.stagingNode.value).toBe('node-2')
    // The results can go to a bucket of that name on another node, and the script stays where it is.
    expect(store.resultsNode('shared')).toBe('node-2')
    const output = (bucket: string) => ({ path: '/work/out', bucket, key: 'out', keyTouched: true })
    store.outputRows.value = [output('demo')]
    await nextTick()
    store.rememberResults({ bucket: 'shared', nodeId: 'node-1', groupId: 'g1' })
    store.sendOutputsTo('shared', 'runs/')
    await nextTick()
    expect(store.resultsNode('shared')).toBeNull()
    expect(store.stagingNode.value).toBe('node-2')
    // That choice ends with the last output that uses it.
    store.outputRows.value = []
    await nextTick()
    store.outputRows.value = [output('shared')]
    expect(store.resultsNode('shared')).toBe('node-2')

    store.onScriptPick({ bucket: 'demo', key: 'tools/a.py', name: 'a.py', nodeId: 'node-2' })
    await vi.waitFor(() => expect(store.selectedScript.value?.content).toBe('print(1)'))
    // The picker opened its own session, which can be one of another group.
    expect(getObjectText).toHaveBeenCalledWith('demo', 'tools/a.py', 'node-2', undefined, undefined)
    const session = { nodeId: 'node-2', groupId: 'g1', accessKeyId: 'key' }
    // A file of the connected node keeps the session of the picker too.
    ensureSession.mockClear()
    store.script.value = ''
    store.onScriptPick({ bucket: 'other', key: 'tools/c.py', name: 'c.py', nodeId: null })
    await vi.waitFor(() => expect(store.selectedScript.value?.key).toBe('tools/c.py'))
    expect(ensureSession).not.toHaveBeenCalled()
    // As a staged file it is read there by name, also while the picker shows another node.
    store.unmarkScript()
    getObjectText.mockClear()
    store.script.value = ''
    store.useInputAsScript(store.inputs.value.length - 1)
    await vi.waitFor(() => expect(store.selectedScript.value?.key).toBe('tools/c.py'))
    expect(getObjectText).toHaveBeenCalledWith('other', 'tools/c.py', null, undefined, { ...session, nodeId: null })
    store.script.value = ''
    store.onScriptPick({ bucket: 'demo', key: 'tools/a.py', name: 'a.py', nodeId: 'node-2' })
    await vi.waitFor(() => expect(store.selectedScript.value?.key).toBe('tools/a.py'))
    // Taken as a plain input and as the script again, it stays a file of that node.
    store.unmarkScript()
    expect(store.inputs.value.at(-1)).toMatchObject({ url: 's3://demo/tools/a.py', nodeId: 'node-2' })
    getObjectText.mockClear()
    store.script.value = ''
    store.useInputAsScript(store.inputs.value.length - 1)
    await vi.waitFor(() => expect(store.selectedScript.value?.nodeId).toBe('node-2'))
    expect(getObjectText).toHaveBeenCalledWith('demo', 'tools/a.py', 'node-2', undefined, session)

    // A file picked from another bucket names its node and version in the address.
    getObjectText.mockClear()
    store.script.value = ''
    const version = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
    const url = `arn:aruna:realm:node-2:s3/demo/tools/b.py@${version}`
    store.inputs.value.push({ kind: 'file', name: 'b.py', path: '/work/b.py', url })
    store.useInputAsScript(store.inputs.value.length - 1)
    await vi.waitFor(() => expect(store.selectedScript.value).toMatchObject({ key: 'tools/b.py', nodeId: 'node-2' }))
    expect(getObjectText).toHaveBeenCalledWith('demo', 'tools/b.py', 'node-2', version, session)
    expect(store.task.value.inputs?.[0]?.url).toBe(url)

    // An edited script is replaced only once that is confirmed. Until then the file stays an input.
    store.unmarkScript()
    store.customScript.value = true
    store.script.value = 'print("mine")'
    const before = [store.inputs.value.length, store.scriptPath.value]
    store.useInputAsScript(store.inputs.value.length - 1)
    await nextTick()
    expect(store.loadScriptOpen.value).toBe(true)
    expect(store.pendingScriptPick.value?.name).toBe('b.py')
    expect([store.inputs.value.length, store.scriptPath.value]).toEqual(before)
    getObjectText.mockRejectedValueOnce(new Error('The node is away.'))
    await store.applyScriptPick()
    expect(store.loadScriptError.value).toBe('The node is away.')
    expect(store.inputs.value).toHaveLength(before[0] as number)
    await store.applyScriptPick()
    expect(store.script.value).toBe('print(1)')
    expect(store.inputs.value).toHaveLength((before[0] as number) - 1)
    expect(store.scriptPath.value).toBe('/work/b.py')

    // Another group brings its own buckets only, also where the list has more pages.
    store.rememberResults({ bucket: 'far', nodeId: 'node-2', groupId: 'g1' })
    store.outputRows.value = [{ path: '/work/out', bucket: 'far', key: 'out', keyTouched: true }]
    searchBuckets.mockResolvedValue({ hits: [{ bucket: 'other', node_id: 'node-1', group_id: 'g2' }], nodes_failed: 0, next_cursor: 'more' } as never)
    store.groupId.value = 'g2'
    await vi.waitFor(() => expect(store.stagingBucket.value).toBe('other'))
    expect(store.buckets.value).toEqual(['other'])
    await vi.waitFor(() => expect(store.outputRows.value[0]!.bucket).toBe('other'))
    expect(store.resultsNode('far')).toBeUndefined()
    scope.stop()
  })

  it('never takes a distributed bucket as the default for results', async () => {
    const searchBuckets = vi.fn(async () => ({
      hits: [
        { bucket: 'bakrep', node_id: 'node-2', group_id: 'g1', set_id: 's1' },
        { bucket: 'bakrep', node_id: 'node-3', group_id: 'g1', set_id: 's1' },
        { bucket: 'lab', node_id: 'node-2', group_id: 'g1' },
      ],
      nodes_failed: 0,
      next_cursor: null,
    }))
    const scope = effectScope()
    const store = scope.run(() =>
      createCustomRun({
        runTarget: { local: computed(() => false), available: computed(() => true), target: ref('realm') } as never,
        s3: { activeContext: ref(null), hasActiveKey: ref(false), endpoint: ref(null), ensureSession: async () => {} } as never,
        myGroups: ref([]) as never,
        currentUser: ref({ id: 'user-1' }) as never,
        searchBuckets: searchBuckets as never,
        isTarget: () => true,
        isLocalNode: () => false,
        nodes: computed(() => []),
        getTask: (async () => ({})) as never,
        dataView: ref('tree') as never,
        realmName: computed(() => 'Realm'),
      }),
    )!
    store.groupId.value = 'g1'
    await vi.waitFor(() => expect(store.bucketsLoaded.value).toBe(true))

    expect(store.buckets.value).toEqual(['bakrep', 'lab'])
    expect(store.stagingBucket.value).toBe('lab')
    store.addCapture('/work/out')
    expect(store.outputRows.value[0]?.bucket).toBe('lab')
    scope.stop()
  })

  it('never takes a database as the default for results, and leaves it empty without a plain bucket', async () => {
    const run = (names: string[]) => {
      const databases = { rows: ref([{ bucket: 'bakta-database' }]), state: ref('loading'), ensure: vi.fn() }
      const scope = effectScope()
      const store = scope.run(() =>
        createCustomRun({
          runTarget: { local: computed(() => false), available: computed(() => true), target: ref('realm') } as never,
          s3: { activeContext: ref(null), hasActiveKey: ref(false), endpoint: ref(null), ensureSession: async () => {} } as never,
          myGroups: ref([]) as never,
          currentUser: ref({ id: 'user-1' }) as never,
          searchBuckets: (async () => ({ hits: names.map((bucket) => ({ bucket, node_id: 'node-2', group_id: 'g1' })), nodes_failed: 0, next_cursor: null })) as never,
          isTarget: () => true,
          isLocalNode: () => false,
          nodes: computed(() => []),
          getTask: (async () => ({})) as never,
          dataView: ref('tree') as never,
          realmName: computed(() => 'Realm'),
          databases: databases as never,
        }),
      )!
      store.groupId.value = 'g1'
      return { store, scope, databases }
    }

    const plain = run(['bakta-database', 'bakta-results'])
    await vi.waitFor(() => expect(plain.store.bucketsLoaded.value).toBe(true))
    expect(plain.store.stagingBucket.value).toBe('')
    plain.databases.state.value = 'ready'
    await vi.waitFor(() => expect(plain.store.stagingBucket.value).toBe('bakta-results'))
    expect(plain.databases.ensure).toHaveBeenCalled()
    plain.scope.stop()

    const only = run(['bakta-database'])
    only.databases.state.value = 'ready'
    await vi.waitFor(() => expect(only.store.bucketsLoaded.value).toBe(true))
    expect(only.store.stagingBucket.value).toBe('')
    only.scope.stop()
  })
})

describe('the results bucket after a group switch', () => {
  const run = (byGroup: Record<string, string[]>) => {
    const scope = effectScope()
    const store = scope.run(() =>
      createCustomRun({
        runTarget: { local: computed(() => false), available: computed(() => true), target: ref('realm') } as never,
        s3: { activeContext: ref(null), hasActiveKey: ref(false), endpoint: ref(null), ensureSession: async () => {} } as never,
        myGroups: ref([]) as never,
        currentUser: ref({ id: 'user-1' }) as never,
        searchBuckets: (async (_query: string, options: { groupId: string }) => ({
          hits: (byGroup[options.groupId] ?? []).map((bucket) => ({ bucket, node_id: 'node-1', group_id: options.groupId })),
          nodes_failed: 0,
          next_cursor: null,
        })) as never,
        isTarget: () => true,
        isLocalNode: () => true,
        nodes: computed(() => []),
        getTask: (async () => ({})) as never,
        dataView: ref('tree') as never,
        realmName: computed(() => 'Realm'),
      }),
    )!
    return { store, scope }
  }

  it('picks the new group\'s default bucket and moves the captures into it', async () => {
    const { store, scope } = run({ demo: ['demo-results'], 'retest-wf': ['wf-results', 'wf-other'] })
    store.groupId.value = 'demo'
    await vi.waitFor(() => expect(store.stagingBucket.value).toBe('demo-results'))
    store.addOutputRow()
    const edited = store.outputRows.value[0]!
    expect(edited.bucket).toBe('demo-results')

    store.groupId.value = 'retest-wf'
    await vi.waitFor(() => expect(store.stagingBucket.value).toBe('wf-results'))
    expect(store.outputRows.value[0]!.bucket).toBe('wf-results')
    expect(store.outputRows.value[0]!.key).toBe(edited.key)
    scope.stop()
  })

  it('leaves the captures without a bucket when the new group has none', async () => {
    const { store, scope } = run({ demo: ['demo-results'], empty: [] })
    store.groupId.value = 'demo'
    await vi.waitFor(() => expect(store.stagingBucket.value).toBe('demo-results'))
    store.addOutputRow()

    store.groupId.value = 'empty'
    await vi.waitFor(() => expect(store.stagingBucket.value).toBe(''))
    expect(store.outputRows.value[0]!.bucket).toBe('')
    expect(store.treeOutputs.value[0]!.destination).not.toContain('demo-results')
    scope.stop()
  })

  it('keeps a bucket the new group also lists', async () => {
    const { store, scope } = run({ demo: ['shared-results'], 'retest-wf': ['other', 'shared-results'] })
    store.groupId.value = 'demo'
    await vi.waitFor(() => expect(store.stagingBucket.value).toBe('shared-results'))
    store.groupId.value = 'retest-wf'
    await vi.waitFor(() => expect(store.bucketOptions.value.map((option) => option.value)).toContain('other'))
    await nextTick()
    expect(store.stagingBucket.value).toBe('shared-results')
    scope.stop()
  })
})

describe('the group of a new run', () => {
  it.each([['g2', 'g2'], ['g9', 'g1']])('starts on the header group %s only when the user is a member (gets %s)', async (chosen, expected) => {
    header.id.value = chosen
    const myGroups = ref<Array<{ id: string; name: string }>>([])
    const scope = effectScope()
    const store = scope.run(() =>
      createCustomRun({
        runTarget: { local: computed(() => false), available: computed(() => true), target: ref('realm') } as never,
        s3: { activeContext: ref(null), hasActiveKey: ref(false), endpoint: ref(null), ensureSession: async () => {} } as never,
        myGroups: myGroups as never,
        currentUser: ref({ id: 'user-1' }) as never,
        searchBuckets: (async () => ({ hits: [], nodes_failed: 0, next_cursor: null })) as never,
        isTarget: () => true,
        isLocalNode: () => false,
        nodes: computed(() => []),
        getTask: (async () => ({})) as never,
        dataView: ref('tree') as never,
        realmName: computed(() => 'Realm'),
      }),
    )!
    myGroups.value = [{ id: 'g1', name: 'One' }, { id: 'g2', name: 'Two' }]
    await nextTick()

    expect(store.groupId.value).toBe(expected)
    header.id.value = ''
    scope.stop()
  })
})

describe('the Bakta template database', () => {
  const V1 = '01K8W1B3D5F7H9KMQ1S3V5X7Z1'
  const row = (bucket: string, nodeId: string) => ({ bucket, title: null, target: { kind: 'ordinary', node_id: nodeId, bucket } })
  const V2 = '01K8W1B3D5F7H9KMQ1S3V5X7Z2'
  // The bucket on node 2 keeps the database in db/ next to releases/ and src/.
  const nestedKeys = ['db/', 'db/bakta.db', 'db/amrfinderplus-db/latest/AMR.LIB', 'releases/v6.tar.gz', 'src/README.md']
  const listing = (keys: string[] | null) => async (_bucket: string, query: { delimiter?: string }) => {
    if (!keys) throw new Error('offline')
    if (!query.delimiter) return { bucket: 'bakta-database', objects: keys.map((key) => ({ key, version_id: V1 })), prefixes: [], next_cursor: null }
    const top = keys.filter((key) => !key.includes('/'))
    const prefixes = [...new Set(keys.filter((key) => key.includes('/')).map((key) => `${key.split('/')[0]}/`))]
    return { bucket: 'bakta-database', objects: top.map((key) => ({ key, version_id: V2 })), prefixes, next_cursor: null }
  }
  const start = (rows: unknown[], keys: string[] | null = nestedKeys) => {
    const ensureSession = vi.fn(async () => {})
    const listBucketObjects = vi.fn(listing(keys))
    const scope = effectScope()
    const store = scope.run(() =>
      createCustomRun({
        runTarget: { local: computed(() => false), available: computed(() => true), target: ref('realm'), compute: ref(null) } as never,
        s3: { activeContext: ref(null), hasActiveKey: ref(false), endpoint: ref(null), ensureSession } as never,
        myGroups: ref([]) as never,
        currentUser: ref({ id: 'user-1' }) as never,
        searchBuckets: (async () => ({ hits: [], nodes_failed: 0, next_cursor: null })) as never,
        isTarget: () => true,
        isLocalNode: (id) => id === 'node-1',
        nodes: computed(() => []),
        getTask: (async () => ({})) as never,
        dataView: ref('tree') as never,
        realmName: computed(() => 'Realm'),
        databases: { rows: ref(rows), state: ref('ready'), ensure: vi.fn() } as never,
        listBucketObjects: listBucketObjects as never,
        realmId: computed(() => 'realm'),
      }),
    )!
    store.groupId.value = 'g1'
    store.applyTemplate('bakta')
    return { store, scope, ensureSession, listBucketObjects }
  }

  it('drops a database listing after a manual selection and removal', async () => {
    const { store, scope } = start([row('bakta-local', 'node-1')])
    store.addInputEntry({ kind: 'folder', bucket: 'chosen', prefix: '', name: 'db', basePath: '/work/in/db/', files: [], directory: true })
    store.removeInputEntry(0)
    await nextTick()
    expect(store.inputs.value).toEqual([])
    scope.stop()
  })

  it('pins each file of the db folder of a database on another node at /work/in/db', async () => {
    const { store, scope, listBucketObjects } = start([row('bakta-database', 'node-2')])
    await vi.waitFor(() => expect(store.inputs.value).toHaveLength(2))

    expect(listBucketObjects).toHaveBeenCalledWith('bakta-database', expect.objectContaining({ prefix: '' }), 'node-2')
    expect(store.inputs.value.map((entry) => entry.kind === 'file' && entry.path)).toEqual(['/work/in/db/bakta.db', '/work/in/db/amrfinderplus-db/latest/AMR.LIB'])
    const [entry] = store.inputs.value
    expect(entry?.kind === 'file' && entry.url).toContain(':node-2:s3/bakta-database/db/bakta.db@')
    expect(store.problems.value.some((problem) => problem.text.includes('/work/in/db/'))).toBe(false)
    scope.stop()
  })

  it('pins every file of a flat database on another node at /work/in/db', async () => {
    const { store, scope } = start([row('bakta-database', 'node-2')], ['bakta.db', 'version.json', 'amrfinderplus-db/latest/AMR.LIB'])
    await vi.waitFor(() => expect(store.inputs.value).toHaveLength(3))

    expect(store.inputs.value.map((entry) => entry.kind === 'file' && entry.path)).toEqual(['/work/in/db/bakta.db', '/work/in/db/version.json', '/work/in/db/amrfinderplus-db/latest/AMR.LIB'])
    scope.stop()
  })

  it('keeps a db folder of a flat database where it is', async () => {
    const { store, scope } = start([row('bakta-database', 'node-2')], ['bakta.db', 'db/extra.txt'])
    await vi.waitFor(() => expect(store.inputs.value).toHaveLength(2))

    expect(store.inputs.value.map((entry) => entry.kind === 'file' && entry.path)).toEqual(['/work/in/db/bakta.db', '/work/in/db/db/extra.txt'])
    scope.stop()
  })

  it('prefers the database of this node as one folder input, its db folder when it keeps one', async () => {
    const { store, scope, listBucketObjects } = start([row('bakta-database', 'node-2'), row('bakta-local', 'node-1')])
    await vi.waitFor(() => expect(store.inputs.value).toHaveLength(1))

    expect(store.inputs.value).toEqual([expect.objectContaining({ kind: 'folder', bucket: 'bakta-local', prefix: 'db/', basePath: '/work/in/db/', directory: true })])
    expect(listBucketObjects).toHaveBeenCalledTimes(1)
    expect(listBucketObjects).toHaveBeenCalledWith('bakta-local', expect.objectContaining({ prefix: '', delimiter: '/' }), 'node-1')
    scope.stop()
  })

  it('takes the whole bucket of this node when the database lies at its top', async () => {
    const { store, scope } = start([row('bakta-local', 'node-1')], ['bakta.db', 'version.json', 'db/old.txt'])
    await vi.waitFor(() => expect(store.inputs.value).toHaveLength(1))

    expect(store.inputs.value).toEqual([expect.objectContaining({ kind: 'folder', bucket: 'bakta-local', prefix: '', basePath: '/work/in/db/', directory: true })])
    scope.stop()
  })

  it('takes the whole bucket of this node when its listing fails', async () => {
    const { store, scope, listBucketObjects } = start([row('bakta-local', 'node-1')], null)
    await vi.waitFor(() => expect(store.inputs.value).toHaveLength(1))

    expect(listBucketObjects).toHaveBeenCalledTimes(1)
    expect(store.inputs.value[0]).toMatchObject({ kind: 'folder', bucket: 'bakta-local', prefix: '', basePath: '/work/in/db/' })
    scope.stop()
  })

  it('binds none of several databases on other nodes', async () => {
    const { store, scope, listBucketObjects } = start([row('bakta-database', 'node-2'), row('bakta-database', 'node-3')])
    await nextTick()

    expect(store.inputs.value).toEqual([])
    expect(listBucketObjects).not.toHaveBeenCalled()
    expect(store.problems.value.some((problem) => problem.text === 'Add an input for /work/in/db/')).toBe(true)
    scope.stop()
  })

  it('opens no S3 session before the run stages or reads anything', async () => {
    const { scope, ensureSession } = start([])
    await nextTick()

    expect(ensureSession).not.toHaveBeenCalled()
    scope.stop()
  })
})

describe('loading a stored script', () => {
  it('switches image, environment and command to the inferred runtime', async () => {
    const getObjectText = vi.fn(async () => 'console.log(1)\n')
    const scope = effectScope()
    const store = scope.run(() =>
      createCustomRun({
        runTarget: { local: computed(() => false), available: computed(() => true), target: ref('realm') } as never,
        s3: { activeContext: ref(null), hasActiveKey: ref(false), endpoint: ref(null), getObjectText, ensureSession: async () => {}, referenceForNode: async (nodeId: string, groupId: string) => ({ nodeId, groupId, accessKeyId: 'key' }) } as never,
        myGroups: ref([]) as never,
        currentUser: ref({ id: 'user-1' }) as never,
        searchBuckets: (async () => ({ hits: [], nodes_failed: 0, next_cursor: null })) as never,
        isTarget: () => true,
        isLocalNode: () => false,
        nodes: computed(() => []),
        getTask: (async () => ({})) as never,
        dataView: ref('tree') as never,
        realmName: computed(() => 'Realm'),
      }),
    )!
    store.chooseRuntime('python-uv')
    store.onScriptPick({ bucket: 'demo', key: 'tools/tool.ts', name: 'tool.ts', nodeId: 'node-2' })
    await vi.waitFor(() => expect(store.selectedScript.value?.key).toBe('tools/tool.ts'))
    await nextTick()

    expect(store.runtimeId.value).toBe('deno')
    expect(store.image.value).toBe(runtimeById('deno').image)
    expect(store.envRows.value).toEqual([{ key: 'DENO_DIR', value: '/work/.deno-cache' }])
    expect(store.commandLine.value).toBe('deno run -A /work/script.ts')
    scope.stop()
  })
})

describe('loading a Python script with inline dependencies', () => {
  it('extracts the package list, reuses the stored file and opens the network', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ releases: {} }), { status: 200 })))
    const stored = inlineDependencies('print(1)\n', ['pandas'])
    const getObjectText = vi.fn(async () => stored)
    const scope = effectScope()
    try {
      const store = scope.run(() =>
        createCustomRun({
          runTarget: { local: computed(() => false), available: computed(() => true), target: ref('realm') } as never,
          s3: { activeContext: ref(null), hasActiveKey: ref(false), endpoint: ref(null), getObjectText, ensureSession: async () => {}, referenceForNode: async (nodeId: string, groupId: string) => ({ nodeId, groupId, accessKeyId: 'key' }) } as never,
          myGroups: ref([]) as never,
          currentUser: ref({ id: 'user-1' }) as never,
          searchBuckets: (async () => ({ hits: [], nodes_failed: 0, next_cursor: null })) as never,
          isTarget: () => true,
          isLocalNode: () => false,
          nodes: computed(() => []),
          getTask: (async () => ({})) as never,
          dataView: ref('tree') as never,
          realmName: computed(() => 'Realm'),
        }),
      )!
      store.chooseRuntime('deno')
      store.onScriptPick({ bucket: 'demo', key: 'tools/run.py', name: 'run.py', nodeId: 'node-2' })
      await vi.waitFor(() => expect(store.selectedScript.value?.content).toBe(stored))
      await nextTick()

      expect(store.script.value).toBe('print(1)\n')
      expect(store.dependencies.value).toEqual(['pandas'])
      expect(store.reuseSelectedScript.value).toBe(true)
      expect(store.task.value.tags?.[TES_NETWORK_TAG]).toBe('open')

      // A script without a list keeps the chosen packages. A list the portal would write differently
      // stays in the script, replaces them and opens the network too.
      for (const [name, content, chosen] of [
        ['plain.py', 'import pandas\n', ['pandas']],
        ['old.py', stored.replace('# dep', '#   dep').replace('[\n', '[\n#   # data analysis\n').replaceAll('\n', '\r\n'), []],
        ['empty.py', '# /// script\n# dependencies = [\n#   # "pandas",\n# ]\n# ///\nprint(1)\n', []],
      ] as const) {
        getObjectText.mockResolvedValueOnce(content)
        store.script.value = runtimeById('python-uv').template
        store.onScriptPick({ bucket: 'demo', key: `tools/${name}`, name, nodeId: 'node-2' })
        await vi.waitFor(() => expect(store.selectedScript.value?.key).toBe(`tools/${name}`))
        expect(store.script.value).toBe(content)
        expect(store.dependencies.value).toEqual(chosen)
        expect(store.stagedScript.value.match(/\/\/\/ script/g)).toHaveLength(1)
        expect(store.task.value.tags?.[TES_NETWORK_TAG]).toBe(name === 'empty.py' ? undefined : 'open')
        store.dependencies.value = ['pandas']
        store.selectedScript.value = null
        await nextTick()
      }

      // Another script of the same language keeps the packages that were chosen for it.
      store.chooseRuntime('deno')
      await nextTick()
      store.dependencies.value = ['npm:zod']
      store.script.value = runtimeById('deno').template
      store.onScriptPick({ bucket: 'demo', key: 'tools/next.ts', name: 'next.ts', nodeId: 'node-2' })
      await vi.waitFor(() => expect(store.selectedScript.value?.key).toBe('tools/next.ts'))
      expect(store.dependencies.value).toEqual(['npm:zod'])
    } finally {
      scope.stop()
      vi.unstubAllGlobals()
    }
  })
})
