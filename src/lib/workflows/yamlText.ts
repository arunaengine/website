// The YAML text of `.uwe.yaml` files: reads block and flow YAML into JSON values and writes JSON
// values back as block-style YAML, the way uwe's own reader and writer do. Comments, anchors and
// tags do not survive: uwe reads the file as JSON values too.

export type Json = null | boolean | number | string | Json[] | JsonObject
export interface JsonObject {
  [key: string]: Json
}

/** A text that is not YAML this reader knows; `line` is 1-based. */
export class YamlError extends Error {
  constructor(
    message: string,
    public line: number,
  ) {
    super(`line ${line}: ${message}`)
    this.name = 'YamlError'
  }
}

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Sets a key without letting `__proto__` reach the prototype. */
export function setKey(object: JsonObject, key: string, value: Json) {
  Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true })
}

// ── Reading ──────────────────────────────────────────────────────────────────

const BLOCK_HEADER = /^([|>])([-+]?)(\d?)([-+]?)$/

/** The first document of a YAML text as a JSON value; an empty text is null. */
export function readYaml(text: string): Json {
  return new Reader(text).document()
}

class Reader {
  private lines: string[]
  private at = 0

  constructor(text: string) {
    this.lines = text.replace(/\r\n?/g, '\n').split('\n')
  }

  document(): Json {
    // Directives and the start marker come before the content.
    while (this.at < this.lines.length) {
      const line = stripComment(this.lines[this.at]).trimEnd()
      if (line === '' || line.startsWith('%')) this.at++
      else if (line === '---') this.at++
      else if (line.startsWith('--- ')) {
        this.lines[this.at] = this.lines[this.at].slice(4)
        break
      } else break
    }
    const end = this.lines.findIndex((line, index) => index >= this.at && /^(---|\.\.\.)(\s|$)/.test(line))
    if (end >= 0) this.lines = this.lines.slice(0, end)
    const value = this.node(0)
    this.skipBlank()
    if (this.at < this.lines.length) this.fail('there is text after the end of the document')
    return value
  }

  private fail(message: string, line = this.at): never {
    throw new YamlError(message, Math.min(line, this.lines.length - 1) + 1)
  }

  private indent(line: string): number {
    let count = 0
    while (line[count] === ' ') count++
    if (line[count] === '\t' && stripComment(line).trim() !== '') this.fail('tabs cannot indent YAML')
    return count
  }

  private skipBlank() {
    while (this.at < this.lines.length && stripComment(this.lines[this.at]).trim() === '') this.at++
  }

  /** The next line with content, or null at the end. */
  private peek(): { indent: number; content: string } | null {
    this.skipBlank()
    if (this.at >= this.lines.length) return null
    const line = this.lines[this.at]
    const indent = this.indent(line)
    return { indent, content: stripComment(line).slice(indent).trimEnd() }
  }

  /** A value whose lines are indented by at least `least`. */
  private node(least: number): Json {
    const next = this.peek()
    if (!next || next.indent < least) return null
    if (isDash(next.content)) return this.sequence(next.indent)
    if (mappingKey(next.content, this.at)) return this.mapping(next.indent)
    this.at++
    return this.inline(next.content, next.indent - 1, false)
  }

  private mapping(indent: number): JsonObject {
    const object: JsonObject = {}
    for (;;) {
      const next = this.peek()
      if (!next || next.indent < indent) break
      if (next.indent > indent) this.fail('this line is indented more than the keys above it')
      if (isDash(next.content)) break
      const entry = mappingKey(next.content, this.at)
      if (!entry) this.fail('expected a key followed by a colon')
      if (Object.prototype.hasOwnProperty.call(object, entry.key)) this.fail(`the key ${entry.key} is there twice`)
      this.at++
      setKey(object, entry.key, this.inline(entry.rest, indent, true))
    }
    return object
  }

