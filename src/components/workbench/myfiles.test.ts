import { nextTick, ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserInfoResponse } from '@/lib/api'

// One account on a fake node: GET and PATCH of /access/users/me, with switches for refusals and lost answers.
const node = {
  attributes: {} as Record<string, string>,
  patches: [] as Array<{ set_attributes?: Record<string, string>; remove_attributes?: string[] }>,
  refuse: false,
  lose: false,
}
const sessionEpoch = ref(1)
const userInfo = shallowRef<UserInfoResponse | null>(null)
const answer = () => ({ user: { user_id: 'lena', name: 'Lena Fischer', attributes: { ...node.attributes } } }) as unknown as UserInfoResponse

async function request(path: string, options: { method?: string; body?: string } = {}) {
  expect(path).toBe('/access/users/me')
  if (options.method !== 'PATCH') return answer()
  if (node.refuse) throw new Error('Bad request')
  const body = JSON.parse(options.body ?? '{}')
  node.patches.push(body)
  for (const key of body.remove_attributes ?? []) delete node.attributes[key]
  Object.assign(node.attributes, body.set_attributes ?? {})
  // The change is stored but the answer never comes back.
  if (node.lose) throw new Error('The node did not answer')
  return answer()
}

vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ sessionEpoch, userInfo }) }))
vi.mock('@/composables/aruna/state', () => ({ request }))

type Module = typeof import('./myfiles')
type Store = ReturnType<Module['useMyFiles']>

async function open(attributes: Record<string, string> = {}): Promise<{ store: Store; module: Module }> {
  vi.resetModules()
  node.attributes = { ...attributes }
  userInfo.value = answer()
  const module = await import('./myfiles')
  const store = module.useMyFiles()
  await nextTick()
  return { store, module }
}

// Lets the save a change started run to its end, without asking for another one.
async function flushed() {
  for (let round = 0; round < 20; round += 1) await Promise.resolve()
}

async function settled(store: Store) {
  await store.save()
}

const NODE_A = '12D3KooWAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
const NODE_B = '12D3KooWBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'
const GROUP = '01KE6P4YM04R6ZC8QW34RDRTJH'
const target = (key: string, nodeId = NODE_A, bucket = 'plant-genomics-raw') => ({ nodeId, groupId: GROUP, bucket, key })

beforeEach(() => {
  node.patches = []
  node.refuse = false
  node.lose = false
  sessionEpoch.value = 1
})

describe('the stored form', () => {
  it('reads back what it writes and names each node and group once', async () => {
    const { module } = await open()
    const content = {
      collections: ['Leaf study'],
      links: [
        { ...target('processed/'), collection: null },
        { ...target('processed/S19_counts.tsv'), collection: 'Leaf study' },
        { ...target('runs/deseq2/results.tsv', NODE_B, 'plant-genomics-images-2'), collection: null },
      ],
    }
    const text = module.encodeFiles(content)
    expect(text.split(NODE_A).length - 1).toBe(1)
    expect(text.split(GROUP).length - 1).toBe(1)
    expect(module.decodeFiles(text)).toEqual(content)
  })

  it('refuses a value of another form instead of reading it as empty', async () => {
    const { module } = await open()
    expect(module.decodeFiles(undefined)).toEqual({ links: [], collections: [] })
    expect(module.decodeFiles('{"v":2,"n":[],"g":[],"c":[],"l":[]}')).toBeNull()
    expect(module.decodeFiles('{"v":1,"n":["a"],"g":["g"],"c":[],"l":[[0,0,"b","k",3]]}')).toBeNull()
    expect(module.decodeFiles('not json')).toBeNull()
  })
})

