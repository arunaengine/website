// An answer in Markdown as the blocks the chat draws. What models write anyway gets the look of the
// portal: a list of links or bold names becomes rows, "**Label:** value" lines become facts, numbered
// items steps and "Note:" lines a note. Raw HTML stays text, and unsafe addresses are no links.
import MarkdownIt, { type MarkdownIt as Reader, type Token } from 'markdown-it'
import { blockLanguage } from '@/lib/codeLanguage'
import { settledPart } from './answerStream'
import { citations, type CitationEnv, type Reference } from './citations'
import { objectLinks } from './objectLinks'
import { placeOf, portalPath, thingAt, type ThingRef } from './thingLinks'

export type Inline = readonly Token[]

/** A link into this portal, with the one thing it is the page of. */
export interface PortalLink {
  href: string
  thing: ThingRef | null
  bucket: string
  key: string
}

/** An item that starts with a link to a thing, with a bold name or with a name in code. */
export interface Row {
  link: PortalLink | null
  name: Inline
  text: Inline
  /** The state of a run, where the text beside its link says only that. */
  state?: string
  more: Block[]
}

export type Block =
  | { kind: 'text'; inline: Inline }
  | { kind: 'heading'; level: number; inline: Inline }
  | { kind: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { kind: 'rows'; rows: Row[] }
  | { kind: 'facts'; facts: Array<{ label: Inline; value: Inline }> }
  | { kind: 'steps'; start: number; items: Block[][] }
  | { kind: 'note'; warns: boolean; label: string; blocks: Block[] }
  | { kind: 'quote'; blocks: Block[] }
  | { kind: 'table'; head: Inline[]; rows: Inline[][] }
  | { kind: 'code'; language: string; name: string; code: string; open: boolean }
  | { kind: 'diagram'; source: string; open: boolean }
  | { kind: 'rule' }
  | { kind: 'references'; references: Reference[] }

export interface AnswerOptions extends CitationEnv {
  /** The bucket the reader has open, where a bare file name is looked up. */
  bucket?: string
  /** A notebook draws a list as a list: its Markdown is a document somebody wrote, not an answer. */
  plain?: boolean
  /** While more text comes, only what will keep its look is drawn. */
  writing?: boolean
}

/** Words that open a note, and those of them that warn. */
const NOTE = /^(note|tip|hint|info|important|warning|caution|attention)$/i
const WARNS = /^(warning|caution|attention)$/i
const MAX_LABEL = 40
const MAX_TITLE = 80

const readers = new Map<boolean, Reader>()

export function answerBlocks(text: string, options: AnswerOptions = {}): Block[] {
  const plain = options.plain === true
  const source = options.writing ? settledPart(text) : text
  const md = readers.get(plain) ?? reader(plain)
  readers.set(plain, md)
  const { bucket = '', refId, sources } = options
  const lines = source.split('\n')
  // The closing line of a block is missing while its code is still being written.
  const open = (token: Token) => options.writing === true && !(lines[(token.map?.[1] ?? 1) - 1] ?? '').trim().endsWith(token.markup)
  return blocksOf(md.parse(source, { bucket, refId, sources }), { plain, open }, 0)
}

/** True when an address may stand in a link or a picture. */
export const safeAddress = (href: string) => (readers.get(true) ?? new MarkdownIt()).validateLink(href)

/** The words of some inline tokens, without marks and references. */
export function wordsOf(inline: Inline): string {
  return inline.map((token) => (token.type === 'softbreak' || token.type === 'hardbreak' ? ' ' : token.type === 'image' ? wordsOf(token.children ?? []) : token.type === 'citation' ? '' : token.content)).join('')
}

/** The place where the token opened at `at` closes. */
export function closeOf(tokens: Inline, at: number): number {
  let depth = 0
  for (let index = at; index < tokens.length; index++) {
    depth += tokens[index]!.nesting
    if (depth === 0) return index
  }
  return tokens.length - 1
}

export const attribute = (token: Token, name: string) => String(token.attrs?.find(([key]) => key === name)?.[1] ?? '')

export function portalLink(token: Token | undefined): PortalLink | null {
  if (token?.type !== 'link_open') return null
  const [href, bucket, key] = [attribute(token, 'href'), attribute(token, 'data-bucket'), attribute(token, 'data-object')]
  if (bucket) return { href, bucket, key, thing: key ? { kind: 'file', id: `${bucket}/${key}` } : { kind: 'bucket', id: bucket } }
  if (!portalPath(href)) return null
  const thing = thingAt(href)
  const file = thing?.kind === 'file' ? placeOf(thing.id) : null
  return { href, bucket: file?.bucket ?? '', key: file?.path ?? '', thing }
}

interface Look {
  plain: boolean
  open: (token: Token) => boolean
}

function reader(plain: boolean): Reader {
  const md = new MarkdownIt({ html: false, linkify: true, typographer: true })
  // Models never underline a heading, but a half-written list would turn the line above it into one.
  if (!plain) md.disable('lheading')
  objectLinks(md)
  citations(md)
  return md
}

function blocksOf(tokens: Inline, look: Look, depth: number): Block[] {
  const blocks: Block[] = []
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at]!
    const end = token.nesting === 1 ? closeOf(tokens, at) : at
    const block = blockOf(token, tokens.slice(at + 1, end), look, depth)
    const last = blocks.at(-1)
    if (block?.kind === 'facts' && last?.kind === 'facts') last.facts.push(...block.facts)
    else if (block) blocks.push(block)
    at = end
  }
  return blocks
}