  private sequence(indent: number): Json[] {
    const items: Json[] = []
    for (;;) {
      const next = this.peek()
      if (!next || next.indent !== indent || !isDash(next.content)) {
        if (next && next.indent > indent) this.fail('this line is indented more than the items above it')
        break
      }
      const rest = next.content.slice(1)
      const spaces = rest.length - rest.trimStart().length
      const item = rest.trimStart()
      const column = indent + 1 + spaces
      if (item && (isDash(item) || (mappingKey(item, this.at) && !isFlowStart(item)))) {
        // An item that opens a mapping or a list on its dash line: read it as if it began there.
        this.lines[this.at] = ' '.repeat(column) + item
        items.push(isDash(item) ? this.sequence(column) : this.mapping(column))
        continue
      }
      this.at++
      items.push(this.inline(item, indent, false))
    }
    return items
  }

  /** The value after a key or a dash on the same line, or on the lines below it. */
  private inline(rest: string, indent: number, keyed: boolean): Json {
    let text = rest.trim()
    if (text.startsWith('&') || text.startsWith('*')) this.fail('YAML anchors and aliases are not supported', this.at - 1)
    if (text.startsWith('!')) text = text.replace(/^!\S*\s*/, '')
    if (text === '') {
      const next = this.peek()
      if (!next) return null
      if (next.indent > indent) return this.node(next.indent)
      // A list may sit at the indent of its key.
      if (keyed && next.indent === indent && isDash(next.content)) return this.sequence(indent)
      return null
    }
    if (BLOCK_HEADER.test(text)) return this.blockScalar(text, indent)
    if (isFlowStart(text)) return this.flow(text, indent)
    if (text.startsWith('"') || text.startsWith("'")) return this.quoted(text, indent)
    return resolvePlain(this.plainContinued(text, indent))
  }

  // Lines indented below a plain scalar continue it, folded with spaces.
  private plainContinued(first: string, indent: number): string {
    let text = first
    for (;;) {
      const at = this.at
      const next = this.peek()
      if (!next || next.indent <= indent || mappingKey(next.content, this.at) || isDash(next.content)) {
        this.at = at
        return text
      }
      text += ` ${next.content.trim()}`
      this.at++
    }
  }

  private quoted(first: string, indent: number): Json {
    const quote = first[0]
    let text = first
    const start = this.at - 1
    for (;;) {
      const closed = quoteEnd(text, quote)
      if (closed >= 0) {
        const after = text.slice(closed + 1).trim()
        if (after) this.fail(`unexpected text after a quoted value: ${after}`, this.at - 1)
        const body = text.slice(1, closed)
        return quote === '"' ? unescapeDouble(body, start) : body.replace(/''/g, "'")
      }
      if (this.at >= this.lines.length) this.fail('a quoted value is never closed', start)
      const line = this.lines[this.at]
      if (line.trim() && this.indent(line) <= indent) this.fail('a quoted value is never closed', start)
      text += line.trim() ? ` ${line.trim()}` : '\n'
      this.at++
    }
  }

  private blockScalar(header: string, indent: number): string {
    const match = BLOCK_HEADER.exec(header)!
    const literal = match[1] === '|'
    const chomp = match[2] || match[4]
    const explicit = match[3] ? Number(match[3]) : 0
    const body: string[] = []
    let content = explicit ? indent + explicit : 0
    while (this.at < this.lines.length) {
      const line = this.lines[this.at]
      if (line.trim() === '') {
        body.push('')
        this.at++
        continue
      }
      const own = this.indent(line)
      if (!content) content = own
      if (own < content || own <= indent) break
      body.push(line.slice(content))
      this.at++
    }
    let trailing = 0
    while (body.length && body[body.length - 1] === '') {
      body.pop()
      trailing++
    }
    const text = literal ? body.join('\n') : fold(body)
    if (!body.length) return chomp === '+' ? '\n'.repeat(trailing) : ''
    if (chomp === '-') return text
    if (chomp === '+') return `${text}\n${'\n'.repeat(trailing)}`
    return `${text}\n`
  }

