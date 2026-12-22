import { nextTick, ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserInfoResponse } from '@/lib/api'

// One account on a fake node: GET and PATCH of /access/users/me, with switches for refusals and lost answers.
const node = {
  attributes: {} as Record<string, string>,
  patches: [] as Array<{ set_attributes?: Record<string, string>; remove_attributes?: string[] }>,
  refuse: false,
  hold: null as null | { release?: () => void; lose?: () => void },
}
const sessionEpoch = ref(1)
const userInfo = shallowRef<UserInfoResponse | null>(null)
const answer = () => ({ user: { user_id: 'lena', name: 'Lena Fischer', attributes: { ...node.attributes } } }) as unknown as UserInfoResponse

async function request(path: string, options: { method?: string; body?: string } = {}) {
  expect(path).toBe('/access/users/me')
  if (options.method !== 'PATCH') return answer()
  if (node.refuse) throw new Error('A user holds at most 128 attributes')
  const body = JSON.parse(options.body ?? '{}')
  const apply = () => {
    node.patches.push(body)
    for (const key of body.remove_attributes ?? []) delete node.attributes[key]
    Object.assign(node.attributes, body.set_attributes ?? {})
  }
  if (node.hold) {
    // The answer comes when the test says so; `lose` stores the change and drops the answer.
    return new Promise((resolve, reject) => {
      node.hold = { release: () => { apply(); resolve(answer()) }, lose: () => { apply(); reject(new Error('The node did not answer')) } }
    })
  }
  apply()
  return answer()
}

vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ sessionEpoch, userInfo }) }))
vi.mock('@/composables/aruna/state', () => ({ request }))

type Store = ReturnType<typeof import('./layouts')['useDeskLayouts']>

async function open(attributes: Record<string, string> = {}): Promise<Store> {
  vi.resetModules()
  node.attributes = { ...attributes }
  userInfo.value = answer()
  const { useDeskLayouts } = await import('./layouts')
  const store = useDeskLayouts()
  await nextTick()
  return store
}

async function settled(store: Store) {
  for (let round = 0; round < 20 && store.status.value.state === 'saving'; round += 1) await Promise.resolve()
  await store.save()
}

const places = (store: Store) => store.current.value!.windows.map((spec) => `${spec.id} ${spec.x},${spec.y} ${spec.w}x${spec.h}`)
const boxes = (store: Store) => store.current.value!.windows.map((spec) => ({ id: spec.id, x: spec.x, y: spec.y, w: spec.w, h: spec.h, minW: 4, minH: 3 }))

beforeEach(() => {
  node.patches = []
  node.refuse = false
  node.hold = null
  sessionEpoch.value = 1
})

