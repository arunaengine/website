// Making an applet is a chain of calls: a Dataset for its files when none is chosen, the applet, one
// commit of its files and its first private version. None takes an idempotency key, so each is sent
// once. When one has no answer, going on reads what exists and sends only what is missing.
import { ApiError, type ApiClientOptions, type CreateMetadataScaffoldRequest } from '@/lib/api'
import { appletRefusal, type Applet, type CommitRequest, type CreateAppletRequest, type ReleaseRequest, type ReleasedVersion, type SourceQuery, type SourceTree } from '@/lib/api/applets'
import type { CursorPage } from '@/lib/api/workflows'
import { appletFailure } from './outcome'
import type { Subject } from './refusals'

/** The node takes a scaffold Dataset without a license; the portal's request type asks for one. */
export type DatasetRequest = Omit<CreateMetadataScaffoldRequest, 'license'> & { license?: string }

export type MakeStep = 'dataset' | 'create' | 'commit' | 'release'

/** What exists of the new applet so far. */
export interface Made {
  /** The Dataset made for its files in this chain; null when none was made. */
  dataset: string | null
  /** The path the Dataset was asked for at, to find it when its creation had no answer. */
  datasetPath?: string | null
  applet: Applet | null
  /** The commit its files were first sent for; a source that moved on since is not written over. */
  base?: string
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
  /** The Dataset to make first for the files; null when `create.repository` names one that exists. */
  dataset: DatasetRequest | null
  create: CreateAppletRequest
  /** The files as base64, by path in the repository. */
  files: Record<string, string>
  message: string
  /** The folder of the repository the version serves. */
  root: string
}

/** The calls of lib/api/applets.ts, passed in so the order can be checked without a node. */
export interface MakeCalls {
  createDataset: (body: DatasetRequest) => Promise<{ document_id: string }>
  /** The Dataset of the group at a path, to find one whose creation had no answer. */
  findDataset: (groupId: string, path: string) => Promise<string | null>
  /** Waits before a source read is asked again; a new Dataset's repository may lag a moment. */
  wait?: (ms: number) => Promise<void>
  createApplet: (body: CreateAppletRequest, client: ApiClientOptions) => Promise<Applet>
  listApplets: (query: { group_id: string; cursor?: string; limit?: number }, client: ApiClientOptions) => Promise<CursorPage<Applet>>
  getApplet: (id: string, client: ApiClientOptions) => Promise<Applet>
  getSource: (id: string, query: SourceQuery, client: ApiClientOptions) => Promise<SourceTree>
  commitSource: (id: string, body: CommitRequest, client: ApiClientOptions) => Promise<string>
  releaseVersion: (id: string, body: ReleaseRequest, client: ApiClientOptions) => Promise<ReleasedVersion>
}

export const NOTHING_MADE: Made = { dataset: null, applet: null, commit: null, version: null, unsure: null }

const SUBJECTS: Record<MakeStep, Subject> = { dataset: 'applet', create: 'applet', commit: 'source', release: 'version' }
export const STEP_WORDS: Record<MakeStep, string> = { dataset: 'Making a Dataset for its files', create: 'Making the applet', commit: 'Saving its files', release: 'Making version 1' }
// A Dataset is accepted before its repository can be read everywhere (201 is durable, not projected).
const SOURCE_WAITS = [250, 500, 1000, 2000, 4000]

/** The Dataset that holds the files: the one made here, else the one chosen. */
const repositoryOf = (made: Made, input: MakeInput) => (input.dataset ? made.dataset : input.create.repository ?? null)