function blockOf(token: Token, inside: Inline, look: Look, depth: number): Block | null {
  switch (token.type) {
    case 'paragraph_open': return paragraph(inlineOf(inside), look, depth)
    case 'heading_open': return { kind: 'heading', level: Math.min(4, Number(token.tag.slice(1)) || 4), inline: look.plain ? inlineOf(inside) : unbold(inlineOf(inside)) }
    case 'bullet_list_open': return listOf(itemsOf(inside), token, look, depth)
    case 'ordered_list_open': return listOf(itemsOf(inside), token, look, depth)
    case 'blockquote_open': return quoteOf(inside, look, depth)
    case 'table_open': return tableOf(inside)
    case 'fence':
      if (token.info.trim() === 'mermaid') return { kind: 'diagram', source: token.content, open: look.open(token) }
      return { kind: 'code', language: blockLanguage(token.info), name: token.info.trim().split(/\s+/)[0] ?? '', code: token.content, open: look.open(token) }
    case 'code_block': return { kind: 'code', language: '', name: '', code: token.content, open: false }
    case 'hr': return { kind: 'rule' }
    case 'references': return { kind: 'references', references: (token.meta as { references: Reference[] }).references }
    default: return null
  }
}

/** The inline tokens of a block without the empty ones the marks leave behind. */
const inlineOf = (inside: Inline): Inline => (inside.find((token) => token.type === 'inline')?.children ?? []).filter((token) => token.type !== 'text' || token.content)

function paragraph(inline: Inline, look: Look, depth: number): Block | null {
  if (!inline.length) return null
  if (look.plain) return { kind: 'text', inline }
  const note = noteOf(inline)
  if (note) return note
  const title = titleOf(inline)
  if (title) return { kind: 'heading', level: 4, inline: title }
  const facts = depth ? null : factsOf(inline)
  return facts ? { kind: 'facts', facts } : { kind: 'text', inline }
}

/** Bold words that stand alone on their line are a heading; a bold sentence is not. */
function titleOf(inline: Inline): Inline | null {
  if (inline[0]?.type !== 'strong_open' || closeOf(inline, 0) !== inline.length - 1) return null
  const words = wordsOf(inline).trim()
  return words.length <= MAX_TITLE && !/[.!?]$/.test(words) ? withoutColon(inline.slice(1, -1)) : null
}

function unbold(inline: Inline): Inline {
  return inline.filter((token) => token.type !== 'strong_open' && token.type !== 'strong_close')
}

/** The bold words a line starts with and what follows their colon. */
function labelOf(inline: Inline): { label: Inline; value: Inline } | null {
  if (inline[0]?.type !== 'strong_open') return null
  const end = closeOf(inline, 0)
  const [label, rest] = [inline.slice(1, end), inline.slice(end + 1)]
  if (wordsOf(label).trim().length > MAX_LABEL) return null
  if (/:\s*$/.test(wordsOf(label))) return { label: withoutColon(label), value: trimStart(rest, /^\s+/) }
  return rest[0]?.type === 'text' && /^\s*:/.test(rest[0].content) ? { label, value: trimStart(rest, /^\s*:\s*/) } : null
}

