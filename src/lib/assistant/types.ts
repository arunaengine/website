// What the chat panel renders and what the tool layer hands back to the model.
import type { PreviewKind } from '@/composables/useObjectPreview'
import type { MessageSource } from '@/lib/assistant/citations'
import type { ContentPreview } from '@/lib/assistant/contentPreview'
import type { ThingKind, ThingRef } from '@/lib/assistant/thingLinks'
import type { PortalAction } from '@/lib/assistant/actions'
import type { ChartKind, ChartSeries } from '@/lib/charts/scene'

export type { ChartKind, MessageSource }

/** What a denied tool call answers the model, as NovaCrate words it. */
export const DENIAL_MESSAGE = 'The user has denied this operation'
/** What the model reads beside the person's words when they answered an approval with a change. */
export const CHANGE_MESSAGE = 'Nothing ran. The person wants it done differently: change the call as person_says asks, then propose it again.'
/** What an unasked write answers in a background turn, where nobody is there to approve it. */
export const UNATTENDED_MESSAGE = 'Nothing ran: nobody was there to approve. Say what waits and let the person ask for it.'

export type ToolCallState = 'approval' | 'running' | 'done' | 'error' | 'denied'

/** The kind of thing a call changes; it picks the icon. */
export type Thing =
  | 'dataset' | 'profile' | 'entity' | 'bucket' | 'folder' | 'file' | 'run' | 'workflow' | 'notebook' | 'applet' | 'desk' | 'query' | 'tool'

/** What a call changes: an action in the portal's words, and the name of the thing, which is data. */
export interface CallAbout {
  thing: Thing
  action: string
  name?: string
}

/** How much of a text file the card holds, so nothing huge is kept twice. */
export const ARTIFACT_TEXT_CAP = 200_000

// One stored object the chat shows. `url` is a blob URL for bytes already in
// the tab or a presigned URL for a download; a blob URL never survives a
// reload, so a restored card falls back to `text`.
export interface ArtifactView {
  url: string
  contentType: string
  previewKind: PreviewKind
  name: string
  size?: number
  bucket: string
  key: string
  versionId?: string
  jobId?: string
  /** The node the object lives on, so a later read goes there and not to the connected node. */
  nodeId?: string
  endpointUrl?: string
  /** The file's own text, read from the bytes the tab already holds. */
  text?: string
  /** True when `text` is only the start of the file. */
  truncated?: boolean
}

/** One stored file a job wrote, as list_job_outputs names it. */
export interface JobOutputRef {
  bucket: string
  key: string
  size?: number
}

/** A submitted or polled job the assistant shows instead of writing it out. */
export interface JobView {
  kind: 'job'
  title: string
  jobId: string
  state: string
  jobKind?: string
  submittedAt?: string
  startedAt?: string
  finishedAt?: string
  nodeId?: string
  attempts?: number
  error?: string
  outputs: JobOutputRef[]
}

/** One entry of a listing: a stored object, or a folder above one. */
export interface TreeEntry {
  path: string
  kind: 'file' | 'folder'
  size?: number
}

/** A bucket or folder listing shown as a tree; the card builds the nesting. */
export interface TreeView {
  kind: 'tree'
  title: string
  entries: TreeEntry[]
  /** Set when every path is in one bucket, so files link into the browser. */
  bucket?: string
  /** How many entries were left out to stay under the cap. */
  dropped?: number
}

/** One dated step of a job, a version history or a sync. */
export interface TimelineEvent {
  at: string
  label: string
  detail?: string
  state?: string
}

/** Ordered events the assistant shows instead of writing a history as prose. */
export interface TimelineView {
  kind: 'timeline'
  title: string
  events: TimelineEvent[]
}

/** A code, query or config block, shown read-only and highlighted. */
export interface CodeView {
  kind: 'code'
  title: string
  language: string
  code: string
  caption?: string
}

/** Two texts compared line by line, such as two versions of one config. */
export interface DiffView {
  kind: 'diff'
  title: string
  before: string
  after: string
  beforeLabel: string
  afterLabel: string
  /** True when either text was shortened before comparing. */
  truncated?: boolean
}

/** One stored object the assistant shows instead of listing its facts as prose. */
export interface ObjectView {
  kind: 'object'
  bucket: string
  key: string
  /** A short line above the facts, such as what the write did. */
  caption?: string
  size?: number
  contentType?: string
  versionId?: string
  lastModified?: string
  nodeId?: string
  /** The first lines of a text file, read for the card; never sent to the model. */
  preview?: ContentPreview
}

/** The registry facts a dataset card shows beside its crate; each is left out when unknown. */
export interface DatasetSummary {
  public?: boolean
  groupId?: string
  groupName?: string
  updatedAt?: string
}

/** A question to the person with proposed answers; `answer` is set once they answered. */
export interface QuestionView {
  kind: 'question'
  title: string
  answers: string[]
  /** Whether a typed answer is welcome besides the proposed ones. */
  free: boolean
  answer?: string
}

