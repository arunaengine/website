// A Note on the Desk is a Markdown file in a bucket the person picks, read and saved on the node that
// holds it. Typed text waits in this browser until a save is confirmed; a save is sent once and a
// file changed elsewhere since it was read is never written over without the person's choice.
import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import type { ApiRole } from '@/lib/api'
import { s3ErrorMessage } from '@/composables/s3/errors'
import { readFailure, type ReadFailure } from './reading'

/** Where a note is kept: always on the node that holds the bucket. */
export interface NotePlace {
  nodeId: string
  bucket: string
  key: string
}

/** What a read of the file says about the version it holds. */
export interface NoteHead {
  version: string | null
  etag: string | null
}

/** The node calls a note makes; bound to the session and the group by the caller. */
export interface NoteIo {
  head: (place: NotePlace) => Promise<NoteHead>
  read: (place: NotePlace) => Promise<string>
  write: (place: NotePlace, text: string) => Promise<{ version: string | null }>
}

/** What the last save ended in. Only `saved` is a confirmed write. */
export type NoteSaved =
  | { kind: 'saved' }
  | { kind: 'taken' }
  | { kind: 'refused'; message: string }
  | { kind: 'unsent'; failure: ReadFailure; message: string }
  | { kind: 'unconfirmed' }
  | { kind: 'conflict'; theirs: string; head: NoteHead }
  | { kind: 'deleted' }

interface Base {
  text: string
  head: NoteHead
}

interface Draft {
  text: string
  key: string | null
}

const keyOf = (place: NotePlace | null) => (place ? `${place.nodeId}/${place.bucket}/${place.key}` : null)
const same = (left: NoteHead, right: NoteHead) =>
  left.version && right.version ? left.version === right.version : Boolean(left.etag) && left.etag === right.etag

function readDraft(key: string | null): Draft | null {
  if (!key) return null
  try {
    const found = JSON.parse(window.localStorage.getItem(key) ?? 'null') as Draft | null
    return found && typeof found.text === 'string' ? found : null
  } catch {
    return null
  }
}

/** The key of a note window's text that waits in this browser for a save. */
export const noteDraftKey = (apiBase: string, userId: string, windowId: string) => `aruna.workbench.note:${apiBase}:${userId}:${windowId}`

// How often the assistant put a text into each note window, so an open window reads it again.
const drafted = shallowRef(new Map<string, number>())
export const draftedAt = (windowId: string) => drafted.value.get(windowId) ?? 0

/** Puts a text into a note window as typed text that waits for the person's save. */
export function putNoteDraft(key: string, windowId: string, text: string, place: NotePlace | null) {
  writeDraft(key, { text, key: keyOf(place) })
  drafted.value = new Map(drafted.value).set(windowId, draftedAt(windowId) + 1)
}

function writeDraft(key: string | null, draft: Draft | null) {
  if (!key) return
  try {
    if (draft) window.localStorage.setItem(key, JSON.stringify(draft))
    else window.localStorage.removeItem(key)
  } catch {
    // Storage may be off in a private window; the text then lives only in this tab.
  }
}

/**
 * The text of one note window and its saves. `scope` names the account, group and API base the
 * reads belong to (null while signed out); an answer for an older scope or place is dropped.
 */
