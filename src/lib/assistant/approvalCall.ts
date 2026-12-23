// What every description of an approval is made of: the facts of a card, what the portal already holds
// about the ids of a call, and the reads of the call's own fields. A call is data from a model, so each
// value is one cleaned and bounded line; only the content of a file or a script keeps its line breaks.
import { blockLanguage } from '@/lib/codeLanguage'
import { crateGraph, crateRootId, dataEntitiesOf, formatContentSize, stringProp, typeShortName } from '@/lib/dataEntities'
import { formatBytes, truncateMiddle } from '@/lib/utils'
import type { NotebookSummary } from './notebookTools'
import type { ProfileFormSummary } from './profileFormTools'
import type { RunFormSummary } from './runFormTools'
import type { CallAbout } from './types'
import { cleanValue } from './untrusted'

/** One fact of the card: a label of the portal and a value, which is data. */
export interface ApprovalFact {
  label: string
  value: string
  /** What stands there now, where the call changes it. */
  was?: string
  /** A quiet word of the portal beside the value, such as the node of a bucket; never text of the call. */
  hint?: string
  /** An id, a path or an address. */
  mono?: boolean
  /** The label is the name of a field of the call, for a tool the portal has no words for. */
  field?: boolean
}

export interface ApprovalFile {
  name: string
  hint?: string
  size?: string
}

/** The text a call writes or runs; with `before` it is compared with what stands there now. */
export interface ApprovalContent {
  title: string
  language: string
  text: string
  before?: string
}

export interface ApprovalText {
  about: CallAbout
  /** Something is lost when it runs: the card wears red. */
  danger: boolean
  facts: ApprovalFact[]
  filesLabel: string
  files: ApprovalFile[]
  /** Changes a builder already worded. */
  changes: string[]
  content?: ApprovalContent
  /** What cannot be undone, or what becomes public. */
  warning?: string
}

/** What a description adds to its title. */
export type Said = Partial<Omit<ApprovalText, 'about' | 'danger'>>

/** One tool the portal has words for. */
export interface Description {
  about: (call: Call) => [thing: CallAbout['thing'], action: string, name?: string]
  say?: (call: Call) => Said
  danger?: boolean | ((call: Call) => boolean)
}

/** What the portal already holds; null for what it does not know. */
export interface Portal {
  group: (id: string) => string | null
  node: (id: string) => string | null
  entity: (id: string) => { name: string; type: string; links: number } | null
  runForm: () => RunFormSummary | null
  profileForm: () => ProfileFormSummary | null
  notebook: () => NotebookSummary | null
  query: () => string | null
}

/** What was read of the stored thing for this approval. A missing field is unknown; null is known to be absent. */
export interface Stored {
  reading: boolean
  bucket?: { node: string; group: string }
  dataset?: { crate: unknown; groupId: string; public: boolean }
  file?: { size?: number; text?: string } | null
  run?: { label: string; state: string; sent: string }
}

export const EMPTY_PORTAL: Portal = {
  group: () => null, node: () => null, entity: () => null, runForm: () => null, profileForm: () => null, notebook: () => null, query: () => null,
}
export const NOTHING_READ: Stored = { reading: false }
export const PUBLIC_WARNING = 'Anyone can read it, without signing in.'

export type Fields = Record<string, unknown>
export const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

const VALUE = 200
/** Characters that turn or hide text, such as a right-to-left mark; shown as what they are. */
const HIDDEN = /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g

/** Text with its line breaks kept and its hidden characters made visible. */
export function plainText(value: string): string {
  return value.replace(/\r\n?/g, '\n').replace(HIDDEN, (mark) => `[U+${mark.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`)
}

/** The last part of a path, which for a folder is its name. */
export const lastPart = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path
export const folderOf = (path: string) => path.replace(/\/$/, '').split('/').slice(0, -1).join('/')
export const languageOf = (path: string) => blockLanguage(/\.(\w+)$/.exec(path)?.[1] ?? '')
export const count = (amount: number, one: string, more = `${one}s`) => `${amount.toLocaleString('en-US')}\u00a0${amount === 1 ? one : more}`

/** The fields of one call with the words the portal has for them. */
export class Call {
  constructor(readonly input: Fields, readonly portal: Portal, readonly stored: Stored) {}