/** Where an unanswered step stands now: read, never sent again. */
async function settle(made: Made, input: MakeInput, calls: MakeCalls, client: ApiClientOptions): Promise<Made> {
  if (made.unsure === 'dataset' && input.dataset) {
    return { ...made, dataset: await calls.findDataset(input.dataset.group_id, made.datasetPath ?? input.dataset.path), unsure: null }
  }
  if (made.unsure === 'create') {
    const repository = repositoryOf(made, input)
    let cursor: string | undefined
    do {
      const page = await calls.listApplets({ group_id: input.create.group_id, cursor, limit: 200 }, client)
      const found = page.items.find((entry) => entry.slug === input.create.slug && entry.name === input.create.name.trim() && entry.repository === repository)
      if (found) return { ...made, applet: found, unsure: null }
      cursor = page.next_cursor ?? undefined
    } while (cursor)
    return { ...made, unsure: null }
  }
  if (made.unsure === 'commit' && made.applet) {
    const tree = await readSource(made.applet.applet_id, true, calls, client)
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

/** Reads the source; a repository not there yet (404, 503) is read again a few times, never written. */
async function readSource(id: string, contents: boolean, calls: MakeCalls, client: ApiClientOptions): Promise<SourceTree> {
  const wait = calls.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  for (const delay of [...SOURCE_WAITS, null]) {
    try {
      return await calls.getSource(id, contents ? { revision: 'main', contents: true } : { revision: 'main' }, client)
    } catch (error) {
      if (delay === null || !(error instanceof ApiError && (error.status === 404 || error.status === 503))) throw error
      await wait(delay)
    }
  }
  throw new Error('unreachable')
}

async function slugTaken(create: CreateAppletRequest, calls: MakeCalls, client: ApiClientOptions): Promise<boolean> {
  let cursor: string | undefined
  do {
    const page = await calls.listApplets({ group_id: create.group_id, cursor, limit: 200 }, client)
    if (page.items.some((entry) => entry.slug === create.slug)) return true
    cursor = page.next_cursor ?? undefined
  } while (cursor)
  return false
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
  let step: MakeStep = made.unsure ?? (input.dataset ? 'dataset' : 'create')
  const keep = (next: Made) => {
    made = next
    update(made)
  }
  try {
    if (made.unsure) keep(await settle(made, input, calls, client))
    if (input.dataset && !made.dataset && !made.applet) {
      // An address taken in the group is found before a Dataset is made for nothing.
      step = 'create'
      if (await slugTaken(input.create, calls, client)) return { made, failed: { step, text: 'This address is taken. Choose another one.', unconfirmed: false, taken: true } }
      step = 'dataset'
      keep({ ...made, unsure: 'dataset', datasetPath: input.dataset.path })
      keep({ ...made, dataset: (await calls.createDataset(input.dataset)).document_id, unsure: null })
    }
    if (!made.applet) {
      step = 'create'
      keep({ ...made, unsure: 'create' })
      keep({ ...made, applet: await calls.createApplet({ ...input.create, repository: repositoryOf(made, input) }, client), unsure: null })
    }
    const id = made.applet!.applet_id
    if (!made.commit) {
      step = 'commit'
      const base = made.base ?? (await readSource(id, false, calls, client)).commit
      keep({ ...made, base, unsure: 'commit' })
      keep({ ...made, commit: await calls.commitSource(id, { base, message: input.message, files: input.files }, client), unsure: null })
    }
    if (made.version === null) {
      step = 'release'
      keep({ ...made, unsure: 'release' })
      const released = await calls.releaseVersion(id, { revision: made.commit!, root: input.root }, client)
      keep({ ...made, version: released.version, unsure: null })
    }
    return { made, failed: null }
  } catch (error) {
    const failure = appletFailure(error, SUBJECTS[step])
    // A refusal is an answer: that step did not happen. Only silence leaves it unsure.
    if (!failure.unconfirmed && made.unsure) keep({ ...made, unsure: null })
    const text = step === 'dataset' ? `The Dataset for its files was not made. ${failure.text}` : failure.text
    return { made, failed: { step, text, unconfirmed: failure.unconfirmed, taken: step === 'create' && appletRefusal(error)?.kind === 'taken' } }
  }
}

/** What exists, in one sentence for the page. */
export function madeWords(made: Made, name: string): string {
  if (made.unsure === 'dataset') return `It is not known whether the Dataset for the files of ${name} was made.`
  if (!made.applet && made.dataset) return made.unsure === 'create' ? `A Dataset for its files exists. It is not known whether ${name} was made.` : `A Dataset for its files exists, but ${name} is not made yet.`
  if (!made.applet) return made.unsure === 'create' ? `It is not known whether ${name} was made.` : `Nothing was made yet.`
  if (!made.commit) return made.unsure === 'commit' ? `${name} exists. It is not known whether its files were saved.` : `${name} exists, but its files are not saved yet.`
  if (made.version === null) return made.unsure === 'release' ? `${name} exists with its files. It is not known whether version 1 was made.` : `${name} exists with its files, but it has no version yet.`
  return `${name} exists with its files and a private version ${made.version}.`
}