describe('the default layout', () => {
  it('shows Files, Start, Runs and Latest results and stores nothing', async () => {
    const store = await open()
    expect(store.layouts.value.map((layout) => layout.name)).toEqual(['Overview'])
    expect(store.current.value!.windows.map((spec) => [spec.kind, spec.title])).toEqual([['files', null], ['start', null], ['list', 'Runs'], ['list', 'Latest results']])
    store.setColumns(40)
    await settled(store)
    expect(node.patches).toEqual([])
    expect(places(store)).toEqual(['files 0,0 23x14', 'start 23,0 17x14', 'runs 0,14 23x17', 'latest 23,14 17x17'])
  })

  it.each([15, 18])('upgrades the saved Overview of height %i only while its windows are unchanged', async (height) => {
    const first = await open()
    const windows = first.current.value!.windows.map((w) => ({ ...w, ...(w.y ? { y: height, h: 13 } : { h: height }) }))
    const attrs = () => ({ 'ui.desk.layouts': '[{"id":"overview","name":"Overview"}]', 'ui.desk.overview': JSON.stringify({ windows }) })
    expect(places(await open(attrs()))[0]).toBe('files 0,0 28x14')
    windows[2]!.title = 'My runs'
    expect(places(await open(attrs()))[0]).toBe(`files 0,0 28x${height}`)
  })

  it('fills a wide Desk although a first narrow width could not scale the layout', async () => {
    const store = await open()
    store.setColumns(8)
    store.setColumns(64)
    await settled(store)
    expect(node.patches).toEqual([])
    expect(places(store)).toEqual(['files 0,0 37x14', 'start 37,0 27x14', 'runs 0,14 37x17', 'latest 37,14 27x17'])
  })

  it('fills a Desk 1440px and then 1920px wide, scaled again at each width', async () => {
    const { columnsFor } = await import('./grid')
    const store = await open()
    store.setColumns(columnsFor(1440))
    expect(places(store)).toEqual(['files 0,0 35x14', 'start 35,0 25x14', 'runs 0,14 35x17', 'latest 35,14 25x17'])
    store.setColumns(columnsFor(1920))
    await settled(store)
    expect(node.patches).toEqual([])
    expect(places(store)).toEqual(['files 0,0 47x14', 'start 47,0 33x14', 'runs 0,14 47x17', 'latest 47,14 33x17'])
  })

  it('fills a wide Desk with a stored default layout as drawn, and keeps one the person changed', async () => {
    const first = await open()
    first.setColumns(48)
    first.create('Results')
    await settled(first)
    const store = await open(node.attributes)
    store.select('overview')
    store.setColumns(80)
    expect(places(store)).toEqual(['files 0,0 47x14', 'start 47,0 33x14', 'runs 0,14 47x17', 'latest 47,14 33x17'])

    store.place([{ ...boxes(store)[0], y: 40 }])
    store.setColumns(60)
    expect(places(store)[0]).toBe('files 0,40 47x14')
    expect(places(store)[1]).toBe('start 47,0 33x14')
  })

  it('stores a changed setting of the scaled default layout as drawn, so it keeps filling the Desk', async () => {
    const store = await open()
    store.setColumns(70)
    store.setSettings('files', { path: 'reads/' })
    await settled(store)
    const saved = JSON.parse(node.attributes['ui.desk.overview']).windows as Array<{ id: string; x: number; y: number; w: number; h: number; settings: object }>
    expect(saved.map((spec) => `${spec.id} ${spec.x},${spec.y} ${spec.w}x${spec.h}`)).toEqual(['files 0,0 28x14', 'start 28,0 20x14', 'runs 0,14 28x17', 'latest 28,14 20x17'])
    expect(saved[0].settings).toEqual({ path: 'reads/' })
    expect(places(store)[0]).toBe('files 0,0 41x14')
    store.setColumns(80)
    expect(places(store)[0]).toBe('files 0,0 47x14')

    const again = await open(node.attributes)
    again.setColumns(60)
    expect(places(again)).toEqual(['files 0,0 35x14', 'start 35,0 25x14', 'runs 0,14 35x17', 'latest 35,14 25x17'])
    expect(again.current.value!.windows[0].settings).toEqual({ path: 'reads/' })
  })

  it('scales a default layout stored at another width while its four windows keep their grid', async () => {
    const stored = (runs: string) => ({
      'ui.desk.layouts': JSON.stringify([{ id: 'overview', name: 'Overview' }]),
      'ui.desk.overview': JSON.stringify({
        windows: [
          { id: 'files', kind: 'files', title: null, x: 0, y: 0, w: 41, h: 15, settings: { path: 'reads/' } },
          { id: 'start', kind: 'start', title: null, x: 41, y: 0, w: 29, h: 15, settings: {} },
          { id: 'runs', kind: 'list', title: 'Runs', ...JSON.parse(runs), h: 13, settings: {} },
          { id: 'latest', kind: 'list', title: 'Latest results', x: 41, y: 15, w: 29, h: 13, settings: {} },
        ],
      }),
    })
    const store = await open(stored('{ "x": 0, "y": 15, "w": 41 }'))
    store.setColumns(60)
    expect(places(store)).toEqual(['files 0,0 35x15', 'start 35,0 25x15', 'runs 0,15 35x13', 'latest 35,15 25x13'])
    store.setColumns(80)
    expect(places(store)).toEqual(['files 0,0 47x15', 'start 47,0 33x15', 'runs 0,15 47x13', 'latest 47,15 33x13'])
    expect(store.current.value!.windows[0].settings).toEqual({ path: 'reads/' })

    const changed = await open(stored('{ "x": 0, "y": 15, "w": 30 }'))
    changed.setColumns(60)
    expect(places(changed)).toEqual(['files 0,0 41x15', 'start 41,0 29x15', 'runs 0,15 30x13', 'latest 41,15 29x13'])
  })

  it('stores the list and the layout on the first change and reads them back', async () => {
    const store = await open()
    store.setColumns(48)
    store.place([{ ...boxes(store)[0], x: 4, y: 30 }])
    await settled(store)
    expect(Object.keys(node.attributes).sort()).toEqual(['ui.desk.layouts', 'ui.desk.overview'])
    const again = await open(node.attributes)
    expect(places(again)[0]).toBe('files 4,30 28x14')
  })
})

