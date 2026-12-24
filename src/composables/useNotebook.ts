// The open notebook: the document in the workspace bucket, the unsaved copy in
// this browser, and the cell edits the view makes. The session lives next door
// in useNotebookSession.
import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { isS3AuthError, useS3 } from '@/composables/useS3'
import type { S3SessionReference } from '@/composables/s3/session'
import {
  AUTOSAVE_DELAY_MS,
  NEW_MOUNT,
  autosaveDue,
  clearWorkingCopy,
  notebookName,
  readWorkingCopy,
  writeWorkingCopy,
} from '@/lib/notebook/document'
import {
  cellType,
  emptyNotebook,
  newCell,
  parseNotebook,
  serializeNotebook,
  type CellAruna,
  type CellInputRef,
  type CellKind,
  type Notebook,
  type NotebookAruna,
  type NotebookCell,
  type NotebookCellType,
  type NotebookOutput,
} from '@/lib/notebook/nbformat'
import { blake3 } from 'hash-wasm'
import { contentIdentityFromBlake3 } from '@/lib/contentIdentity'
import { snapshotCrate } from '@/lib/notebook/capture'
import { trailing } from '@/lib/throttle'
import { errorMessage } from '@/lib/utils'

export const NOTEBOOK_CONTENT_TYPE = 'application/x-ipynb+json'

const CHANGED_ELSEWHERE =
  'This notebook was changed elsewhere after you opened it, so your changes are not saved. Press Save to replace the other version.'

export interface NotebookSeed {
  runtime: string
  group_id: string
}

/** Where the open document was read, and what is stored there as far as this page knows. */
interface NotebookSource {
  scope: string
  bucket: string
  key: string
  nodeId: string | null
  groupId: string
  /** The ETag a save replaces: null when nothing is stored, undefined when that is unknown. */
  etag?: string | null
  /** The text read or saved last. */
  text?: string
  /** A text that was sent and got no answer, so it may be stored. */
  sent?: string
  /** The text of the unsaved copy this page keeps in the browser. */
  kept?: string
}

/** A read that found no object; a new notebook starts empty instead. */
export function missingObject(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const shape = error as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } }
  const code = shape.Code ?? shape.name
  return code === 'NoSuchKey' || code === 'NotFound' || shape.$metadata?.httpStatusCode === 404
}

