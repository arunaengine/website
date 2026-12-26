import { describe, expect, it } from 'vitest'
import type { BucketSearchHit, DistributedResponse } from '@/lib/api'
import { docsTopicBySlug } from '@/docs/v1'
import { createRequest, defaultDraft, defaultSettings, degradedRanges, distinctCount, draftProblem, fromStatus, grantGap, isDeleting, keyHolder, leaveBlock, membersFor, mergeSets, openTransfers, placementProblem, planRanges, rangeTotal, settingsBody, splitKeys, STORAGE_QUESTIONS, transferBlock, transferChoice, withMembers, type Placement, type PresetId } from './distribution'

const NODE_A = 'a'.repeat(64)
const NODE_B = 'b'.repeat(64)
const NODE_C = 'c'.repeat(64)

function status(extra: Partial<DistributedResponse> = {}): DistributedResponse {
  return {
    set_id: 's1',
    bucket: 'bakrep',
    group_id: 'g1',
    publisher: NODE_A,
    revision: 4,
    phase: 'active',
    serving: true,
    conflicted: false,
    configuration_changes_unavailable: false,
    degraded: false,
    members: [
      { member_id: 'm1', node_id: NODE_A, state: 'ready', coverage: 'assigned', strategy: 'copy', admitted: true },
      { member_id: 'm2', node_id: NODE_B, state: 'catching_up', coverage: 'assigned', strategy: 'copy', admitted: false },
    ],
    ranges: [
      { range_id: 'r1', lower: '', upper: 'm', coordinator: 'm1', coordinator_node: NODE_A, epoch: 2, replicas: ['m2'], degraded: false },
      { range_id: 'r2', lower: 'm', coordinator: 'm2', epoch: 1, replicas: [], degraded: true, unreachable_since_ms: 1_700_000_000_000 },
    ],
    recommended_grant: '/r/g/g1/data/*/bakrep/**',
    ...extra,
  }
}

describe('status to view', () => {
  it('names ranges by node and keeps counts the node does not report absent', () => {
    const view = fromStatus(status())

    expect(view.ranges[0]).toMatchObject({ coordinator: NODE_A, replicas: [NODE_B], upper: 'm' })
    expect(view.ranges[1]).toMatchObject({ coordinator: NODE_B, upper: '' })
    expect(view.ranges[0].objects).toBeUndefined()
    expect(view.members[0].lag).toBeUndefined()
    expect(view.live?.recommendedGrant).toBe('/r/g/g1/data/*/bakrep/**')
  })

  it('keeps the settings the node reports and leaves them absent when it reports none', () => {
    const settings = { refresh_secs: 1_800, range_behaviour: null, search_index: true, public: false, split_objects: null, split_bytes: 5_000_000 }

    expect(fromStatus(status({ settings })).live?.settings).toEqual(settings)
    expect(fromStatus(status()).live).not.toHaveProperty('settings')
  })

  it('marks the members and ranges behind an unreachable coordinator', () => {
    const view = fromStatus(status())

    expect(degradedRanges(view).map((range) => range.id)).toEqual(['r2'])
    expect(view.ranges[1].degradedSince).toBe('2023-11-14T22:13:20.000Z')
    expect(view.members[1]).toMatchObject({ unreachable: true, state: 'catching up', admitted: false })
    expect(view.members[0].unreachable).toBe(false)
  })

  it('names the coordinator of the range a key falls in', () => {
    const view = fromStatus(status())

    expect(keyHolder(view, 'GCF_1')).toBe(NODE_A)
    expect(keyHolder(view, 'l/zz')).toBe(NODE_A)
    expect(keyHolder(view, 'm')).toBe(NODE_B)
    expect(keyHolder(view, 'zz')).toBe(NODE_B)
  })

  it('orders keys by their UTF-8 bytes, where U+1F600 sorts after U+FF21', () => {
    const view = fromStatus(status({
      ranges: [
        { range_id: 'r1', lower: '', upper: '\uFF21', coordinator: 'm1', epoch: 1, replicas: [], degraded: false },
        { range_id: 'r2', lower: '\uFF21', coordinator: 'm2', epoch: 1, replicas: [], degraded: false },
      ],
    }))

    expect(keyHolder(view, '\u{1F600}')).toBe(NODE_B)
    expect(keyHolder(view, '\uFF20')).toBe(NODE_A)
  })

  it('reads a degraded range as degraded when the time of the last contact is unknown', () => {
    const view = fromStatus(status({
      ranges: [{ range_id: 'r1', lower: '', coordinator: 'm1', epoch: 1, replicas: [], degraded: true }],
    }))

    expect(degradedRanges(view)).toHaveLength(1)
    expect(view.ranges[0].degradedSince).toBeUndefined()
  })

  it('tells the kept-as choice from the layout', () => {
    expect(fromStatus(status()).preset).toBe('sharding-replicas')
    const replica = (nodes: string[], strategy: 'copy' | 'stream' = 'copy') => fromStatus(status({
      members: nodes.map((node, index) => ({
        member_id: `m${index}`, node_id: node, state: 'ready', coverage: 'all', strategy: index === 1 ? strategy : 'copy', admitted: true,
      })),
      ranges: [{ range_id: 'r', lower: '', coordinator: 'm0', epoch: 1, replicas: [], degraded: false }],
    })).preset
    expect(replica([NODE_A, NODE_B])).toBe('two-node')
    expect(replica([NODE_A, NODE_B, NODE_C])).toBe('mirror')
    expect(replica([NODE_A, NODE_B], 'stream')).toBe('stream-edge')
  })

  it('shows a pending set as pending', () => {
    expect(fromStatus(status({ phase: 'pending', serving: false })).live).toMatchObject({ pending: true, serving: false })
  })
})