/** Next steps the assistant offers as buttons; each leads to a named portal route of the allow-list. */
export interface ActionsView {
  kind: 'actions'
  title: string
  actions: PortalAction[]
}

/** A chart of numbers a tool returned. A chart kept before units and axis names has none of them. */
export interface ChartView {
  kind: 'chart'
  title: string
  chart: ChartKind
  labels: string[]
  series: ChartSeries[]
  unit?: string
  stacked?: boolean
  xLabel?: string
  yLabel?: string
}

/** Rows the assistant shows instead of writing them out. */
export interface TableView {
  kind: 'table'
  title: string
  columns: string[]
  rows: unknown[][]
  bucket?: string
  /** What each row is about, where the portal has a page for it, so the first cell opens it. */
  links?: Array<ThingRef | null>
}

/** One thing of a list: its page, its name, a few facts and, where one matters, a state and a figure. */
export interface ListItem {
  kind: ThingKind
  /** Left out for a thing without a page, such as a run of someone else. */
  id?: string
  name: string
  facts: string[]
  state?: string
  value?: string | number
  /** The heading it stands under, such as the group that owns it. */
  section?: string
}

/** Several things of the portal as rows; the portal makes their links, icons and pills. */
export interface ListView {
  kind: 'list'
  title: string
  items: ListItem[]
  /** What the figures at the right are, such as bytes. */
  unit?: string
}

/** What a render tool asked the conversation to show; kept beside the call. */
export type RenderView =
  | TableView
  | ListView
  | ChartView
  | { kind: 'stats'; title: string; scope?: string; items: Array<{ label: string; value: string; hint?: string }> }
  | { kind: 'crate'; title: string; documentId?: string; crate: unknown; summary?: DatasetSummary }
  | { kind: 'artifact'; title: string; caption?: string; artifact: ArtifactView }
  | JobView
  | ObjectView
  | TreeView
  | TimelineView
  | CodeView
  | DiffView
  | QuestionView
  | ActionsView

export interface ToolCallView {
  id: string
  name: string
  input: unknown
  state: ToolCallState
  output?: unknown
  error?: string
  /** Set by a render tool: the card the message shows in place of raw output. */
  view?: RenderView
  /** What the call changes, in the portal's own words, shown while it asks for approval. */
  changes?: string[]
  /** A plain title for the card in place of the tool's own name. */
  title?: string
  /** How long the answer's text was when the call began, so what the call shows stands at its place. */
  at?: number
  /** What the call changes, kept from its approval: a deleted thing has no name to look up later. */
  about?: CallAbout
  /** What the person decided when the call asked; unset for a call that never asked. */
  decision?: 'approved' | 'declined'
  /** What the person wrote in place of an approval. */
  note?: string
}

/** Which model wrote an answer, as the picker named it at the time. */
export interface MessageModel {
  providerId: string
  providerLabel: string
  model: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  calls: ToolCallView[]
  /** When the message was created, in epoch milliseconds. */
  at: number
  /** Set on an answer when the turn starts; the chat header shows the current choice. */
  model?: MessageModel
  /** Set on an update the portal added for a watcher; not the person's words. */
  background?: true
  /** Set on a row the portal wrote for the reader only, such as a model change; never sent to the model. */
  marker?: true
  /** Set when the provider or the loop itself failed, e.g. "429 rate limited". */
  error?: string
  /** Set when the error is the realm assistant's daily limit. */
  limited?: true
  /** Set when a person ended the answer; `error` then says how, and nothing failed. */
  stopped?: true
  /** The web pages a search-backed answer drew on, with their titles. */
  sources?: MessageSource[]
}

export interface ApprovalRequest {
  id: string
  name: string
  input: unknown
  /** What the call changes, in the portal's own words; shown in place of the raw input. */
  changes?: string[]
  /** A plain title for the card in place of the tool's own name. */
  title?: string
  /** The node marks the tool as one that takes something away. */
  destructive?: boolean
}

/** How freely the assistant changes things: it asks before every change, only before critical ones, or never. */
export const ACCESS_MODES = ['supervised', 'auto', 'full'] as const
export type AccessMode = (typeof ACCESS_MODES)[number]

/**
 * Asks the user about one tool call. A critical call takes something away or opens
 * something to everyone; Auto asks only about those, Full about none.
 */
export interface ApprovalGate {
  /** True while every change is asked about. */
  enabled: () => boolean
  /** True while critical changes are asked about. */
  guards: () => boolean
  ask: (request: ApprovalRequest, critical: boolean) => Promise<boolean>
}

/** The result shape a denied call answers with; `note` is what the person wants changed, in their own words. */
export function denied(note = ''): { error: string; person_says?: string; next?: string } {
  return note ? { error: DENIAL_MESSAGE, person_says: note, next: CHANGE_MESSAGE } : { error: DENIAL_MESSAGE }
}
