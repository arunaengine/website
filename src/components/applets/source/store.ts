// The source of the open applet and the person's edits on top of it. The edits live here, outside
// the tab, so they stay while another tab is open; they belong to one session and one applet.
// A commit goes to the host node once; a moved main or no answer keeps every edit.
import { computed, reactive, watch } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { appletRefusal, commitSource, getSource, type AppletRefusalKind } from '@/lib/api/applets'
import { refusalText } from '@/lib/applets/refusals'
import { commitBody, COMMIT_LIMIT, editKinds, readAgainNote, readTree, sizeProblem, type Edits, type SourceFile } from '@/lib/applets/source'
import { formatBytes } from '@/lib/utils'
import type { Workspace } from '../workspace'

export interface SourceState {
  load: 'loading' | 'ready' | 'failed'
  error: string | null
  read: { commit: string; files: Map<string, SourceFile> } | null
  edits: Edits
  open: string | null
  note: string | null
}

export interface CommitOutcome {
  ok: boolean
  text: string
  /** Main moved since the read; nothing was saved. */
  moved?: boolean
  unconfirmed?: boolean
}

const states = new Map<string, SourceState>()
let epochSeen = -1

function stateOf(appletId: string): SourceState {
  // A new session drops every edit of the one before.
  if (epochSeen !== sessionEpoch.value) {
    states.clear()
    epochSeen = sessionEpoch.value
  }
  let found = states.get(appletId)
  if (!found) {
    found = reactive<SourceState>({ load: 'loading', error: null, read: null, edits: {}, open: null, note: null })
    states.set(appletId, found)
  }
  return found
}

export function useSource(workspace: Workspace) {
  const state = computed(() => stateOf(workspace.applet.value.applet_id))
  const kinds = computed(() => (state.value.read ? editKinds(state.value.read.files, state.value.edits) : new Map()))
  let generation = 0

  /** Reads main; `asked` by the person, it also says when main has not moved. */
  async function read(asked = false) {
    const id = ++generation
    const target = state.value
    const applet = workspace.applet.value
    const epoch = sessionEpoch.value
    if (!target.read) target.load = 'loading'
    try {
      const tree = await getSource(applet.applet_id, { contents: true }, await nodeClientReady(applet.host_node, epoch))
      if (id !== generation || epoch !== sessionEpoch.value) return
      const next = { commit: tree.commit, files: readTree(tree) }
      if (asked || (target.read && target.read.commit !== next.commit)) target.note = readAgainNote(target.read, next, target.edits)
      target.read = next
      target.load = 'ready'
      target.error = null
      if (!target.open || !fileText(target, target.open).exists) target.open = firstFile(next.files)
    } catch (cause) {
      if (id !== generation || epoch !== sessionEpoch.value) return
      const refusal = appletRefusal(cause)
      target.error = refusal ? refusalText(refusal, 'source') : 'The node that hosts this applet did not answer.'
      if (!target.read) target.load = 'failed'
    }
  }

  watch(() => workspace.applet.value.applet_id, () => {
    if (workspace.applet.value.repository !== null) void read()
  }, { immediate: true })

  /** Sends the edits as one commit on the commit that was read; a refusal keeps every edit. */
  async function commit(message: string): Promise<CommitOutcome> {
    const target = state.value
    if (!target.read) return { ok: false, text: 'The source is not read yet.' }
    const sent = { ...target.edits }
    const body = commitBody(target.read.commit, message, kinds.value, sent)
    const tooLarge = sizeProblem(body)
    if (tooLarge) return { ok: false, text: tooLarge }
    const count = Object.keys(body.files).length
    let kind: AppletRefusalKind | null = null
    let status = 0
    let head = ''
    const result = await workspace.change('commit', async (client, current) => {
      try {
        head = await commitSource(current.applet_id, body, client)
      } catch (cause) {
        const refusal = appletRefusal(cause)
        kind = refusal?.kind ?? null
        status = refusal?.status ?? 0
        throw cause
      }
      return null
    }, () => `Committed ${count} ${count === 1 ? 'file' : 'files'} to main at ${head.slice(0, 7)}. It makes no version yet.`, 'source', 'dialog')
    if (result.ok) {
      // Text typed while the commit was on its way stays an edit.
      for (const [path, text] of Object.entries(sent)) if (target.edits[path] === text) delete target.edits[path]
      // The tree read before is no longer main; until main is read again it is not known.
      target.read = null
      target.note = null
      void read()
      return { ok: true, text: result.text }
    }
    if (status === 413) return { ok: false, text: `The node took no part of it: it takes at most ${formatBytes(COMMIT_LIMIT)} in one commit. Commit fewer files at a time.` }
    if (kind === 'source_moved') return { ok: false, moved: true, text: 'Someone committed to main since you read it. Nothing was saved, and your edits are kept.' }
    // Without an answer main is read again, so a commit that landed shows as no edit anymore.
    if (result.unconfirmed) void read()
    return { ok: false, text: result.text, unconfirmed: result.unconfirmed }
  }

  return { state, kinds, read, commit }
}

/** The text of a path with the edits on top; `exists` is false for a path deleted or never read. */
export function fileText(state: SourceState, path: string): { exists: boolean; text: string | null; bytes: number } {
  if (path in state.edits) {
    const text = state.edits[path] ?? null
    return { exists: text !== null, text, bytes: text === null ? 0 : new TextEncoder().encode(text).length }
  }
  const file = state.read?.files.get(path)
  return file ? { exists: true, text: file.text, bytes: file.bytes } : { exists: false, text: null, bytes: 0 }
}

/** The page first, as a person opening a site looks for it. */
function firstFile(files: Map<string, SourceFile>): string | null {
  const paths = [...files.keys()].sort()
  return paths.find((path) => path === 'index.html') ?? paths.find((path) => path.endsWith('index.html')) ?? paths[0] ?? null
}

export type SourceEditing = ReturnType<typeof useSource>