describe('create request', () => {
  const member = (nodeId: string, strategy: Placement['members'][number]['strategy'] = 'copy') => ({ nodeId, strategy, coverage: 'all' as const })
  const placement = (preset: PresetId, members: Placement['members'], settings: Partial<Placement['settings']> = {}): Placement => ({
    several: true,
    preset,
    members,
    settings: { ...defaultSettings(preset), ...settings },
  })

  it('keeps copies on the first node and every other copy node of a replica layout', () => {
    const request = createRequest('spire', placement('mirror', [member('a'), member('b'), member('c')]))

    expect(request).toMatchObject({ bucket: 'spire', layout: 'replica', nodes: ['a', 'b', 'c'], edges: [] })
    expect(request.boundaries).toBeUndefined()
  })

  it('sends the nodes that keep no copy as edges with their strategy', () => {
    const request = createRequest('reads', placement('cache-edge', [member('a'), member('b', 'cache on use')], { mode: 'serve and fill' }))

    expect(request.nodes).toEqual(['a'])
    expect(request.edges).toEqual([{ node_id: 'b', strategy: 'cache_on_use' }])
    expect(request.settings?.range_behaviour).toBe('serve_and_fill')
  })

  it('splits at the typed keys and asks for one more copy of each range', () => {
    const request = createRequest('bakrep', placement('sharding-replicas', [member('a'), member('b'), member('c')], { keys: 'genomes/m\n\n genomes/t \n', refresh: '24h', index: false }))

    expect(request).toMatchObject({ layout: 'sharding', boundaries: ['genomes/m', 'genomes/t'], replicas: 1 })
    expect(request.settings).toMatchObject({ refresh_secs: 86_400, search_index: false })
  })

  it('leaves the refresh out while it is off', () => {
    expect(createRequest('a', placement('mirror', [member('a'), member('b')])).settings?.refresh_secs).toBeUndefined()
  })

  it('sends the split limits and leaves them out when empty', () => {
    const limited = createRequest('a', placement('mirror', [member('a'), member('b')], { splitObjects: '250000', splitBytes: ' 1000000 ' }))

    expect(limited.settings).toMatchObject({ split_objects: 250_000, split_bytes: 1_000_000 })
    expect(createRequest('a', placement('mirror', [member('a'), member('b')])).settings).toMatchObject({ split_objects: null, split_bytes: null })
  })

  it('names what is missing before anything is sent', () => {
    expect(placementProblem(placement('mirror', [member('a')]))).toBe('Choose at least two nodes.')
    expect(placementProblem(placement('stream-edge', [member('a', 'stream'), member('b', 'stream')]))).toBe('Choose at least one node that keeps copies.')
    expect(placementProblem(placement('sharding-replicas', [member('a'), member('b', 'stream')]))).toBe('A copy of each range needs two nodes that keep copies.')
    expect(placementProblem(placement('sharding', [member('a'), member('b')], { keys: 'm\nb' }))).toBe('Split keys must be in order, one per line.')
    expect(placementProblem(placement('sharding', [member('a'), member('b')], { keys: 'b\nm' }))).toBeNull()
    expect(placementProblem(placement('sharding', [member('a'), member('b')], { keys: '\uFF21\n\u{1F600}' }))).toBeNull()
    expect(placementProblem(placement('sharding', [member('a'), member('b')], { keys: '\u{1F600}\n\uFF21' }))).toBe('Split keys must be in order, one per line.')
    expect(placementProblem(placement('mirror', [member('a'), member('b')], { splitObjects: '12x' }))).toContain('objects')
  })
})