  // A flow collection may span lines; it ends where its brackets close.
  private flow(first: string, indent: number): Json {
    const start = this.at - 1
    let text = first
    while (!flowClosed(text)) {
      if (this.at >= this.lines.length) this.fail('a [ or { is never closed', start)
      const line = this.lines[this.at]
      const stripped = stripComment(line).trim()
      if (stripped && this.indent(line) <= indent) this.fail('a [ or { is never closed', start)
      text += ` ${stripped}`
      this.at++
    }
    const parser = new FlowParser(text, start + 1)
    const value = parser.value()
    parser.end()
    return value
  }
}

function isDash(content: string): boolean {
  return content === '-' || content.startsWith('- ')
}

function isFlowStart(text: string): boolean {
  return text.startsWith('[') || text.startsWith('{')
}

/** The key and the rest of a `key: value` line, or null when the line holds no key. */
function mappingKey(content: string, line: number): { key: string; rest: string } | null {
  if (content.startsWith('"') || content.startsWith("'")) {
    const end = quoteEnd(content, content[0])
    if (end < 0) return null
    const after = content.slice(end + 1)
    const colon = /^\s*:(\s|$)/.exec(after)
    if (!colon) return null
    const body = content.slice(1, end)
    const key = content[0] === '"' ? unescapeDouble(body, line) : body.replace(/''/g, "'")
    return { key, rest: after.slice(colon[0].length) }
  }
  if (isFlowStart(content) || content.startsWith('#') || isDash(content)) return null
  if (content.startsWith('? ')) throw new YamlError('complex keys are not supported', line + 1)
  for (let index = 0; index < content.length; index++) {
    if (content[index] === ':' && (index + 1 === content.length || content[index + 1] === ' ')) {
      const key = content.slice(0, index).trim()
      return { key: keyText(resolvePlain(key)), rest: content.slice(index + 1) }
    }
  }
  return null
}

// JSON keys are text: `1: x` has the key "1", as uwe reads it.
function keyText(value: Json): string {
  return value === null ? 'null' : String(value)
}

/** The index of the quote that closes a quoted value opened at 0, or -1. */
function quoteEnd(text: string, quote: string): number {
  for (let index = 1; index < text.length; index++) {
    const char = text[index]
    if (quote === '"' && char === '\\') {
      index++
      continue
    }
    if (char === quote) {
      if (quote === "'" && text[index + 1] === "'") {
        index++
        continue
      }
      return index
    }
  }
  return -1
}

/** The line without a trailing comment; `#` starts one at the start or after a space. */
function stripComment(line: string): string {
  let quote = ''
  for (let index = 0; index < line.length; index++) {
    const char = line[index]
    if (quote) {
      if (quote === '"' && char === '\\') index++
      else if (char === quote) quote = ''
      continue
    }
    if ((char === '"' || char === "'") && (index === 0 || /[\s:[{,-]/.test(line[index - 1]))) quote = char
    else if (char === '#' && (index === 0 || /\s/.test(line[index - 1]))) return line.slice(0, index)
  }
  return line
}

function flowClosed(text: string): boolean {
  let depth = 0
  let quote = ''
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quote) {
      if (quote === '"' && char === '\\') index++
      else if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '[' || char === '{') depth++
    else if (char === ']' || char === '}') depth--
  }
  return depth <= 0 && !quote
}

function fold(lines: string[]): string {
  let text = ''
  let empty = 0
  let started = false
  let previousMore = false
  for (const line of lines) {
    if (line === '') {
      empty++
      continue
    }
    const more = line.startsWith(' ') || line.startsWith('\t')
    if (!started) text += '\n'.repeat(empty) + line
    else if (empty) text += (more || previousMore ? '\n' : '') + '\n'.repeat(empty) + line
    else text += (more || previousMore ? '\n' : ' ') + line
    started = true
    empty = 0
    previousMore = more
  }
  return text
}

const ESCAPES: Record<string, string> = {
  '0': '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b',
  ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: ' ', P: ' ',
}