export function useNoteFile(options: {
  place: Readonly<Ref<NotePlace | null>>
  scope: Readonly<Ref<string | null>>
  draftKey: Readonly<Ref<string | null>>
  io: NoteIo
  placed: (place: NotePlace) => void
}) {
  const { io } = options
  const text = ref('')
  const base = shallowRef<Base | null>(null)
  const stage = ref<'new' | 'loading' | 'ready' | 'unreadable'>('new')
  const failure = shallowRef<{ kind: ReadFailure; message: string } | null>(null)
  const sending = ref(false)
  const outcome = shallowRef<NoteSaved | null>(null)
  /** The text shown is from this browser and not in the file yet. */
  const restored = ref(false)
  const dirty = computed(() => (base.value ? text.value !== base.value.text : text.value.trim() !== ''))
  let generation = 0
  let loaded: string | null = null

  async function load() {
    const run = ++generation
    const place = options.place.value
    const draft = readDraft(options.draftKey.value)
    base.value = null
    failure.value = null
    outcome.value = null
    loaded = `${options.scope.value}|${keyOf(place)}`
    if (!place) {
      stage.value = 'new'
      text.value = draft && draft.key === null ? draft.text : ''
      restored.value = Boolean(text.value)
      return
    }
    stage.value = 'loading'
    if (!options.scope.value) return
    try {
      const head = await io.head(place)
      const remote = await io.read(place)
      if (run !== generation) return
      base.value = { text: remote, head }
      const mine = draft && draft.key === keyOf(place) && draft.text !== remote ? draft.text : null
      text.value = mine ?? remote
      restored.value = mine !== null
      if (mine === null) writeDraft(options.draftKey.value, null)
      stage.value = 'ready'
    } catch (error) {
      if (run !== generation) return
      failure.value = { kind: readFailure(error), message: s3ErrorMessage(error, place.bucket) }
      stage.value = 'unreadable'
    }
  }

  watch(
    [() => keyOf(options.place.value), options.scope],
    () => {
      // The place a first save just stored needs no new read.
      if (`${options.scope.value}|${keyOf(options.place.value)}` === loaded) return
      void load()
    },
    { immediate: true },
  )

  // Every change waits in this browser until the file holds it, also across a reload.
  watch(text, (value) => {
    if (stage.value === 'loading' || stage.value === 'unreadable') return
    const key = keyOf(options.place.value)
    writeDraft(options.draftKey.value, dirty.value ? { text: value, key } : null)
    if (!dirty.value) restored.value = false
  }, { flush: 'sync' })

  const done = (run: number, result: NoteSaved) => {
    if (run === generation) outcome.value = result
    return result
  }

  // Sent once. A failure without an answer is not confirmed and is never sent again by itself.
  async function send(run: number, place: NotePlace, typed: string, first: boolean): Promise<NoteSaved> {
    let written: { version: string | null }
    try {
      written = await io.write(place, typed)
    } catch (error) {
      if (readFailure(error) === 'offline') return done(run, { kind: 'unconfirmed' })
      const message = readFailure(error) === 'denied' ? 'The node refused the save: you may not write in this folder.' : s3ErrorMessage(error, place.bucket)
      return done(run, { kind: 'refused', message })
    }
    let head: NoteHead = { version: written.version, etag: null }
    try {
      head = await io.head(place)
    } catch {
      // The write is confirmed; the version it gave is enough to notice a later change.
    }
    if (run !== generation) return { kind: 'saved' }
    base.value = { text: typed, head }
    if (first) {
      loaded = `${options.scope.value}|${keyOf(place)}`
      options.placed(place)
      stage.value = 'ready'
    }
    if (text.value === typed) {
      writeDraft(options.draftKey.value, null)
      restored.value = false
    }
    return done(run, { kind: 'saved' })
  }

  /** Saves the text; the first save names the place, later ones check the file did not change. */
  async function save(target?: NotePlace): Promise<NoteSaved | null> {
    const place = options.place.value ?? target ?? null
    if (!place || sending.value) return null
    const run = generation
    const typed = text.value
    const first = !options.place.value
    sending.value = true
    outcome.value = null
    try {
      let head: NoteHead | null = null
      try {
        head = await io.head(place)
      } catch (error) {
        const kind = readFailure(error)
        if (kind !== 'gone') return done(run, { kind: 'unsent', failure: kind, message: s3ErrorMessage(error, place.bucket) })
      }
      if (first && head) return done(run, { kind: 'taken' })
      if (!first && base.value && !head) return done(run, { kind: 'deleted' })
      if (!first && base.value && head && !same(head, base.value.head)) {
        const theirs = await io.read(place)
        // An earlier save that was not confirmed did arrive.
        if (theirs === typed) {
          if (run === generation) base.value = { text: typed, head }
          if (text.value === typed) writeDraft(options.draftKey.value, null)
          return done(run, { kind: 'saved' })
        }
        return done(run, { kind: 'conflict', theirs, head })
      }
      return await send(run, place, typed, first)
    } catch (error) {
      return done(run, { kind: 'unsent', failure: readFailure(error), message: s3ErrorMessage(error, place.bucket) })
    } finally {
      sending.value = false
    }
  }

  /** After a conflict or a deletion elsewhere: the person chose to write their text. */
  async function keepMine(): Promise<NoteSaved | null> {
    const place = options.place.value
    if (!place || sending.value) return null
    sending.value = true
    outcome.value = null
    try {
      return await send(generation, place, text.value, false)
    } finally {
      sending.value = false
    }
  }

  /** After a conflict: the person chose the file's text over their own. */
  function takeTheirs() {
    const found = outcome.value
    if (found?.kind !== 'conflict') return
    base.value = { text: found.theirs, head: found.head }
    text.value = found.theirs
    writeDraft(options.draftKey.value, null)
    restored.value = false
    outcome.value = null
  }

  return { text, stage, failure, sending, outcome, restored, dirty, load, save, keepMine, takeTheirs }
}

/** A file name from the note's first line, or one with the day; always ending in `.md`. */
export function proposeName(text: string, now: Date): string {
  const first = text.split('\n').map((line) => line.replace(/^[#>\-*\s]+/, '').trim()).find(Boolean) ?? ''
  const words = first.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '')
  return `${words || `note-${now.toISOString().slice(0, 10)}`}.md`
}

/** A folder key ends with one `/` and has no empty parts. */
export function folderKey(folder: string): string {
  const parts = folder.split('/').map((part) => part.trim()).filter(Boolean)
  return parts.length ? `${parts.join('/')}/` : ''
}

/** WRITE on `path` or any path below the group's data, through the caller's own roles. */
export function writesBelow(roles: readonly ApiRole[], path: string): boolean {
  return roles.some((role) => Object.entries(role.permissions).some(([key, level]) => {
    if (level.toLowerCase() !== 'write') return false
    if (key === path || key.startsWith(`${path}/`)) return true
    return key.endsWith('/**') && (path === key.slice(0, -3) || path.startsWith(`${key.slice(0, -3)}/`))
  }))
}