describe('changes of a set', () => {
  const member = (id: string, node: string, state: 'ready' | 'catching_up' | 'leaving' = 'ready', strategy: 'copy' | 'stream' = 'copy') => ({
    member_id: id, node_id: node, state, coverage: 'all' as const, strategy, admitted: true,
  })
  const base = (extra: Partial<DistributedResponse> = {}): DistributedResponse => status({
    members: [member('m1', NODE_A), member('m2', NODE_B), member('m3', NODE_C, 'catching_up'), member('m4', 'd'.repeat(64)), member('m5', 'e'.repeat(64), 'ready', 'stream')],
    ranges: [
      { range_id: 'r1', lower: '', upper: 'm', coordinator: 'm1', epoch: 2, replicas: ['m2', 'm3', 'm5'], degraded: false, lineage: 'r0' },
      { range_id: 'r2', lower: 'm', coordinator: 'm1', epoch: 1, replicas: [], degraded: false },
    ],
    ...extra,
  })

  it('offers only ready copies of the range and says why the others are not offered', () => {
    const bucket = fromStatus(base())
    const choice = transferChoice(bucket, bucket.ranges[0])

    expect(choice.offered.map((item) => item.memberId)).toEqual(['m2'])
    expect(choice.refused.map((item) => [item.member.memberId, item.reason])).toEqual([
      ['m3', 'Is catching up, not ready'],
      ['m4', 'Keeps no copy of this range'],
      ['m5', 'Keeps no full copy'],
    ])
    expect(transferChoice(bucket, bucket.ranges[1]).offered).toEqual([])
  })

  it('lets a range move only while another member holds a ready copy of one', () => {
    expect(transferBlock(fromStatus(base()))).toBeNull()
    const copyless = fromStatus(base({ ranges: [{ range_id: 'r2', lower: '', coordinator: 'm1', epoch: 1, replicas: [], degraded: false }] }))

    expect(transferBlock(copyless)).toBe('No other member holds a copy of a range yet, so no range can move.')
  })

  it('keeps the new copies of a range that still fill and moves none of it meanwhile', () => {
    const [first, second] = base().ranges
    const bucket = fromStatus(base({ ranges: [{ ...first!, replicas: ['m2', 'm4'], filling: [{ member_id: 'm4', admitted: false }] }, second!] }))

    expect(bucket.ranges[0].filling).toEqual([{ memberId: 'm4', admitted: false }])
    expect(bucket.ranges[1]).not.toHaveProperty('filling')
    const choice = transferChoice(bucket, bucket.ranges[0])
    expect(choice.offered).toEqual([])
    expect(choice.refused.map((item) => [item.member.memberId, item.reason])).toEqual(expect.arrayContaining([
      ['m2', 'Waits until the new copy of this range is filled'],
      ['m4', 'Its copy is still filling'],
    ]))
    expect(transferBlock(bucket)).toBe('A new copy of a range is still filling, so no range can move yet.')
  })

  it('keeps the lineage of a split range', () => {
    expect(fromStatus(base()).ranges.map((range) => range.lineage)).toEqual(['r0', undefined])
  })

  it('refuses to remove a coordinator or a member that is leaving', () => {
    const bucket = fromStatus(base({ members: [member('m1', NODE_A), member('m2', NODE_B, 'leaving'), member('m3', NODE_C)], ranges: [
      { range_id: 'r1', lower: '', coordinator: 'm1', epoch: 1, replicas: ['m2'], degraded: false },
    ] }))

    expect(leaveBlock(bucket, bucket.members[0])).toBe('Writes 1 range. Move them first.')
    expect(leaveBlock(bucket, bucket.members[1])).toBe('Is leaving already')
    expect(leaveBlock(bucket, bucket.members[2])).toBeNull()
  })

  it('names the nodes behind open transfers and a deletion that waits for a fence', () => {
    const bucket = fromStatus(base({
      transfers: [
        { transfer_id: 't1', range_id: 'r1', from: 'm1', to: 'm2', epoch: 3, role: 'leave', fenced: true, completed: false },
        { transfer_id: 't0', range_id: 'r2', from: 'm1', to: 'm2', epoch: 2, role: 'replica', fenced: true, completed: true },
      ],
      deletion: { committed: false, fenced: [], waiting: ['m1'] },
    }))

    expect(openTransfers(bucket)).toEqual([{ id: 't1', rangeId: 'r1', from: NODE_A, to: NODE_B, epoch: 3, role: 'leave', fenced: true, completed: false }])
    expect(bucket.live?.deletion).toEqual({ committed: false, waiting: [NODE_A] })
    expect(isDeleting(bucket)).toBe(true)
    expect(isDeleting(fromStatus(base()))).toBe(false)
  })

  it('reads an older node without transfers or deletion as having none', () => {
    const bucket = fromStatus(base())

    expect(bucket.live).toMatchObject({ transfers: [], deletion: null, publicationsClosed: false })
  })
})