function factsOf(inline: Inline): Array<{ label: Inline; value: Inline }> | null {
  const facts: Array<{ label: Inline; value: Inline }> = []
  for (const line of linesOf(inline)) {
    const fact = labelOf(line)
    const last = facts.at(-1)
    if (fact) facts.push(fact)
    // A line without a label of its own goes on with the value above it.
    else if (last) last.value = last.value.length ? [...last.value, { type: 'softbreak', nesting: 0, content: '' } as Token, ...line] : line
    else return null
  }
  // A label without a value, such as the "**Files:**" above a list, stays beside the facts it stands with.
  return facts.some((fact) => fact.value.length) ? facts : null
}

function linesOf(inline: Inline): Inline[] {
  const lines: Token[][] = [[]]
  let depth = 0
  for (const token of inline) {
    depth += token.nesting
    if (!depth && (token.type === 'softbreak' || token.type === 'hardbreak')) lines.push([])
    else lines.at(-1)!.push(token)
  }
  return lines.filter((line) => line.length)
}

function noteOf(inline: Inline): Block | null {
  const bold = labelOf(inline)
  const word = bold ? wordsOf(bold.label).trim() : inline[0]?.type === 'text' ? (/^\s*([a-z]+):\s/i.exec(inline[0].content)?.[1] ?? '') : ''
  if (!NOTE.test(word)) return null
  const rest = bold ? bold.value : trimStart(inline, /^\s*[a-z]+:\s+/i)
  return rest.length ? { kind: 'note', warns: WARNS.test(word), label: labelWord(word), blocks: [{ kind: 'text', inline: sentence(rest) }] } : null
}

/** The words that followed a label begin a line of their own now, so with a capital letter. */
function sentence(inline: Inline): Inline {
  const first = inline[0]
  return first?.type === 'text' ? [{ ...first, content: first.content.charAt(0).toUpperCase() + first.content.slice(1) } as Token, ...inline.slice(1)] : inline
}

const labelWord = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()

/** A quote, or the note a "[!WARNING]" line or a label at its start makes of it. */
function quoteOf(inside: Inline, look: Look, depth: number): Block {
  const first = inside[1]
  const mark = first?.type === 'inline' ? /^\[!([a-z]+)\]$/i.exec(first.children?.[0]?.content.trim() ?? '')?.[1] : undefined
  if (!look.plain && mark && NOTE.test(mark)) {
    first!.children = first!.children!.slice(first!.children![1]?.type === 'softbreak' ? 2 : 1)
    return { kind: 'note', warns: WARNS.test(mark), label: labelWord(mark), blocks: blocksOf(inside, look, depth + 1) }
  }
  const blocks = blocksOf(inside, look, depth + 1)
  const [note, ...rest] = blocks
  return note?.kind === 'note' ? { ...note, blocks: [...note.blocks, ...rest] } : { kind: 'quote', blocks }
}

function itemsOf(inside: Inline): Inline[] {
  const items: Inline[] = []
  for (let at = 0; at < inside.length; at++) {
    const end = closeOf(inside, at)
    items.push(inside.slice(at + 1, end))
    at = end
  }
  return items
}

function listOf(items: Inline[], token: Token, look: Look, depth: number): Block {
  const ordered = token.type === 'ordered_list_open'
  const start = Number(attribute(token, 'start') || 1)
  if (!look.plain && !depth && !ordered) {
    const rows = items.map((item) => rowOf(item, look, depth))
    if (rows.every((row) => row !== null)) return { kind: 'rows', rows }
  }
  const blocks = items.map((item) => blocksOf(item, look, depth + 1))
  return ordered && !look.plain && !depth ? { kind: 'steps', start, items: blocks } : { kind: 'list', ordered, start, items: blocks }
}

const BESIDE = /^\s*(?::\s*|[-–\u2014]\s+)/
const LEAD = /^\s*(?::\s*|[-–\u2014]\s+)?/