/** `nodeId`: the node holding the bucket; null is the connected node. */
export function createNotebook(bucket: Ref<string>, key: Ref<string>, seed: () => NotebookSeed, nodeId: Ref<string | null> = ref(null)) {
  const s3 = useS3()
  const { apiBaseUrl, currentUser, nodeInfo, createMetadata } = useAruna()
  const scope = computed(() => JSON.stringify([
    apiBaseUrl.value, currentUser.value?.id, nodeInfo.value?.node.realm_id, nodeInfo.value?.node.peer_id,
  ]))
  const generation = ref(0)
  const notebook = ref<Notebook | null>(null)
  const loading = ref(false)
  const loadError = ref<string | null>(null)
  /** The read was refused, so another group may still open this notebook. */
  const loadDenied = ref(false)
  const saving = ref(false)
  const saveError = ref<string | null>(null)
  /** Somebody else saved this notebook since; nothing is written until the person says so. */
  const conflict = ref(false)
  /** When the last edit happened; null once everything is saved. */
  const changedAt = ref<number | null>(null)
  const lastSavedMs = ref(0)
  const isNew = ref(false)

  const name = computed(() => notebookName(key.value))
  const cells = computed<NotebookCell[]>(() => notebook.value?.cells ?? [])
  const meta = computed<NotebookAruna | null>(() => notebook.value?.metadata.aruna ?? null)
  const dirty = computed(() => changedAt.value !== null)

  // A running cell changes the document on every output line, so the copy is
  // written on a trailing timer. Every edit carries where its document came
  // from: the page may show another notebook by the time the timer fires.
  let loadedFrom: NotebookSource | null = null
  let pending: { source: NotebookSource; doc: Notebook; changedAt: number } | null = null
  const copy = trailing(() => {
    if (!pending) return
    const { source, doc, changedAt } = pending
    const text = serializeNotebook(doc)
    writeWorkingCopy(source.scope, source.bucket, source.key, text, changedAt, source.etag, source.kept)
    source.kept = text
    pending = null
  }, 1_000)
  function dropPending() {
    copy.cancel()
    pending = null
  }
  // Every change is saved two seconds after the last one; every PUT is a
  // kept version, so nothing waits for a manual save.
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  function cancelSave() {
    if (saveTimer !== null) clearTimeout(saveTimer)
    saveTimer = null
  }
  function scheduleSave() {
    cancelSave()
    saveTimer = setTimeout(() => {
      saveTimer = null
      if (changedAt.value !== null) void save()
    }, AUTOSAVE_DELAY_MS)
  }
  function invalidate() {
    copy.flush()
    cancelSave()
    // Edits from the last two seconds go out with the page or the route.
    if (changedAt.value !== null) void save()
    generation.value += 1
    loadedFrom = null
    notebook.value = null
    changedAt.value = null
    saving.value = false
    loading.value = false
    saveError.value = null
    conflict.value = false
  }
  watch([scope, bucket, key, nodeId], invalidate, { flush: 'sync' })
  onScopeDispose(invalidate)

  // Counted, not timed: two edits in the same millisecond must still differ.
  let changeCount = 0

  function markChanged() {
    const doc = notebook.value
    if (!doc || !loadedFrom) return
    changeCount += 1
    changedAt.value = Date.now()
    pending = { source: loadedFrom, doc, changedAt: changedAt.value }
    copy.schedule()
    scheduleSave()
  }

  async function load(): Promise<void> {
    invalidate()
    const request = generation.value
    const defaults = { version: 1 as const, workspace_bucket: bucket.value, ...seed() }
    const connected = nodeInfo.value?.node.peer_id ?? null
    const holder = nodeId.value ?? connected
    const target = {
      // Another node may hold a notebook of the same bucket and key.
      scope: holder === connected ? scope.value : JSON.stringify([scope.value, holder]),
      bucket: bucket.value, key: key.value, nodeId: holder, groupId: defaults.group_id,
    }
    loading.value = true
    loadError.value = null
    loadDenied.value = false
    try {
      await s3.activateContext(target.nodeId, target.groupId)
      if (request !== generation.value) return
      const reference = s3.referenceForContext(target.nodeId, target.groupId)
      if (!reference) throw new Error('The notebook storage session is unavailable.')
      // Read before the text, so a save in between shows as a change and never as known.
      const etag = await storedTag(target, reference).catch(() => undefined)
      if (request !== generation.value) return
      let text: string | null = null
      let missing = false
      try {
        text = await s3.getObjectText(target.bucket, target.key, target.nodeId, undefined, reference)
      } catch (error) {
        if (!missingObject(error)) throw error
        missing = true
      }
      if (request !== generation.value) return
      // The crash buffer of this browser wins unless it is what is stored.
      clearWorkingCopy(target.scope, target.bucket, target.key, text ?? '')
      const unsaved = readWorkingCopy(target.scope, target.bucket, target.key)
      isNew.value = missing
      // The bucket was opened as this group; a stored id of a group that is
      // gone would refuse the kernel start.
      const opened = (doc: Notebook) => {
        if (defaults.group_id) doc.metadata.aruna.group_id = defaults.group_id
        return doc
      }
      notebook.value = opened(text === null ? emptyNotebook({ ...defaults, mount: NEW_MOUNT }) : parseNotebook(text, defaults))
      // Everything this document does later happens where it was read from.
      loadedFrom = { ...target, etag: missing ? null : etag, text: text ?? '' }
      lastSavedMs.value = Date.now()
      changedAt.value = null
      if (!unsaved) return
      try {
        notebook.value = opened(parseNotebook(unsaved.text))
        // By themselves the edits replace only the version they began from.
        loadedFrom = { ...target, etag: unsaved.base_etag, kept: unsaved.text }
        changedAt.value = unsaved.changed_at_ms || Date.now()
        void save()
      } catch {
        clearWorkingCopy(target.scope, target.bucket, target.key, unsaved.text)
      }
    } catch (error) {
      if (request !== generation.value) return
      loadError.value = errorMessage(error)
      loadDenied.value = isS3AuthError(error) || !target.groupId
    } finally {
      if (request === generation.value) loading.value = false
    }
  }

  /** The stored ETag, null when nothing is stored. A weak one is no condition, so it counts as unknown. */
  async function storedTag(target: NotebookSource, reference: S3SessionReference): Promise<string | null | undefined> {
    try {
      const { etag } = await s3.headObject(target.bucket, target.key, target.nodeId, undefined, reference)
      return etag?.startsWith('W/') ? undefined : etag
    } catch (error) {
      if (missingObject(error)) return null
      throw error
    }
  }

  /** Writes only over what this page read or wrote, which the node checks; false when something else is stored. */
  async function write(target: NotebookSource, reference: S3SessionReference, text: string, replace: boolean): Promise<boolean> {
    // A text that got no answer may be stored, so the next one is not sent before a look.
    let look = !replace && (target.etag === undefined || target.sent !== undefined)
    for (let turn = 0; turn < 2; turn += 1) {
      if (look) {
        const etag = await storedTag(target, reference)
        // The ETag the edits began from is still there, so nothing was written since.
        if (etag === undefined || etag !== target.etag) {
          const stored = etag === null ? '' : await s3.getObjectText(target.bucket, target.key, target.nodeId, undefined, reference)
          if (![target.text, target.sent, text].includes(stored)) return false
        }
        target.etag = etag
      }
      try {
        const { etag } = await s3.putTextObject(target.bucket, target.key, text, NOTEBOOK_CONTENT_TYPE, target.nodeId, reference, replace ? undefined : target.etag)
        Object.assign(target, { etag, text, sent: undefined })
        return true
      } catch (error) {
        look = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode === 412
        if (look) continue
        target.sent = text
        throw error
      }
    }
    return false
  }

  /** `replace`: the person chose to write over a version saved elsewhere. */
  async function save(replace = false): Promise<boolean> {
    const doc = notebook.value
    if (!doc || saving.value || !loadedFrom || (conflict.value && !replace)) return false
    const target = loadedFrom
    const request = generation.value
    saving.value = true
    saveError.value = null
    // What was written is the document as it stood when the save started.
    const sent = serializeNotebook(doc)
    const changedBefore = changeCount
    try {
      let reference = s3.referenceForContext(target.nodeId, target.groupId)
      if (!reference) {
        await s3.activateContext(target.nodeId, target.groupId)
        if (request !== generation.value) return false
        reference = s3.referenceForContext(target.nodeId, target.groupId)
      }
      if (!reference) throw new Error('The notebook storage session is unavailable.')
      if (!(await write(target, reference, sent, replace))) {
        if (request !== generation.value) return false
        conflict.value = true
        throw new Error(CHANGED_ELSEWHERE)
      }
      // What is stored needs no copy, also when the page shows something else by now.
      clearWorkingCopy(target.scope, target.bucket, target.key, sent)
      if (request !== generation.value) {
        // An edit made during the save goes out with the page too.
        const last = serializeNotebook(doc)
        if (last === sent) return false
        // Its copy begins from the save that just ended, should this one fail.
        writeWorkingCopy(target.scope, target.bucket, target.key, last, Date.now(), target.etag, target.kept)
        if (await write(target, reference, last, false)) clearWorkingCopy(target.scope, target.bucket, target.key, last)
        return false
      }
      conflict.value = false
      lastSavedMs.value = Date.now()
      isNew.value = false
      // An edit made during the save keeps the notebook unsaved.
      if (changeCount === changedBefore) {
        changedAt.value = null
        dropPending()
        clearWorkingCopy(target.scope, target.bucket, target.key, target.kept)
      } else {
        // The copy of that edit now begins from this save.
        markChanged()
      }
      return true
    } catch (error) {
      if (request !== generation.value) return false
      saveError.value = errorMessage(error)
      return false
    } finally {
      if (request === generation.value) saving.value = false
    }
  }

  /** Saves a notebook that changed and has been quiet since; a retry path. */
  async function autosave(): Promise<void> {
    if (!autosaveDue(changedAt.value, Date.now())) return
    await save()
  }

  /** Saves waiting edits now, before a kernel start, a capture or page leave. */
  async function flushSave(): Promise<boolean> {
    cancelSave()
    return changedAt.value === null ? true : save()
  }

  function patchMeta(patch: Partial<NotebookAruna>): void {
    const doc = notebook.value
    if (!doc) return
    doc.metadata.aruna = { ...doc.metadata.aruna, ...patch }
    markChanged()
  }

  function cellById(id: string): NotebookCell | undefined {
    return notebook.value?.cells.find((cell) => cell.id === id)
  }

  function addCell(kind: CellKind, index?: number, source = '', aruna?: CellAruna): NotebookCell {
    const doc = notebook.value
    const cell = newCell(kind, source)
    if (aruna) cell.metadata.aruna = aruna
    if (doc) {
      const at = index === undefined ? doc.cells.length : Math.max(0, Math.min(index, doc.cells.length))
      doc.cells.splice(at, 0, cell)
      markChanged()
    }
    return cell
  }

  function setCellType(id: string, type: NotebookCellType): void {
    const cell = cellById(id)
    if (!cell || cellType(cell) === type) return
    if (type === 'pipeline' && cell.source.trim() && cellType(cell) !== 'pipeline') return
    const source = cellType(cell) === 'bash' ? cell.source.replace(/^%%bash\r?\n?/, '') : cell.source
    cell.cell_type = type === 'pipeline' ? 'raw' : type === 'bash' ? 'code' : type
    cell.source = type === 'bash' ? `%%bash\n${source}` : source
    cell.outputs = []
    cell.execution_count = null
    if (type === 'pipeline') cell.metadata.aruna = { ...cell.metadata.aruna, kind: 'pipeline' }
    else if (cell.metadata.aruna?.kind === 'pipeline') delete cell.metadata.aruna.kind
    markChanged()
  }

  function addAttachment(id: string, name: string, data: string): void {
    const cell = cellById(id)
    if (!cell || cell.cell_type !== 'markdown') return
    let attachment = name
    while (cell.attachments?.[attachment]) attachment = `${crypto.randomUUID()}-${name}`
    cell.attachments = { ...cell.attachments, [attachment]: { 'image/png': data } }
    cell.source += `${cell.source ? '\n\n' : ''}![${name.replace(/[\[\]\\]/g, '\\$&')}](attachment:${encodeURIComponent(attachment)})`
    markChanged()
  }

  async function capture(): Promise<string> {
    if (!notebook.value || !loadedFrom || !currentUser.value) throw new Error('Load a notebook before capturing it.')
    const target = loadedFrom
    const request = generation.value
    const current = () => request === generation.value && loadedFrom === target
    const text = serializeNotebook(notebook.value)
    const title = name.value
    const author = currentUser.value.id
    const id = crypto.randomUUID()
    const snapshotKey = `notebooks/captures/${id}.ipynb`
    const started = new Date().toISOString()
    const hash = await blake3(text)
    if (!current()) throw new Error('The notebook changed before capture.')
    let reference = s3.referenceForContext(target.nodeId, target.groupId)
    if (!reference) {
      await s3.activateContext(target.nodeId, target.groupId)
      if (!current()) throw new Error('The notebook changed before capture.')
      reference = s3.referenceForContext(target.nodeId, target.groupId)
    }
    if (!reference) throw new Error('The notebook storage session is unavailable.')
    const saved = await s3.putTextObject(target.bucket, snapshotKey, text, NOTEBOOK_CONTENT_TYPE, target.nodeId, reference)
    if (!current()) throw new Error('The notebook changed during capture.')
    if (!saved.versionId) throw new Error('The snapshot was stored without a version, so its Run was not created.')
    const identity = contentIdentityFromBlake3(hash)
    if (identity.status !== 'resolved') throw new Error('The snapshot content identity is unavailable.')
    const result = await createMetadata({
      group_id: target.groupId, path: `captures/notebooks/${id}`, public: false,
      rocrate: snapshotCrate({ id, name: title, author, started, finished: new Date().toISOString(), contentId: identity.id, contentUrl: `s3://${target.bucket}/${snapshotKey}?versionId=${encodeURIComponent(saved.versionId)}`, bytes: new TextEncoder().encode(text).byteLength }),
    })
    if (!current()) throw new Error('The notebook changed after capture.')
    return result.document_id
  }

  function removeCell(id: string): void {
    const doc = notebook.value
    if (!doc) return
    doc.cells = doc.cells.filter((cell) => cell.id !== id)
    if (!doc.cells.length) doc.cells.push(newCell('code'))
    if (activeCellId.value === id) activeCellId.value = ''
    markChanged()
  }

  function moveCell(id: string, offset: number): void {
    const doc = notebook.value
    if (!doc) return
    const index = doc.cells.findIndex((cell) => cell.id === id)
    const next = index + offset
    if (index < 0 || next < 0 || next >= doc.cells.length) return
    const [cell] = doc.cells.splice(index, 1)
    doc.cells.splice(next, 0, cell)
    markChanged()
  }

  function setSource(id: string, source: string): void {
    const cell = cellById(id)
    if (!cell || cell.source === source) return
    cell.source = source
    markChanged()
  }

  function clearOutputs(id: string): void {
    const cell = cellById(id)
    if (!cell) return
    cell.outputs = []
    cell.execution_count = null
    markChanged()
  }

  function appendOutput(id: string, output: NotebookOutput): void {
    const cell = cellById(id)
    if (!cell) return
    cell.outputs = [...cell.outputs, output]
    markChanged()
  }

  /** The cell the page acts on: staged files are recorded on it. */
  const activeCellId = ref('')

  function selectCell(id: string): void {
    activeCellId.value = id
  }

  /** Records the files that were staged for one cell. */
  function noteCellInputs(id: string, inputs: CellInputRef[]): void {
    const cell = cellById(id)
    if (!cell || !inputs.length) return
    const known = cell.metadata.aruna?.inputs ?? []
    cell.metadata.aruna = { ...cell.metadata.aruna, inputs: [...known, ...inputs] }
    markChanged()
  }

  /** Records what the session reported about one run of a cell. */
  function noteCellRun(
    id: string,
    run: { execution_count?: number; started_at_ms?: number; finished_at_ms?: number; job_id?: string },
  ): void {
    const cell = cellById(id)
    if (!cell) return
    if (run.execution_count !== undefined) cell.execution_count = run.execution_count
    cell.metadata.aruna = { ...cell.metadata.aruna, ...run }
    markChanged()
  }

  return {
    scope,
    generation,
    bucket,
    key,
    nodeId,
    name,
    notebook,
    cells,
    meta,
    loading,
    loadError,
    loadDenied,
    saving,
    saveError,
    conflict,
    dirty,
    changedAt,
    lastSavedMs,
    isNew,
    load,
    save,
    autosave,
    flushSave,
    /** Writes a pending working copy now, before leaving the page. */
    flushCopy: () => copy.flush(),
    markChanged,
    patchMeta,
    cellById,
    activeCellId,
    selectCell,
    noteCellInputs,
    addCell,
    removeCell,
    setCellType,
    addAttachment,
    capture,
    moveCell,
    setSource,
    clearOutputs,
    appendOutput,
    noteCellRun,
  }
}

export type NotebookStore = ReturnType<typeof createNotebook>