describe('settings of a set', () => {
  it('starts from what a missing field means to the node', () => {
    expect(settingsBody(defaultDraft())).toEqual({
      refresh_secs: null,
      range_behaviour: null,
      search_index: false,
      public: false,
      split_objects: null,
      split_bytes: null,
    })
  })

  it('sends the typed refresh, behaviour, index and split limits', () => {
    const body = settingsBody({ refresh: '1h', mode: 'serve and fill', index: true, public: true, splitObjects: ' 250000 ', splitBytes: '' })

    expect(body).toEqual({
      refresh_secs: 3600,
      range_behaviour: 'serve_and_fill',
      search_index: true,
      public: true,
      split_objects: 250_000,
      split_bytes: null,
    })
  })

  it('refuses limits that are not whole numbers above zero', () => {
    expect(draftProblem({ ...defaultDraft(), splitObjects: '12x' })).toContain('objects')
    expect(draftProblem({ ...defaultDraft(), splitBytes: '0' })).toContain('bytes')
    expect(draftProblem({ ...defaultDraft(), splitObjects: '5', splitBytes: '' })).toBeNull()
  })
})

describe('mergeSets', () => {
  const hit = (bucket: string, node: string, set?: string): BucketSearchHit => ({
    arn: `${node}/${bucket}`, bucket, node_id: node, group_id: 'g1', created_at: '', set_id: set ?? null,
  })

  it('lists a distributed bucket once, answered by this node when it is a member', () => {
    const rows = mergeSets(
      [hit('bakrep', NODE_A, 's1'), hit('bakrep', NODE_B, 's1'), hit('bakrep', NODE_C, 's1'), hit('notes', NODE_A)],
      (id) => id === NODE_B,
    )
    expect(rows.map((row) => [row.bucket, row.node_id, row.nodes])).toEqual([
      ['bakrep', NODE_B, [NODE_A, NODE_B, NODE_C]],
      ['notes', NODE_A, [NODE_A]],
    ])
  })

  it('keeps ordinary buckets of one name on two nodes apart', () => {
    const rows = mergeSets([hit('raw', NODE_A), hit('raw', NODE_B)], () => false)
    expect(rows.map((row) => row.node_id)).toEqual([NODE_A, NODE_B])
  })

  it('merges a set again when its hits came on two pages', () => {
    const first = mergeSets([hit('bakrep', NODE_A, 's1')], () => false)
    const rows = mergeSets([...first, hit('bakrep', NODE_B, 's1')], () => false)
    expect(rows).toHaveLength(1)
    expect(rows[0].nodes).toEqual([NODE_A, NODE_B])
  })
})

