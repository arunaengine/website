import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { folderKey, proposeName, useNoteFile, writesBelow, type NoteIo, type NotePlace } from './note'

const PLACE: NotePlace = { nodeId: 'n1', bucket: 'plant-data', key: 'notes/ideas.md' }

// A bucket held in memory, with versions, and switches for a node that refuses or does not answer.
function fakeNode() {
  const files = new Map<string, { text: string; version: string }>()
  let versions = 0
  const node = {
    files,
    writes: 0,
    refuse: false,
    silent: false,
    put(key: string, text: string) {
      files.set(key, { text, version: `v${++versions}` })
    },
    io: {
      head: async (place) => {
        const found = files.get(place.key)
        if (!found) throw Object.assign(new Error('Not found'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } })
        return { version: found.version, etag: null }
      },
      read: async (place) => files.get(place.key)!.text,
      write: async (place, text) => {
        node.writes += 1
        if (node.refuse) throw Object.assign(new Error('Access denied.'), { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } })
        node.put(place.key, text)
        if (node.silent) throw new TypeError('Failed to fetch')
        return { version: files.get(place.key)!.version }
      },
    } as NoteIo,
  }
  return node
}

function setup(node = fakeNode(), place: NotePlace | null = null, draftKey = 'draft:w1') {
  const where = ref<NotePlace | null>(place)
  const scope = ref<string | null>('api|lena|1|plant')
  const note = useNoteFile({ place: where, scope, draftKey: ref(draftKey), io: node.io, placed: (at) => (where.value = at) })
  return { node, where, scope, note }
}

const settled = async () => {
  for (let index = 0; index < 5; index++) await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

// The browser storage a draft waits in, one per test.
beforeEach(() => {
  const items = new Map<string, string>()
  vi.stubGlobal('window', {
    localStorage: { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) },
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('useNoteFile', () => {
  it('starts empty, asks for a place at the first save and refuses a name that is taken', async () => {
    const { node, note, where } = setup()
    expect(note.stage.value).toBe('new')
    note.text.value = '# Ideas'
    node.put('notes/ideas.md', 'someone else')
    expect((await note.save(PLACE))?.kind).toBe('taken')
    expect(node.writes).toBe(0)
    node.files.clear()
    expect((await note.save(PLACE))?.kind).toBe('saved')
    expect(where.value).toEqual(PLACE)
    expect(node.files.get('notes/ideas.md')?.text).toBe('# Ideas')
    expect(window.localStorage.getItem('draft:w1')).toBeNull()
  })

  it('saves to the same file later and keeps the text when the node refuses', async () => {
    const node = fakeNode()
    node.put('notes/ideas.md', 'first')
    const { note } = setup(node, PLACE)
    await settled()
    expect(note.text.value).toBe('first')
    note.text.value = 'second'
    expect((await note.save())?.kind).toBe('saved')
    expect(node.files.get('notes/ideas.md')?.text).toBe('second')
    node.refuse = true
    note.text.value = 'third'
    const refused = await note.save()
    expect(refused?.kind).toBe('refused')
    expect(note.text.value).toBe('third')
    expect(JSON.parse(window.localStorage.getItem('draft:w1')!).text).toBe('third')
  })

  it('never sends an unconfirmed save again by itself and later sees that it arrived', async () => {
    const node = fakeNode()
    node.put('notes/ideas.md', 'first')
    const { note } = setup(node, PLACE)
    await settled()
    node.silent = true
    note.text.value = 'second'
    expect((await note.save())?.kind).toBe('unconfirmed')
    await settled()
    expect(node.writes).toBe(1)
    node.silent = false
    expect((await note.save())?.kind).toBe('saved')
    expect(node.writes).toBe(1)
  })

  it('does not write over a file changed elsewhere until the person chooses', async () => {
    const node = fakeNode()
    node.put('notes/ideas.md', 'first')
    const { note } = setup(node, PLACE)
    await settled()
    node.put('notes/ideas.md', 'from another tab')
    note.text.value = 'mine'
    const found = await note.save()
    expect(found?.kind).toBe('conflict')
    expect(node.files.get('notes/ideas.md')?.text).toBe('from another tab')
    expect(note.text.value).toBe('mine')
    expect((await note.keepMine())?.kind).toBe('saved')
    expect(node.files.get('notes/ideas.md')?.text).toBe('mine')
    node.put('notes/ideas.md', 'again elsewhere')
    note.text.value = 'mine twice'
    await note.save()
    note.takeTheirs()
    expect(note.text.value).toBe('again elsewhere')
    expect(note.dirty.value).toBe(false)
  })

  it('shows the typed text again after a reload in the middle', async () => {
    const node = fakeNode()
    node.put('notes/ideas.md', 'first')
    const before = setup(node, PLACE)
    await settled()
    before.note.text.value = 'typed, not saved'
    const after = setup(node, PLACE)
    await settled()
    expect(after.note.text.value).toBe('typed, not saved')
    expect(after.note.restored.value).toBe(true)
  })

  it('drops an answer for an older scope and says which read failed', async () => {
    const node = fakeNode()
    node.put('notes/ideas.md', 'first')
    let release: () => void = () => {}
    const slow = { ...node.io, read: (place: NotePlace) => new Promise<string>((resolve) => (release = () => resolve(`old ${place.key}`))) }
    const where = ref<NotePlace | null>(PLACE)
    const scope = ref<string | null>('api|lena|1|plant')
    const note = useNoteFile({ place: where, scope, draftKey: ref('draft:w2'), io: slow, placed: () => {} })
    await settled()
    scope.value = null
    await settled()
    release()
    await settled()
    expect(note.text.value).toBe('')
    expect(note.stage.value).toBe('loading')
    const gone = setup(fakeNode(), PLACE, 'draft:w3')
    await settled()
    expect(gone.note.stage.value).toBe('unreadable')
    expect(gone.note.failure.value?.kind).toBe('gone')
  })
})

describe('note names and rights', () => {
  it('names a note by its first line or by the day', () => {
    expect(proposeName('# Field trial, week 3\nmore', new Date('2026-11-29T10:00:00Z'))).toBe('field-trial-week-3.md')
    expect(proposeName('  \n', new Date('2026-11-29T10:00:00Z'))).toBe('note-2026-11-29.md')
    expect(folderKey(' notes//2026 ')).toBe('notes/2026/')
    expect(folderKey('')).toBe('')
  })

  it('finds WRITE below the group data only where a role grants it', () => {
    const data = '/realm/g/plant/data'
    const role = (permissions: Record<string, string>) => ({ role_id: 'r', name: 'r', permissions })
    expect(writesBelow([role({ '/realm/g/plant/**': 'Write' })], data)).toBe(true)
    expect(writesBelow([role({ '/realm/g/plant/data/n1/raw/**': 'Write' })], data)).toBe(true)
    expect(writesBelow([role({ '/realm/g/plant/**': 'Read' })], data)).toBe(false)
    expect(writesBelow([role({ '/realm/g/soil/**': 'Write' })], data)).toBe(false)
  })
})
