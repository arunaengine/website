// The builder's side of "Build with the assistant": what the assistant reads of the new applet, and how
// a measured change reaches the form after the person's go. The lines a person approves are the places
// the change alters; when the form moved meanwhile, the change is measured again or not applied.
import type { AppletBridge, AppletChoicesView, AppletDraftView, AppletPart } from '@/lib/assistant/appletTools'
import { draftView, nameInput } from '@/lib/applets/draft'
import { CHART_WORDS } from '@/lib/applets/table'
import { contentText } from '@/lib/applets/web'
import { accessWords, appFiles, changeLines, FORM_FIELDS, KIND_CHOICES } from '@/lib/applets/steps'
import type { ChangePart } from '@/lib/applets/steps'
import { formatBinary } from '@/lib/utils'
import { NOTHING, stateOf, type BuilderPage } from './page'

const ACROSS: Record<string, string> = { bar: 'a column of few values', line: 'a number or time column', scatter: 'a number or time column' }
const MOVED = 'The form changed while the person decided. Nothing was applied. Read the draft again.'

export function appletBridge(page: BuilderPage): AppletBridge {
  const { builder, choices } = page
  const listed = <T>(state: string, list: T[]) => (state === 'ready' ? list : state === 'loading' ? 'loading' as const : 'not available' as const)

  function summary(): AppletDraftView {
    const host = page.host.value
    return draftView(stateOf(builder), {
      table: builder.table.value,
      reading: builder.readState.value,
      problem: builder.readError.value,
      names: page.names.value,
      host: host ? { peer: host.peer, name: host.name } : null,
      undoable: builder.draft.undo.length,
      problems: page.size.value ? [page.size.value] : [],
    })
  }

  function choicesView(): AppletChoicesView {
    return {
      kinds: Object.entries(KIND_CHOICES).map(([kind, words]) => ({ kind, words })),
      buckets: listed(choices.bucketState.value, choices.buckets.value.map((entry) => entry.bucket)),
      chart_types: Object.entries(CHART_WORDS).map(([type, words]) => ({ type, words, across: ACROSS[type]! })),
      form_fields: [...FORM_FIELDS],
      files_per_upload: [1, 2],
      workflows_with_applet_trigger: listed(choices.startersState.value, choices.starters.value.map((entry) => ({ workflow_id: entry.automation_id, name: entry.name }))),
      access: Object.entries(accessWords(page.groupName.value)).map(([access, words]) => ({ access, words })),
      new_dataset: choices.mayCreateDataset.value,
      datasets: listed(choices.datasetState.value, choices.writable.value.map((entry) => ({ dataset_id: entry.id, name: entry.name }))),
      nodes: listed(choices.hostState.value, choices.hosts.value.map((entry) => ({ node_id: entry.peer, name: entry.name, applet_domain: entry.domain }))),
    }
  }

  async function findFiles(bucket: string, text: string) {
    const hits = await choices.find(bucket).catch(() => null)
    if (hits && !hits.length) return `${bucket} is no bucket of this group.`
    try {
      const found = await choices.listFiles(bucket, choices.nodeOf(bucket))
      const words = text.trim().toLowerCase()
      const files = found.files.filter((file) => !words || file.key.toLowerCase().includes(words)).map((file) => ({ key: file.key, size: formatBinary(file.size) }))
      return { files, more: found.truncated }
    } catch {
      return `The files of ${bucket} could not be read. The node that holds it did not answer.`
    }
  }

  function readFile(path: string) {
    const content = builder.draft.spec.kind === 'app' ? appFiles(builder.draft)[path] : undefined
    if (content === undefined) return `${path} is no file of this app.`
    const text = contentText(content)
    return text === null ? `${path} is no text file.` : { path, content: text }
  }

  async function propose(part: AppletPart, input: Record<string, unknown>) {
    if (part === 'undo') {
      const last = builder.draft.undo[builder.draft.undo.length - 1]
      if (!last) return 'There is no change of the assistant to take back.'
      const base = JSON.stringify(stateOf(builder))
      const lines = changeLines(stateOf(builder), last, page.names.value)
      if (!lines.length) return NOTHING
      return { lines, apply: () => (JSON.stringify(stateOf(builder)) === base ? (builder.undo(), null) : MOVED) }
    }
    const offer = await page.offer(part as ChangePart, part === 'name' ? nameInput(input) : input)
    if (typeof offer === 'string') return offer
    if (!offer.lines.length) return NOTHING
    return { lines: offer.lines, apply: () => page.take(offer, 'assistant') }
  }

  return { summary, choices: choicesView, findFiles, readFile, propose }
}