describe('withMembers', () => {
  const hit = (bucket: string, node: string, set?: string): BucketSearchHit => ({
    arn: `arn:aruna:realm:${node}:s3/${bucket}`, bucket, node_id: node, group_id: 'g1', created_at: '', set_id: set ?? null,
  })

  it('adds the other member nodes of a bucket the search listed once', () => {
    const hits = withMembers([hit('bakrep', NODE_A, 's1'), hit('notes', NODE_A)], new Map([['s1', [NODE_A, NODE_B]]]))
    expect(hits.map((entry) => [entry.bucket, entry.node_id, entry.arn])).toEqual([
      ['bakrep', NODE_A, `arn:aruna:realm:${NODE_A}:s3/bakrep`],
      ['bakrep', NODE_B, `arn:aruna:realm:${NODE_B}:s3/bakrep`],
      ['notes', NODE_A, `arn:aruna:realm:${NODE_A}:s3/notes`],
    ])
    // Two buckets on three nodes, one spread over two: the node totals say 3, and so do the hits.
    expect(distinctCount(3, hits.length, mergeSets(hits, () => false).length, true)).toEqual({ count: 2, exact: true })
  })

  it('keeps a set whose members are unknown as listed', () => {
    expect(withMembers([hit('bakrep', NODE_A, 's1')], new Map())).toHaveLength(1)
  })
})

describe('distinctCount', () => {
  it('counts a distributed bucket once when every counted bucket was listed', () => {
    // bakrep on three nodes and two plain buckets: the node totals say 5.
    expect(distinctCount(5, 5, 3, true)).toEqual({ count: 3, exact: true })
  })

  it('says "at most" when buckets the totals count were not listed', () => {
    expect(distinctCount(7, 5, 3, true)).toEqual({ count: 5, exact: false })
    expect(distinctCount(5, 5, 3, false)).toEqual({ count: 3, exact: false })
    expect(distinctCount(4, 0, 0, false)).toEqual({ count: 4, exact: false })
  })
})

describe('placement helpers', () => {
  it('reports the members a node-specific grant does not reach', () => {
    const members = ['node-1', 'node-2', 'node-3']
    expect(grantGap(['node-1', 'node-2'], members)).toEqual(['node-3'])
    expect(grantGap(['*'], members)).toEqual([])
  })

  it('plans coordinators in turn and a copy on the next node', () => {
    const ranges = planRanges(4, ['node-1', 'node-2', 'node-3'], true)
    expect(ranges.map((range) => range.coordinator)).toEqual(['node-1', 'node-2', 'node-3', 'node-1'])
    expect(ranges.map((range) => range.replica)).toEqual(['node-2', 'node-3', 'node-1', 'node-2'])
    expect(planRanges(2, ['node-1', 'node-2'], false).map((range) => range.replica)).toEqual([null, null])
  })

  it('gives the edge presets a single copy origin and an edge member', () => {
    const [origin, edge] = membersFor('stream-edge', ['a', 'b'])
    expect(origin.strategy).toBe('copy')
    expect(edge.strategy).toBe('stream')
  })

  it('counts ranges from the typed split keys and ignores empty lines', () => {
    const settings = defaultSettings('sharding')
    expect(rangeTotal(settings)).toBe(1)
    const keys = { ...settings, keys: 'genomes/m\n\n genomes/t \n' }
    expect(splitKeys(keys)).toEqual(['genomes/m', 'genomes/t'])
    expect(rangeTotal(keys)).toBe(3)
  })

  it('gives the preset roles to as many nodes as there are', () => {
    expect(membersFor('mirror', ['a', 'b']).map((member) => member.nodeId)).toEqual(['a', 'b'])
    expect(membersFor('two-node', ['a', 'b', 'c'])).toHaveLength(2)
  })

  it('answers every storage question in the guide', () => {
    const titles = docsTopicBySlug('storage-features')?.sections.map((section) => section.title) ?? []
    for (const title of Object.values(STORAGE_QUESTIONS)) expect(titles).toContain(title)
  })
})
