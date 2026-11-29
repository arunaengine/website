// The new applet while it is built: the spec, its name and place, the way it is built, what exists on
// the node so far and the file it shows. It stays in this browser tab until it is made, so a reload
// keeps it; the file is read again from its bucket. Reads stay bound to the session and the group.
import { computed, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import { sessionEpoch } from '@/composables/aruna/state'
import { useS3 } from '@/composables/useS3'
import { NOTHING_MADE, type Made } from '@/lib/applets/making'
import { newSpec, type AppletSpec, type FileSource } from '@/lib/applets/spec'
import { NEW_DATASET, type BuilderState } from '@/lib/applets/steps'
import { MAX_FILE_BYTES, readTable, type FileTable } from '@/lib/applets/table'
import { formatBinary } from '@/lib/utils'

export type BuildWay = 'hand' | 'guided'

export interface BuilderDraft extends BuilderState {
  way: BuildWay
  /** The open part of the form and the furthest part reached. */
  open: number
  reach: number
  /** The address was typed, so a new name no longer changes it. */
  slugTyped: boolean
  /** The chat of this applet; the same token returns to the same conversation. */
  chat: string
  made: Made
  /** The states before each change the assistant applied, newest last. */
  undo: BuilderState[]
}

const KEY = 'aruna.appletBuilder.'

function fresh(): BuilderDraft {
  return { spec: newSpec(), name: '', slug: '', dataset: NEW_DATASET, node: null, way: 'hand', open: 0, reach: 0, slugTyped: false, chat: Math.random().toString(36).slice(2, 10), made: { ...NOTHING_MADE }, undo: [] }
}

function stored(group: string): BuilderDraft {
  try {
    const raw = window.sessionStorage.getItem(KEY + group)
    return raw ? { ...fresh(), ...(JSON.parse(raw) as Partial<BuilderDraft>) } : fresh()
  } catch {
    return fresh()
  }
}

export const snapshot = (draft: BuilderState): BuilderState => JSON.parse(JSON.stringify({ spec: draft.spec, name: draft.name, slug: draft.slug, dataset: draft.dataset, node: draft.node }))

export type ReadState = 'none' | 'reading' | 'ready' | 'failed'

export function useBuilder(groupId: Ref<string>) {
  const s3 = useS3()
  const draft = reactive<BuilderDraft>(stored(groupId.value))
  const table = shallowRef<FileTable | null>(null)
  const readState = ref<ReadState>('none')
  const readError = ref<string | null>(null)
  let readGeneration = 0

  watch(draft, (value) => {
    try {
      window.sessionStorage.setItem(KEY + groupId.value, JSON.stringify(value))
    } catch {
      // Without storage the draft lives as long as the page.
    }
  }, { deep: true })

  watch(groupId, (group) => {
    Object.assign(draft, stored(group))
    void loadFile(draft.spec.source?.type === 'file' ? draft.spec.source : null)
  })

  /** Reads a CSV or TSV file through a session of the node that holds its bucket. */
  async function readFile(source: FileSource): Promise<FileTable | string> {
    const group = groupId.value
    const reference = await s3.referenceForNode(source.node, group)
    const head = await s3.headObject(source.bucket, source.key, source.node, undefined, reference)
    if ((head.size ?? 0) > MAX_FILE_BYTES) return `${source.key} holds ${formatBinary(head.size ?? 0)}. The builder reads files of up to ${formatBinary(MAX_FILE_BYTES)}.`
    return readTable(await s3.getObjectText(source.bucket, source.key, source.node, undefined, reference), source.key)
  }

  /** Reads the file a spec shows; an answer for an older file, group or session is dropped. */
  async function loadFile(source: FileSource | null): Promise<FileTable | string | null> {
    const id = ++readGeneration
    const epoch = sessionEpoch.value
    table.value = null
    readError.value = null
    if (!source) {
      readState.value = 'none'
      return null
    }
    readState.value = 'reading'
    try {
      const read = await readFile(source)
      if (id !== readGeneration || epoch !== sessionEpoch.value) return null
      if (typeof read === 'string') {
        readState.value = 'failed'
        readError.value = read
      } else {
        table.value = read
        readState.value = 'ready'
      }
      return read
    } catch {
      if (id !== readGeneration) return null
      readState.value = 'failed'
      readError.value = `${source.key} could not be read from ${source.bucket}. The node that holds it did not answer.`
      return readError.value
    }
  }

  /** Keeps a file read for a proposal that was taken, in place of any read still under way. */
  function keepTable(read: FileTable) {
    readGeneration++
    table.value = read
    readError.value = null
    readState.value = 'ready'
  }

  /** Takes a new state; a change by the assistant can be taken back with Undo. */
  function apply(next: Partial<BuilderState>, by: 'hand' | 'assistant' = 'hand') {
    if (by === 'assistant') draft.undo.push(snapshot(draft))
    if (next.spec) draft.spec = next.spec as AppletSpec
    if (next.name !== undefined) draft.name = next.name
    if (next.slug !== undefined) draft.slug = next.slug
    if (next.dataset !== undefined) draft.dataset = next.dataset
    if (next.node !== undefined) draft.node = next.node
  }

  function undo(): boolean {
    const last = draft.undo.pop()
    if (!last) return false
    const before = draft.spec.source
    Object.assign(draft, last)
    if (JSON.stringify(before) !== JSON.stringify(draft.spec.source)) void loadFile(draft.spec.source?.type === 'file' ? draft.spec.source : null)
    return true
  }

  function discard() {
    try {
      window.sessionStorage.removeItem(KEY + groupId.value)
    } catch {
      // Nothing was kept.
    }
    Object.assign(draft, fresh())
    void loadFile(null)
  }

  /** Whether the person has begun, so leaving would lose work. */
  const started = computed(() => Boolean(draft.spec.kind || draft.name || draft.made.applet))

  void loadFile(draft.spec.source?.type === 'file' ? draft.spec.source : null)

  return { draft, table, readState, readError, loadFile, readFile, keepTable, apply, undo, discard, started }
}

export type Builder = ReturnType<typeof useBuilder>
