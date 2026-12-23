// What every prepared request shares: the steps a script answers with, the calls of this turn and the
// reads of groups, buckets and files. Tool results are data: only fields are read from them.
import { DENIAL_MESSAGE } from '../../src/lib/assistant/types'
import { formatNumber } from '../../src/lib/utils'

export type Input = Record<string, unknown>

export interface Done {
  name: string
  input: Input
  output: any
}

export interface ToolUse {
  name: string
  input: Input
}

export interface Step {
  text: string
  call?: ToolUse
  /** Several tools the model asks for at once; they run side by side. */
  calls?: ToolUse[]
}

export interface Turn {
  asked: string
  done: Done[]
  /** No assistant message came before, so this is the first reply of the chat. */
  first: boolean
  /** What the assistant said last before this request. */
  previous?: string
  tools: Set<string>
  now: number
  /** What the system prompt says about the open page, such as its route and its bucket. */
  page?: Record<string, string>
}

const STOP = new Set(['the', 'and', 'for', 'from', 'with', 'files', 'file', 'dataset', 'datasets', 'create', 'make', 'new', 'start', 'run', 'tool', 'on', 'my', 'all', 'some', 'please', 'bucket', 'folder', 'called', 'named', 'find', 'search', 'about', 'what', 'where', 'can', 'you', 'count', 'lines', 'of', 'in', 'a', 'an'])

/** A realm value shown in prose: one line, no Markdown control characters, bounded. */
export function plain(value: unknown, limit = 120): string {
  const text = String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[`*_[\]()<>#|\\]/g, '').trim()
  return text.length > limit ? `${text.slice(0, limit - 3)}...` : text
}

export function same(left: Input, right: Input): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export const call = (name: string, input: Input, text = ''): Step => ({ text, call: { name, input } })
export const say = (text: string): Step => ({ text })
export const use = (name: string, input: Input): ToolUse => ({ name, input })

export const many = (count: number, one: string, more = `${one}s`) => `${formatNumber(count)} ${count === 1 ? one : more}`

/** The addresses of the pages an answer links in its text. */
export const bucketPath = (bucket: string) => `/app/buckets/${encodeURIComponent(bucket)}`
export function filePath(bucket: string, key: string): string {
  const folder = key.split('/').slice(0, -1).join('/')
  return `${bucketPath(bucket)}?${new URLSearchParams({ ...(folder ? { prefix: folder } : {}), object: key })}`
}

function failure(output: any): string | null {
  if (!output || typeof output !== 'object' || typeof output.error !== 'string') return null
  return output.error
}

export function stopped(name: string, output: any): Step | null {
  const error = failure(output)
  if (error === null) return null
  if (error === DENIAL_MESSAGE) return say('You declined the change, so nothing was changed.')
  return say(`The tool ${name} did not succeed. Its answer, as data: "${plain(error, 300)}"`)
}

/** The word to search for: quoted text, or the first word that is not a request word. */
export function termOf(asked: string): string {
  const quoted = /["“']([^"”']{2,60})["”']/.exec(asked)?.[1]
  if (quoted) return quoted.trim()
  const named = /\b(?:called|named|about|for)\s+([\w.-]{2,60})/i.exec(asked)?.[1]
  if (named && !STOP.has(named.toLowerCase())) return named
  return asked.toLowerCase().split(/[^\w.-]+/).find((word) => word.length > 2 && !STOP.has(word)) ?? ''
}

export class Plan {
  constructor(readonly turn: Turn) {}

  /** The output of a call made in this turn, or undefined while it has not run. */
  result(name: string, input: Input): any {
    return this.turn.done.find((entry) => entry.name === name && same(entry.input, input))?.output
  }

  /** The outputs of one tool for several inputs, asked for at once; a Step while one is missing. A
   *  thing that could not be read answers null, so the others still count. */
  each(name: string, inputs: Input[]): any[] | Step {
    const missing = inputs.filter((input) => this.result(name, input) === undefined)
    if (missing.length) return { text: '', calls: missing.map((input) => ({ name, input })) }
    return inputs.map((input) => {
      const output = this.result(name, input)
      return failure(output) === null ? output : null
    })
  }

  /** True once a card of this kind was shown in this turn. */
  shown(name: string): boolean {
    return this.turn.done.some((entry) => entry.name === name)
  }

  /** The answer in one sentence with the cards that show it; once they stand, nothing is left to say. */
  answer(text: string, ...cards: ToolUse[]): Step {
    return this.shown(cards[0]!.name) ? say('') : { text, calls: cards }
  }

  /** Every bucket page, following `next_cursor`; a Step while a page is missing. */
  buckets(): any[] | Step {
    const all: any[] = []
    let input: Input = {}
    for (;;) {
      const page = this.result('list_buckets', input)
      if (page === undefined) return call('list_buckets', input)
      const stop = stopped('list_buckets', page)
      if (stop) return stop
      all.push(...(Array.isArray(page.buckets) ? page.buckets : []))
      if (typeof page.next_cursor !== 'string' || !page.next_cursor) return all
      input = { cursor: page.next_cursor }
    }
  }

  groups(lead: string): any[] | Step {
    const groups = this.result('list_groups', {})
    if (groups === undefined) return call('list_groups', {}, lead)
    return stopped('list_groups', groups) ?? (Array.isArray(groups.groups) ? groups.groups : [])
  }

  /** A bucket named in the request, else the first bucket of one of the person's groups. */
  target(lead: string): { group: any; bucket: any } | Step {
    const groups = this.groups(lead)
    if (!Array.isArray(groups)) return groups
    const buckets = this.buckets()
    if (!Array.isArray(buckets)) return buckets
    const own = buckets.filter((entry) => groups.some((group) => group.group_id === entry.group_id))
    const asked = this.turn.asked.toLowerCase()
    const bucket = own.find((entry) => asked.includes(String(entry.bucket).toLowerCase())) ?? own[0]
    if (!bucket) return say('None of your groups has a bucket yet, so there is nothing to work on.')
    return { group: groups.find((group) => group.group_id === bucket.group_id), bucket }
  }

  /** The files a request names in the bucket, else its first three files. */
  files(bucket: string): { files: any[]; named: boolean } | Step {
    const input = { bucket, limit: 200 }
    const page = this.result('list_objects', input)
    if (page === undefined) return call('list_objects', input)
    const stop = stopped('list_objects', page)
    if (stop) return stop
    const all = (Array.isArray(page.objects) ? page.objects : []).filter((entry: any) => typeof entry.key === 'string' && !entry.key.endsWith('/') && !entry.key.startsWith('.aruna/'))
    const words = this.turn.asked.toLowerCase().split(/[^\w.-]+/).filter((word) => word.length > 2 && !STOP.has(word) && word !== bucket)
    const named = all.filter((entry: any) => words.some((word) => entry.key.toLowerCase().includes(word)))
    return named.length ? { files: named.slice(0, 10), named: true } : { files: all.slice(0, 3), named: false }
  }
}