function unescapeDouble(body: string, line: number): string {
  let text = ''
  for (let index = 0; index < body.length; index++) {
    const char = body[index]
    if (char !== '\\') {
      text += char
      continue
    }
    const next = body[++index]
    if (next in ESCAPES) text += ESCAPES[next]
    else if (next === 'x' || next === 'u' || next === 'U') {
      const size = next === 'x' ? 2 : next === 'u' ? 4 : 8
      const hex = body.slice(index + 1, index + 1 + size)
      if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== size) throw new YamlError(`\\${next} needs ${size} hex digits`, line + 1)
      text += String.fromCodePoint(parseInt(hex, 16))
      index += size
    } else throw new YamlError(`unknown escape \\${next ?? ''}`, line + 1)
  }
  return text
}

/** A plain scalar by the YAML 1.2 core schema: null, booleans, numbers, else text. */
function resolvePlain(text: string): Json {
  if (text === '' || text === '~' || /^(null|Null|NULL)$/.test(text)) return null
  if (/^(true|True|TRUE)$/.test(text)) return true
  if (/^(false|False|FALSE)$/.test(text)) return false
  if (/^[-+]?[0-9]+$/.test(text)) return Number(text)
  if (/^0o[0-7]+$/.test(text)) return parseInt(text.slice(2), 8)
  if (/^0x[0-9a-fA-F]+$/.test(text)) return parseInt(text.slice(2), 16)
  if (/^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/.test(text)) return Number(text)
  // JSON has no infinity or NaN; uwe reads them as null too.
  if (/^[-+]?\.(inf|Inf|INF)$/.test(text) || /^\.(nan|NaN|NAN)$/.test(text)) return null
  return text
}

class FlowParser {
  private at = 0

  constructor(
    private text: string,
    private line: number,
  ) {}

  private fail(message: string): never {
    throw new YamlError(message, this.line)
  }

  private space() {
    while (this.at < this.text.length && /\s/.test(this.text[this.at])) this.at++
  }

  end() {
    this.space()
    if (this.at < this.text.length) this.fail(`unexpected text after a [ ] or { }: ${this.text.slice(this.at)}`)
  }

  value(): Json {
    this.space()
    const char = this.text[this.at]
    if (char === '[') return this.list()
    if (char === '{') return this.object()
    if (char === '"' || char === "'") return this.quoted()
    if (char === '&' || char === '*') this.fail('YAML anchors and aliases are not supported')
    return resolvePlain(this.plain(false))
  }

  private quoted(): string {
    const quote = this.text[this.at]
    const end = quoteEnd(this.text.slice(this.at), quote)
    if (end < 0) this.fail('a quoted value is never closed')
    const body = this.text.slice(this.at + 1, this.at + end)
    this.at += end + 1
    return quote === '"' ? unescapeDouble(body, this.line - 1) : body.replace(/''/g, "'")
  }

  // A plain scalar ends at `,`, a closing bracket, or for a key at `: `.
  private plain(key: boolean): string {
    const start = this.at
    while (this.at < this.text.length) {
      const char = this.text[this.at]
      if (char === ',' || char === ']' || char === '}' || char === '[' || char === '{') break
      if (char === ':' && (key || /[\s,\]}]/.test(this.text[this.at + 1] ?? ' '))) break
      this.at++
    }
    return this.text.slice(start, this.at).trim()
  }

  private list(): Json[] {
    this.at++
    const items: Json[] = []
    for (;;) {
      this.space()
      if (this.text[this.at] === ']') {
        this.at++
        return items
      }
      items.push(this.value())
      this.space()
      if (this.text[this.at] === ',') this.at++
      else if (this.text[this.at] !== ']') this.fail('expected , or ] in a list')
    }
  }

  private object(): JsonObject {
    this.at++
    const object: JsonObject = {}
    for (;;) {
      this.space()
      if (this.text[this.at] === '}') {
        this.at++
        return object
      }
      const char = this.text[this.at]
      const key = char === '"' || char === "'" ? this.quoted() : keyText(resolvePlain(this.plain(true)))
      this.space()
      let value: Json = null
      if (this.text[this.at] === ':') {
        this.at++
        this.space()
        value = this.text[this.at] === ',' || this.text[this.at] === '}' ? null : this.value()
      }
      if (Object.prototype.hasOwnProperty.call(object, key)) this.fail(`the key ${key} is there twice`)
      setKey(object, key, value)
      this.space()
      if (this.text[this.at] === ',') this.at++
      else if (this.text[this.at] !== '}') this.fail('expected , or } in a mapping')
    }
  }
}

