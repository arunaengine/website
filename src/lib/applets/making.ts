// Making an applet is three calls to its host node: the applet, one commit of its files and its first
// private version. None takes an idempotency key, so each is sent once. When one has no answer, going
// on first reads what exists and sends only what is missing; nothing is ever sent again by itself.
import type { ApiClientOptions } from '@/lib/api'
import { appletRefusal, type Applet, type CommitRequest, type CreateAppletRequest, type ReleaseRequest, type ReleasedVersion, type SourceQuery, type SourceTree } from '@/lib/api/applets'
import type { CursorPage } from '@/lib/api/workflows'
import { appletFailure } from './outcome'
import type { Subject } from './refusals'

export type MakeStep = 'create' | 'commit' | 'release'

/** What exists of the new applet so far. */
export interface Made {
  applet: Applet | null
  commit: string | null
  version: number | null
  /** A step that was sent without an answer; going on reads before it sends. */
  unsure: MakeStep | null
}

export interface MakeFailure {
  step: MakeStep
  text: string
  /** The node gave no answer, so the step may have happened. */
  unconfirmed: boolean
  /** The node refused the address as taken. */
  taken: boolean
}

export interface MakeInput {
  create: CreateAppletRequest
  /** The files as base64, by path. */
  files: Record<string, string>
  message: string
}

/** The calls of lib/api/applets.ts, passed in so the order can be checked without a node. */
export interface MakeCalls {
  createApplet: (body: CreateAppletRequest, client: ApiClientOptions) => Promise<Applet>
  listApplets: (query: { group_id: string; cursor?: string; limit?: number }, client: ApiClientOptions) => Promise<CursorPage<Applet>>
  getApplet: (id: string, client: ApiClientOptions) => Promise<Applet>
  getSource: (id: string, query: SourceQuery, client: ApiClientOptions) => Promise<SourceTree>
  commitSource: (id: string, body: CommitRequest, client: ApiClientOptions) => Promise<string>
  releaseVersion: (id: string, body: ReleaseRequest, client: ApiClientOptions) => Promise<ReleasedVersion>
}

export const NOTHING_MADE: Made = { applet: null, commit: null, version: null, unsure: null }

const SUBJECTS: Record<MakeStep, Subject> = { create: 'applet', commit: 'source', release: 'version' }
export const STEP_WORDS: Record<MakeStep, string> = { create: 'Making the applet', commit: 'Saving its files', release: 'Making version 1' }

/** Where an unanswered step stands now: read, never sent again. */
async function settle(made: Made, input: MakeInput, calls: MakeCalls, client: ApiClientOptions): Promise<Made> {
  if (made.unsure === 'create') {
    let cursor: string | undefined
    do {
      const page = await calls.listApplets({ group_id: input.create.group_id, cursor, limit: 200 }, client)
      const found = page.items.find((entry) => entry.slug === input.create.slug && entry.name === input.create.name.trim())
      if (found) return { ...made, applet: found, unsure: null }
      cursor = page.next_cursor ?? undefined
    } while (cursor)
    return { ...made, unsure: null }
  }
  if (made.unsure === 'commit' && made.applet) {
    const tree = await calls.getSource(made.applet.applet_id, { revision: 'main', contents: true }, client)
    const mine = Object.entries(input.files).every(([path, content]) => tree.files.some((file) => file.path === path && file.content === content))
    return { ...made, commit: mine ? tree.commit : null, unsure: null }
  }
  if (made.unsure === 'release' && made.applet) {
    const applet = await calls.getApplet(made.applet.applet_id, client)
    const version = applet.versions.find((entry) => entry.commit === made.commit)?.version ?? null
    return { ...made, applet, version, unsure: null }
  }
  return { ...made, unsure: null }
}

/**
 * Goes on from what exists; `update` hears every step so the page can say what exists at once.
 * Answers the final state, or the failure of the step that stopped it.
 */
export async function makeApplet(
  start: Made,
  input: MakeInput,
  calls: MakeCalls,
  client: ApiClientOptions,
  update: (made: Made) => void,
): Promise<{ made: Made; failed: MakeFailure | null }> {
  let made = start
  let step: MakeStep = made.unsure ?? 'create'
  const keep = (next: Made) => {
    made = next
    update(made)
  }
  try {
    if (made.unsure) keep(await settle(made, input, calls, client))
    if (!made.applet) {
      step = 'create'
      keep({ ...made, unsure: 'create' })
      keep({ ...made, applet: await calls.createApplet(input.create, client), unsure: null })
    }
    const id = made.applet!.applet_id
    if (!made.commit) {
      step = 'commit'
      const base = (await calls.getSource(id, { revision: 'main' }, client)).commit
      keep({ ...made, unsure: 'commit' })
      keep({ ...made, commit: await calls.commitSource(id, { base, message: input.message, files: input.files }, client), unsure: null })
    }
    if (made.version === null) {
      step = 'release'
      keep({ ...made, unsure: 'release' })
      const released = await calls.releaseVersion(id, { revision: made.commit! }, client)
      keep({ ...made, version: released.version, unsure: null })
    }
    return { made, failed: null }
  } catch (error) {
    const failure = appletFailure(error, SUBJECTS[step])
    // A refusal is an answer: that step did not happen. Only silence leaves it unsure.
    if (!failure.unconfirmed && made.unsure) keep({ ...made, unsure: null })
    return { made, failed: { step, text: failure.text, unconfirmed: failure.unconfirmed, taken: appletRefusal(error)?.kind === 'taken' } }
  }
}

/** What exists, in one sentence for the page. */
export function madeWords(made: Made, name: string): string {
  if (!made.applet) return made.unsure === 'create' ? `It is not known whether ${name} was made.` : `Nothing was made yet.`
  if (!made.commit) return made.unsure === 'commit' ? `${name} exists. It is not known whether its files were saved.` : `${name} exists, but its files are not saved yet.`
  if (made.version === null) return made.unsure === 'release' ? `${name} exists with its files. It is not known whether version 1 was made.` : `${name} exists with its files, but it has no version yet.`
  return `${name} exists with its files and a private version ${made.version}.`
}