  /** One field as a clean line; empty when it holds no text or number. */
  text(name: string, most = VALUE): string {
    const value = this.input[name]
    return typeof value === 'string' || typeof value === 'number' ? cleanValue(String(value), most) : ''
  }

  /** One field as it is, for the content of a file or a script. */
  raw(name: string): string {
    const value = this.input[name]
    return typeof value === 'string' ? plainText(value) : ''
  }

  number(name: string): number | null {
    const value = this.input[name]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }

  list(name: string): Fields[] {
    const value = this.input[name]
    return Array.isArray(value) ? value.filter(isFields) : []
  }

  inner(name: string): Call {
    const value = this.input[name]
    return new Call(isFields(value) ? value : {}, this.portal, this.stored)
  }

  /** A fact, left out when there is nothing to say. */
  fact(label: string, value: string, more: Omit<ApprovalFact, 'label' | 'value'> = {}): ApprovalFact[] {
    return value ? [{ label, value, ...more }] : []
  }

  /** The facts of the named fields that the call gives, each with what stands there now. */
  fields(labels: Record<string, string>, now: Record<string, string | undefined> = {}): ApprovalFact[] {
    return Object.entries(labels).flatMap(([name, label]) => {
      if (this.input[name] === undefined || this.input[name] === null) return []
      const value = this.text(name) || 'Nothing'
      const was = now[name]?.trim()
      return this.fact(label, value, was && was !== value ? { was: cleanValue(was, VALUE) } : {})
    })
  }

  group(id = this.text('group_id')): ApprovalFact[] {
    if (!id) return []
    const name = this.portal.group(id)
    return name ? this.fact('Group', name) : this.fact('Group', truncateMiddle(id, 6, 6), { mono: true, hint: 'Not known here' })
  }

  /** A bucket with the node that holds it, which a call names or the portal looked up. */
  bucket(name = this.text('bucket'), label = 'Bucket'): ApprovalFact[] {
    const node = this.text('node_id') ? this.portal.node(this.text('node_id')) : this.stored.bucket?.node
    return this.fact(label, name, { ...(node ? { hint: node } : {}) })
  }

  /** The place of a file as its bucket and its folder. */
  place(label: string, bucket: string, key: string): ApprovalFact[] {
    return this.fact(label, bucket && key ? `${bucket}/${key}` : '', { mono: true })
  }

  access(isPublic: boolean, was?: boolean): ApprovalFact[] {
    const word = (open: boolean) => (open ? 'Public' : 'Group only')
    return this.fact('Access', word(isPublic), was !== undefined && was !== isPublic ? { was: word(was) } : {})
  }

  /** An id the portal has no name for, as what it is. */
  id(label: string, name: string): ApprovalFact[] {
    return this.fact(label, truncateMiddle(this.text(name), 8, 6), { mono: true })
  }
}

/** The parts of a dataset that a person knows: its name, its words and its files. */
export function crateParts(crate: unknown): { name: string; root: Fields; graph: Fields[]; files: ApprovalFile[]; bytes: number | null } {
  const graph = crateGraph(crate)
  const rootId = crateRootId(crate)
  const root = graph.find((entity) => entity['@id'] === rootId) ?? {}
  const parts = dataEntitiesOf(crate).filter((part) => !part.types.map(typeShortName).includes('Dataset'))
  const sizes = parts.map((part) => (part.contentSize?.trim() ? Number(part.contentSize) : NaN))
  const files = parts.map((part) => {
    const folder = folderOf((part.contentUrl ?? part.id).replace(/^s3:\/\//, ''))
    const size = formatContentSize(cleanValue(part.contentSize ?? '', 20))
    return {
      name: cleanValue(part.name, VALUE),
      ...(folder ? { hint: cleanValue(folder, VALUE) } : {}),
      ...(size !== '-' ? { size } : {}),
    }
  })
  return {
    name: cleanValue(stringProp(root.name) ?? '', VALUE),
    root,
    graph,
    files,
    bytes: sizes.length && sizes.every((size) => Number.isFinite(size) && size >= 0) ? sizes.reduce((sum, size) => sum + size, 0) : null,
  }
}

/** "3 files, 2.1 GiB"; the size only when every file names its own. */
export function filesWords(files: number, bytes: number | null): string {
  return bytes === null ? count(files, 'file') : `${count(files, 'file')}, ${formatBytes(bytes)}`
}
