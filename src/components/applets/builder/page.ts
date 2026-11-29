// What every piece of the builder shares: the draft, the group's choices and one way to change them.
// A change is first an offer: the state `changed` leaves and the lines where it differs from now. The
// form takes an offer at once; the assistant's only after the person's go, measured again first.
import { computed, inject, provide, type ComputedRef, type InjectionKey, type Ref } from 'vue'
import type { FileSource } from '@/lib/applets/spec'
import { appletFiles, sizeProblem } from '@/lib/applets/page'
import { changed, changeLines, partDone, partWords, type BuilderState, type ChangeContext, type ChangePart, type PartNames } from '@/lib/applets/steps'
import type { FileTable } from '@/lib/applets/table'
import type { BuilderChoices, HostChoice } from './choices'
import { snapshot, type Builder } from './state'

export interface Offer {
  part: ChangePart
  input: unknown
  /** The state it was measured against, and the state it leaves. */
  base: BuilderState
  next: BuilderState
  /** A file read for the offer, kept when it is taken. */
  read: { source: FileSource; table: FileTable } | null
  lines: string[]
}

export interface BuilderPage {
  builder: Builder
  choices: BuilderChoices
  groupId: Ref<string>
  groupName: ComputedRef<string>
  /** The node it goes to: the one chosen, else the connected or only node that hosts for the group. */
  host: ComputedRef<HostChoice | null>
  names: ComputedRef<PartNames>
  done: (index: number) => boolean
  /** Why the files would not fit one save, once there is something to save; null when they fit. */
  size: ComputedRef<string | null>
  words: (index: number) => string
  /** The offer of a change, or why it cannot be made; a data change with a file reads the file first. */
  offer: (part: ChangePart, input: unknown) => Promise<Offer | string>
  /** Takes an offer; when the form changed meanwhile it is measured again and taken only unchanged. */
  take: (offer: Offer, by?: 'hand' | 'assistant') => string | null
  /** A change by hand: offered and taken at once; answers why it was not made. */
  change: (part: ChangePart, input: unknown) => Promise<string | null>
}

const KEY: InjectionKey<BuilderPage> = Symbol('applet builder')
export const NOTHING = 'This changes nothing: the applet has this already.'
export const SAVE_MESSAGE = 'Made in the applet builder'
const MOVED = 'The form changed while the person decided, and the change would now be different. Nothing was applied. Read the draft again.'

export function stateOf(builder: Builder): BuilderState {
  return snapshot(builder.draft)
}

export function provideBuilderPage(builder: Builder, choices: BuilderChoices, groupId: Ref<string>, groupName: ComputedRef<string>): BuilderPage {
  // A chosen node that does not answer now stays unknown; without a choice the connected or only node counts.
  const findHost = (node: string | null) => {
    const hosts = choices.hosts.value
    if (node !== null) return hosts.find((entry) => entry.nodeId === node || entry.peer === node) ?? null
    return hosts.find((entry) => entry.nodeId === null) ?? (hosts.length === 1 ? hosts[0]! : null)
  }
  const host = computed(() => findHost(builder.draft.node))
  const names = computed<PartNames>(() => ({ group: groupName.value, workflow: choices.workflowName, dataset: choices.datasetName, host: findHost }))

  function context(read: Offer['read'] = null): ChangeContext {
    return {
      table: builder.table.value,
      read,
      buckets: choices.bucketState.value === 'ready' ? choices.buckets.value.map((entry) => entry.bucket) : null,
      starters: choices.startersState.value === 'ready' ? choices.starters.value.map((entry) => entry.automation_id) : null,
      datasets: choices.datasetState.value === 'ready' ? choices.writable.value.map((entry) => entry.id) : null,
      newDataset: choices.mayCreateDataset.value,
      hosts: choices.hosts.value.map((entry) => ({ nodeId: entry.nodeId, peer: entry.peer })),
      slugTyped: builder.draft.slugTyped,
    }
  }

  function measure(part: ChangePart, input: unknown, read: Offer['read']): Offer | string {
    const base = stateOf(builder)
    const next = changed(base, part, input, context(read))
    if (typeof next === 'string') return next
    return { part, input, base, next, read, lines: changeLines(base, next, names.value) }
  }

  const page: BuilderPage = {
    builder,
    choices,
    groupId,
    groupName,
    host,
    names,
    done: (index) => partDone(stateOf(builder), index, builder.table.value) && (index < 3 || Boolean(host.value)),
    size: computed(() => {
      const draft = builder.draft
      const table = builder.table.value
      if (!partDone(stateOf(builder), 1, table)) return null
      const file = draft.spec.source?.type === 'file' && table ? { key: draft.spec.source.key, bytes: table.bytes } : null
      return sizeProblem(appletFiles(draft.spec, draft.name.trim() || 'New applet', table), SAVE_MESSAGE, file)
    }),
    words: (index) => partWords(stateOf(builder), index, names.value),
    async offer(part, input) {
      const given = (input ?? {}) as { kind?: string; bucket?: string; key?: string }
      let read: Offer['read'] = null
      if (part === 'data' && given.kind !== 'form' && given.bucket && given.key) {
        const node = choices.buckets.value.find((entry) => entry.bucket === given.bucket)?.node ?? null
        if (choices.bucketState.value === 'ready' && !choices.buckets.value.some((entry) => entry.bucket === given.bucket)) return `${given.bucket} is no bucket of this group.`
        const source: FileSource = { type: 'file', bucket: given.bucket, key: given.key, node }
        const table = await builder.readFile(source).catch(() => `${given.key} could not be read from ${given.bucket}. The node that holds it did not answer.`)
        if (typeof table === 'string') return table
        read = { source, table }
      }
      return measure(part, input, read)
    },
    take(offer, by = 'hand') {
      let taken = offer
      if (JSON.stringify(stateOf(builder)) !== JSON.stringify(offer.base)) {
        const again = measure(offer.part, offer.input, offer.read)
        if (typeof again === 'string' || again.lines.join('\n') !== offer.lines.join('\n')) return MOVED
        taken = again
      }
      if (!taken.lines.length) return NOTHING
      if (taken.read) builder.keepTable(taken.read.table)
      builder.apply(taken.next, by)
      return null
    },
    async change(part, input) {
      const offered = await page.offer(part, input)
      if (typeof offered === 'string') return offered
      const why = page.take(offered)
      return why === NOTHING ? null : why
    },
  }
  provide(KEY, page)
  return page
}

export function useBuilderPage(): BuilderPage {
  const found = inject(KEY)
  if (!found) throw new Error('A part of the applet builder needs the builder around it.')
  return found
}