describe('links and collections', () => {
  it('adds a link once and stores it in the account', async () => {
    const { store, module } = await open()
    expect(store.add([target('processed/'), target('processed/')])).toEqual({ added: 1, already: 1 })
    expect(store.add([target('processed/')])).toEqual({ added: 0, already: 1 })
    await settled(store)
    expect(node.patches).toHaveLength(1)
    expect(module.decodeFiles(node.attributes[module.FILES_KEY])?.links.map((link) => link.key)).toEqual(['processed/'])
    expect(store.status.value.state).toBe('saved')
  })

  it('makes a collection with the links added into it, and moves and removes links', async () => {
    const { store } = await open()
    store.add([target('a.tsv'), target('b.tsv')], 'Leaf study')
    store.add([target('c.tsv')])
    await settled(store)
    expect(store.collections.value).toEqual(['Leaf study'])
    expect(store.links.value.map((link) => [link.key, link.collection])).toEqual([['a.tsv', 'Leaf study'], ['b.tsv', 'Leaf study'], ['c.tsv', null]])
    expect(store.createCollection('leaf STUDY')).toMatch(/already/)
    store.move([`${NODE_A}|plant-genomics-raw|c.tsv`], 'Leaf study')
    expect(store.links.value.every((link) => link.collection === 'Leaf study')).toBe(true)
    store.remove([], ['Leaf study'])
    expect(store.links.value).toEqual([])
    expect(store.collections.value).toEqual([])
    await settled(store)
    // An empty My files removes the attribute instead of storing an empty list.
    expect(node.patches.at(-1)).toEqual({ remove_attributes: ['ui.workbench.files'] })
  })

  it('refuses links that would pass 4096 bytes and says how many still fit', async () => {
    const { store, module } = await open()
    const long = (index: number) => target(`results/${'deep-folder-name/'.repeat(4)}sample-${String(index).padStart(3, '0')}.tsv`)
    let added = 0
    while (!('refused' in store.add([long(added)]))) added += 1
    const before = store.links.value.length
    const refused = store.add([long(500), long(501)])
    expect('refused' in refused && refused.refused).toBe(`My files is full with ${before} links. Remove links you no longer need to add others.`)
    store.remove([module.linkId(store.links.value[0]!), module.linkId(store.links.value[1]!)])
    const some = store.add([long(600), long(601), long(602)])
    expect('refused' in some && some.refused).toMatch(/has room for 2 more of these 3/)
    expect(store.links.value).toHaveLength(before - 2)
    // Putting every link into a collection adds bytes too, so a full My files refuses it.
    store.add([long(700), long(701)])
    expect(store.createCollection('All')).toBeNull()
    expect(store.move(store.links.value.map(module.linkId), 'All')).toMatch(/is full with \d+ links and cannot keep this change/)
    expect(store.links.value.every((link) => link.collection === null)).toBe(true)
    await settled(store)
    expect(new TextEncoder().encode(node.attributes[module.FILES_KEY]).length).toBeLessThanOrEqual(module.VALUE_LIMIT)
  })
})

describe('saving', () => {
  it('reports a refused save and never sends it again by itself', async () => {
    const { store } = await open()
    node.refuse = true
    store.add([target('a.tsv')])
    await flushed()
    expect(store.status.value).toMatchObject({ state: 'failed' })
    const tries = node.patches.length
    await flushed()
    expect(node.patches.length).toBe(tries)
    node.refuse = false
    await store.save()
    expect(store.status.value.state).toBe('saved')
  })

  it('takes a save whose answer was lost as stored once the account shows it', async () => {
    const { store, module } = await open()
    node.lose = true
    store.add([target('a.tsv')])
    await flushed()
    expect(store.status.value.state).toBe('failed')
    node.lose = false
    store.add([target('b.tsv')])
    await settled(store)
    expect(store.status.value.state).toBe('saved')
    expect(module.decodeFiles(node.attributes[module.FILES_KEY])?.links).toHaveLength(2)
  })

  it('does not overwrite a change of another tab', async () => {
    const { store, module } = await open()
    store.add([target('a.tsv')])
    await settled(store)
    const theirs = module.encodeFiles({ collections: [], links: [{ ...target('other.tsv'), collection: null }] })
    node.attributes[module.FILES_KEY] = theirs
    store.add([target('b.tsv')])
    await settled(store)
    expect(store.status.value).toMatchObject({ state: 'conflict', theirs })
    expect(node.attributes[module.FILES_KEY]).toBe(theirs)
    store.takeTheirs()
    expect(store.links.value.map((link) => link.key)).toEqual(['other.tsv'])
  })

  it('keeps a value of an unknown form and changes nothing', async () => {
    const { store, module } = await open({ 'ui.workbench.files': '{"v":9}' })
    expect(store.unreadable.value).toBe(true)
    expect('refused' in store.add([target('a.tsv')])).toBe(true)
    await settled(store)
    expect(node.patches).toEqual([])
    expect(node.attributes[module.FILES_KEY]).toBe('{"v":9}')
  })

  it('drops a save of an ended session', async () => {
    const { store } = await open()
    store.add([target('a.tsv')])
    sessionEpoch.value = 2
    await settled(store)
    expect(node.patches).toEqual([])
  })
})