function rowOf(item: Inline, look: Look, depth: number): Row | null {
  if (item[0]?.type !== 'paragraph_open') return null
  const end = closeOf(item, 0)
  let inline = inlineOf(item.slice(1, end))
  const bold = inline[0]?.type === 'strong_open' ? closeOf(inline, 0) : -1
  // The link itself may be written in bold.
  if (bold > 0 && inline[1]?.type === 'link_open' && closeOf(inline, 1) === bold - 1) inline = [...inline.slice(1, bold), ...inline.slice(bold + 1)]
  const more = () => blocksOf(item.slice(end + 1), look, depth + 1)
  const link = portalLink(inline[0])
  if (link?.thing) {
    const close = closeOf(inline, 0)
    const beside = inline.slice(close + 1)
    const text = unwrapped(beside[0]?.type === 'text' ? trimStart(beside, LEAD) : beside)
    const said = /^(?:run|job|workflow_run)$/.test(link.thing.kind) ? stateOf(text) : null
    return { link, name: inline.slice(1, close), text: said?.text ?? text, ...(said ? { state: said.state } : {}), more: more() }
  }
  if (inline[0]?.type === 'code_inline' && inline[1]?.type === 'text' && BESIDE.test(inline[1].content)) return { link: null, name: inline.slice(0, 1), text: trimStart(inline.slice(1), LEAD), more: more() }
  if (bold < 0) return null
  const [name, rest] = [inline.slice(1, bold), inline.slice(bold + 1)]
  if (/:\s*$/.test(wordsOf(name))) return { link: null, name: withoutColon(name), text: trimStart(rest, /^\s+/), more: more() }
  const next = rest[0]
  if (next && !(next.type === 'text' && (BESIDE.test(next.content) || /^\s*\(/.test(next.content))) && next.type !== 'softbreak') return null
  return { link: null, name, text: next?.type === 'softbreak' ? rest.slice(1) : trimStart(rest, LEAD), more: more() }
}

/** "(failed)" without its parentheses, when they hold the whole text. */
function unwrapped(inline: Inline): Inline {
  const whole = wordsOf(inline)
  if (inline.length !== 1 || !/^\s*\([^()]*\)\s*$/.test(whole)) return inline
  return [{ ...inline[0]!, content: whole.trim().slice(1, -1) } as Token]
}

const STATE = 'queued|preparing|running|succeeded|completed|complete|failed|cancelled|canceled|cancelling|canceling'
const FIRST_STATE = new RegExp(`^\\s*(${STATE})\\s*(?:[,;.–\u2014]\\s*|-\\s+|$)`, 'i')
const LAST_STATE = new RegExp(`\\s*[,;–\u2014-]\\s*(${STATE})\\s*\\.?\\s*$`, 'i')

/** The state at the start or the end of the text beside a run, where it stands as a word of its own. */
function stateOf(text: Inline): { state: string; text: Inline } | null {
  const marked = text[0] && (text[0].type === 'code_inline' ? 0 : text[0].nesting === 1 && closeOf(text, 0) === 2 ? 1 : -1)
  if (marked !== undefined && marked >= 0) {
    const word = new RegExp(`^(${STATE})$`, 'i').exec(text[marked]!.content.trim())?.[1]
    const rest = text.slice(marked ? 3 : 1)
    const after = rest[0]?.type === 'text' ? rest[0].content : ''
    return word && (!rest.length || /^\s*[,;.–\u2014(]|^\s+-\s/.test(after)) ? { state: word, text: trimStart(rest, /^\s*(?:[,;.–\u2014]\s*|-\s+)?/) } : null
  }
  const [head, tail] = [text[0], text.at(-1)]
  const first = head?.type === 'text' ? FIRST_STATE.exec(head.content) : null
  if (first) return { state: first[1]!, text: trimStart(text, FIRST_STATE) }
  const last = tail?.type === 'text' ? LAST_STATE.exec(tail.content) : null
  if (!last) return null
  const kept = tail!.content.slice(0, last.index)
  return { state: last[1]!, text: [...text.slice(0, -1), ...(kept ? [{ ...tail!, content: kept } as Token] : [])] }
}

function tableOf(inside: Inline): Block {
  const rows: Inline[][] = []
  for (const token of inside) {
    if (token.type === 'tr_open') rows.push([])
    if (token.type === 'inline') rows.at(-1)?.push((token.children ?? []).filter((child) => child.type !== 'text' || child.content))
  }
  return { kind: 'table', head: rows[0] ?? [], rows: rows.slice(1) }
}

function trimStart(inline: Inline, start: RegExp): Inline {
  const first = inline[0]
  if (first?.type !== 'text') return inline
  const content = first.content.replace(start, '')
  return content ? [{ ...first, content } as Token, ...inline.slice(1)] : inline.slice(1)
}

function withoutColon(inline: Inline): Inline {
  const last = inline.at(-1)
  return last?.type === 'text' ? [...inline.slice(0, -1), { ...last, content: last.content.replace(/\s*:\s*$/, '') } as Token] : inline
}