describe('undo', () => {
  it('restores the layout exactly after any sequence of changes', async () => {
    const store = await open()
    store.setColumns(48)
    let seed = 7
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n)
    for (let sequence = 0; sequence < 40; sequence += 1) {
      const snapshots: string[] = []
      for (let step = 0; step < 8; step += 1) {
        snapshots.push(JSON.stringify(store.current.value!.windows))
        const windows = store.current.value!.windows
        const action = rnd(4)
        if (action === 0 || !windows.length) store.add('note')
        else if (action === 1) store.removeWindow(windows[rnd(windows.length)].id)
        else if (action === 2) store.tidy()
        else store.place([{ ...boxes(store)[rnd(windows.length)], x: rnd(30), y: rnd(40) }])
      }
      while (snapshots.length) {
        store.undo()
        expect(JSON.stringify(store.current.value!.windows)).toBe(snapshots.pop())
      }
      expect(store.canUndo.value).toBe(false)
    }
  })
})

describe('saving', () => {
  it('does not cut or send a layout over 4096 bytes and says so', async () => {
    const store = await open()
    const id = store.add('note', { settings: { text: 'x'.repeat(5000) } })!
    await settled(store)
    expect(store.status.value).toMatchObject({ state: 'too-large' })
    expect('message' in store.status.value && store.status.value.message).toBe('The layout Overview is too large to save: 5.6\u00a0KiB of 4\u00a0KiB. Remove a window or shorten its text.')
    expect(node.attributes['ui.desk.overview']).toBeUndefined()
    expect(store.current.value!.windows.find((spec) => spec.id === id)!.settings.text).toHaveLength(5000)
    expect(node.attributes['ui.desk.layouts']).toBeDefined()
  })

  it('keeps a refused layout on screen and saves it when asked again', async () => {
    const store = await open()
    node.refuse = true
    store.add('note')
    await settled(store)
    expect(store.status.value).toMatchObject({ state: 'failed', message: 'The layout could not be saved: A user holds at most 128 attributes. It stays here as it is.' })
    expect(store.current.value!.windows).toHaveLength(5)
    node.refuse = false
    await store.save()
    expect(store.status.value.state).toBe('saved')
    expect(JSON.parse(node.attributes['ui.desk.overview']).windows).toHaveLength(5)
  })

  it('takes a save whose answer was lost as its own when saving again', async () => {
    const store = await open()
    node.hold = {}
    store.add('note')
    await vi.waitFor(() => expect(node.hold?.lose).toBeTypeOf('function'))
    node.hold!.lose!()
    await vi.waitFor(() => expect(store.status.value.state).toBe('failed'))
    node.hold = null
    store.add('note')
    await settled(store)
    expect(store.status.value.state).toBe('saved')
    expect(JSON.parse(node.attributes['ui.desk.overview']).windows).toHaveLength(6)
  })

  it('never lets an older save replace a newer layout', async () => {
    const store = await open()
    store.setColumns(48)
    store.place([{ ...boxes(store)[0], x: 1, y: 40 }])
    store.place([{ ...boxes(store)[0], x: 2, y: 50 }])
    await settled(store)
    await settled(store)
    expect(places(store)[0]).toBe('files 2,50 28x14')
    expect(JSON.parse(node.attributes['ui.desk.overview']).windows[0]).toMatchObject({ x: 2, y: 50 })
  })

  it('refuses a new layout when the account holds 128 attributes', async () => {
    const full = Object.fromEntries(Array.from({ length: 128 }, (_, index) => [`other.${index}`, 'x']))
    const store = await open(full)
    store.create('Results')
    await settled(store)
    expect(store.status.value).toMatchObject({ state: 'failed', message: 'Your account holds as many settings as it can. Delete a layout to save this one.' })
    expect(node.patches).toEqual([])
  })
})