// ── Writing ──────────────────────────────────────────────────────────────────

/** The YAML text of a JSON value, two spaces per level, ending with a line break. */
export function writeYaml(value: Json): string {
  const lines: string[] = []
  if (isJsonObject(value) && Object.keys(value).length) writeObject(lines, value, 0)
  else if (Array.isArray(value) && value.length) writeArray(lines, value, 0)
  else lines.push(`${scalar(value, 2)}\n`)
  return lines.join('')
}

function writeObject(out: string[], entries: JsonObject, indent: number) {
  for (const [key, item] of Object.entries(entries)) {
    out.push(`${' '.repeat(indent)}${keyScalar(key)}:`)
    nested(out, item, indent)
  }
}

function writeArray(out: string[], items: Json[], indent: number) {
  for (const item of items) {
    out.push(`${' '.repeat(indent)}-`)
    if (isJsonObject(item) && Object.keys(item).length) {
      // The first entry of an object shares the line of its dash.
      const inner: string[] = []
      writeObject(inner, item, indent + 2)
      out.push(` ${inner.join('').trimStart()}`)
    } else nested(out, item, indent)
  }
}

function nested(out: string[], item: Json, indent: number) {
  if (isJsonObject(item) && Object.keys(item).length) {
    out.push('\n')
    writeObject(out, item, indent + 2)
  } else if (Array.isArray(item) && item.length) {
    out.push('\n')
    writeArray(out, item, indent + 2)
  } else out.push(` ${scalar(item, indent + 2)}\n`)
}

function scalar(item: Json, indent: number): string {
  if (item === null) return 'null'
  if (typeof item === 'boolean') return String(item)
  if (typeof item === 'number') return Number.isFinite(item) ? String(item) : 'null'
  if (Array.isArray(item)) return '[]'
  if (typeof item === 'object') return '{}'
  if (blockText(item)) {
    const lines = item.endsWith('\n') ? item.slice(0, -1) : item
    const marker = item.endsWith('\n') ? '|' : '|-'
    const pad = ' '.repeat(indent)
    return `${marker}\n${lines.split('\n').map((line) => (line ? pad + line : '')).join('\n')}`
  }
  return keyScalar(item)
}

/** Whether a text of several lines can be a literal block: its lines keep their spaces. */
function blockText(text: string): boolean {
  const lines = text.endsWith('\n') ? text.slice(0, -1) : text
  return (
    lines.includes('\n')
    && !/^[ \t]/.test(lines)
    && !lines.endsWith('\n')
    // eslint-disable-next-line no-control-regex
    && !/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(text)
    && !lines.split('\n').some((line) => /[ \t]$/.test(line))
  )
}

const INDICATORS = '-?:,[]{}#&*!|>\'"%@`'
const RESERVED = new Set(['null', '~', 'true', 'false', 'yes', 'no', 'on', 'off', '.nan', '.inf', '-.inf', '+.inf'])
const NUMERIC = /^[-+]?(\d+\.?\d*([eE][-+]?\d+)?|\.\d+([eE][-+]?\d+)?|inf|infinity|nan)$/i

/** A text as a plain scalar when YAML reads it back as the same text, else double-quoted. */
function keyScalar(text: string): string {
  const plain =
    text !== ''
    && !RESERVED.has(text.toLowerCase())
    && !NUMERIC.test(text)
    && !text.startsWith('0x')
    && !text.startsWith('0o')
    && !INDICATORS.includes(text[0])
    && !/^\s/.test(text)
    && !/\s$/.test(text)
    && !text.includes(': ')
    && !text.includes(' #')
    && !text.endsWith(':')
    // eslint-disable-next-line no-control-regex
    && !/[\x00-\x1f\x7f-\x9f]/.test(text)
  return plain ? text : JSON.stringify(text)
}