describe('another tab', () => {
  async function changedElsewhere() {
    const store = await open()
    store.setColumns(48)
    store.place([{ ...boxes(store)[0], x: 3, y: 40 }])
    await settled(store)
    const theirs = JSON.parse(node.attributes['ui.desk.overview'])
    theirs.windows[0].x = 9
    node.attributes['ui.desk.overview'] = JSON.stringify(theirs)
    return store
  }

  it('does not overwrite a change of the other tab silently', async () => {
    const store = await changedElsewhere()
    const before = node.patches.length
    store.place([{ ...boxes(store)[1], x: 30, y: 40 }])
    await settled(store)
    expect(store.status.value).toMatchObject({ state: 'conflict', message: 'This layout was changed in another tab or window.' })
    expect(node.patches).toHaveLength(before)
    expect(places(store)[1]).toBe('start 30,40 20x14')
  })

  it('shows the other version on request, and Undo brings this one back', async () => {
    const store = await changedElsewhere()
    store.place([{ ...boxes(store)[1], x: 30, y: 40 }])
    await settled(store)
    store.takeTheirs()
    expect(places(store)[0]).toBe('files 9,40 28x14')
    store.undo()
    expect(places(store)[1]).toBe('start 30,40 20x14')
  })

  it('keeps this version on request', async () => {
    const store = await changedElsewhere()
    store.place([{ ...boxes(store)[1], x: 30, y: 40 }])
    await settled(store)
    store.keepMine()
    await settled(store)
    expect(store.status.value.state).toBe('saved')
    expect(JSON.parse(node.attributes['ui.desk.overview']).windows[0].x).toBe(3)
  })

  it('shows a change of the other tab on refresh while nothing here waits to be saved', async () => {
    const store = await changedElsewhere()
    await store.refresh()
    expect(places(store)[0]).toBe('files 9,40 28x14')
  })
})

describe('layouts and the session', () => {
  it('creates, renames and deletes layouts, keeps names apart and keeps the last one', async () => {
    const store = await open()
    const id = store.create('Results')!
    expect(store.create('results')).toBeNull()
    store.rename(id, 'Drought trial')
    await settled(store)
    expect(JSON.parse(node.attributes['ui.desk.layouts'])).toEqual([{ id: 'overview', name: 'Overview' }, { id, name: 'Drought trial' }])
    store.remove(id)
    await settled(store)
    expect(node.attributes[`ui.desk.${id}`]).toBeUndefined()
    expect(node.patches.at(-1)!.remove_attributes).toEqual([`ui.desk.${id}`])
    store.remove('overview')
    expect(store.layouts.value).toHaveLength(1)
  })

  it('forgets layouts and Undo when the session changes, and an old save never reaches the new one', async () => {
    const store = await open()
    node.hold = {}
    store.add('note')
    await vi.waitFor(() => expect(node.hold?.release).toBeTypeOf('function'))
    store.add('note')
    sessionEpoch.value = 2
    await nextTick()
    expect(store.canUndo.value).toBe(false)
    node.hold!.release!()
    await vi.waitFor(() => expect(node.patches).toHaveLength(1))
    for (let round = 0; round < 10; round += 1) await Promise.resolve()
    expect(node.patches).toHaveLength(1)
  })
})
