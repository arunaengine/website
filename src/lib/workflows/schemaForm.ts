// The form model of a JSON Schema (2020-12), ported from uwe's run page: local `$ref`, nullable
// unions, `allOf` and `if`/`then`/`else`, nf-schema paths and sample sheets, uwe file formats,
// and the field a node diagnostic belongs to. The rendering lives in the components.

export type Schema = Record<string, unknown>

export type FieldKind =
  | 'object'
  | 'array'
  | 'choice'
  | 'boolean'
  | 'integer'
  | 'number'
  | 'string'
  | 'file'
  | 'directory'
  /** A path that may name a file or a folder, nf-schema's `path`. */
  | 'path'
  /** A glob of files, nf-schema's `file-path-pattern`. */
  | 'pattern'
  /** A CSV or TSV file with one row per sample, checked by its own schema. */
  | 'sample-sheet'
  | 'any'

export interface FormField {
  /** RFC 6901 pointer of the value, "" for the root. */
  pointer: string
  name: string
  title: string
  description?: string
  /** Longer help, nf-schema's `help_text`. */
  helpText?: string
  /** The title and description of the `allOf` group the field comes from, as nf-core names its sections. */
  section?: string
  sectionDescription?: string
  kind: FieldKind
  required: boolean
  nullable: boolean
  choices?: unknown[]
  default?: unknown
  /** EDAM formats the file takes, from uwe's `fileFormat`. */
  fileFormats: string[]
  /** Files that travel with the file, from uwe's `secondaryFiles` patterns. */
  secondaryFiles: string[]
  /** The schema of the rows of a sample sheet, or its address. */
  sheetSchema?: unknown
  hidden: boolean
  children: FormField[]
  /** The schema of one item of a list. */
  items?: Schema
  schema: Schema
}

const MAX_DEPTH = 32

// ── JSON Pointer (RFC 6901) ──────────────────────────────────────────────────

export function escapeToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1')
}

export function unescapeToken(token: string): string {
  return token.replace(/~1/g, '/').replace(/~0/g, '~')
}

export function joinPointer(base: string, token: string | number): string {
  return `${base}/${escapeToken(String(token))}`
}

export function pointerTokens(pointer: string): string[] {
  if (pointer === '' || pointer === '#') return []
  const bare = pointer.startsWith('#') ? decodeURIComponent(pointer.slice(1)) : pointer
  if (!bare.startsWith('/')) throw new Error(`${pointer} is not a JSON pointer`)
  return bare.slice(1).split('/').map(unescapeToken)
}

/** The value at a pointer, or undefined. */
export function valueAt(document: unknown, pointer: string): unknown {
  let at: unknown = document
  for (const token of pointerTokens(pointer)) {
    if (Array.isArray(at)) at = at[Number(token)]
    else if (at && typeof at === 'object' && Object.prototype.hasOwnProperty.call(at, token)) at = (at as Record<string, unknown>)[token]
    else return undefined
  }
  return at
}

// ── Resolving ────────────────────────────────────────────────────────────────

const isSchema = (value: unknown): value is Schema => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function without(schema: Schema, keys: string[]): Schema {
  const copy = { ...schema }
  for (const key of keys) delete copy[key]
  return copy
}

/**
 * A schema with its local `$ref` followed (siblings win, as in 2020-12) and a nullable union
 * narrowed to its other member. A reference outside the document is left as it is.
 */
export function resolveSchema(part: unknown, root: Schema): Schema & { nullable?: boolean } {
  let found: Schema = isSchema(part) ? part : {}
  let nullable = false
  for (let depth = 0; typeof found.$ref === 'string' && depth < MAX_DEPTH; depth++) {
    const reference = found.$ref as string
    if (!reference.startsWith('#')) break
    let target: unknown
    try {
      target = valueAt(root, reference)
    } catch {
      target = undefined
    }
    // Draft 7 schemas name `definitions`; an unknown pointer may still name a definition.
    if (!isSchema(target)) {
      const name = reference.split('/').pop() ?? ''
      target = (root.$defs as Schema | undefined)?.[name] ?? (root.definitions as Schema | undefined)?.[name]
    }
    found = { ...(isSchema(target) ? target : {}), ...without(found, ['$ref']) }
  }
  const union = (found.anyOf ?? found.oneOf) as unknown[] | undefined
  if (Array.isArray(union) && !found.type && !found.properties) {
    const members = union.map((member) => resolveSchema(member, root))
    const others = members.filter((member) => member.type !== 'null')
    if (others.length < members.length) nullable = true
    if (others.length === 1) found = { ...others[0], ...without(found, ['anyOf', 'oneOf']) }
  }
  if (Array.isArray(found.type)) {
    const types = found.type.filter((type) => type !== 'null')
    if (types.length < found.type.length) nullable = true
    if (types.length === 1) found = { ...found, type: types[0] }
  }
  return nullable ? { ...found, nullable: true } : found
}

/** The kind of field for a resolved schema. */
export function fieldKind(schema: Schema): FieldKind {
  if (Array.isArray(schema.enum)) return 'choice'
  let type = Array.isArray(schema.type) ? schema.type.find((item) => item !== 'null') : schema.type
  if (!type && isSchema(schema.properties)) type = 'object'
  if (type === 'string') {
    const format = schema.format
    // nf-schema names a sample sheet by a file path that has a schema of its own.
    if (format === 'file-path' && (schema.schema !== undefined || isSchema(schema.items))) return 'sample-sheet'
    if (format === 'file-path') return 'file'
    if (format === 'directory-path') return 'directory'
    if (format === 'path') return 'path'
    if (format === 'file-path-pattern') return 'pattern'
    if (schema.fileFormat !== undefined || schema.secondaryFiles !== undefined) return 'file'
  }
  if (type === 'object' || type === 'array' || type === 'boolean' || type === 'integer' || type === 'number' || type === 'string') return type
  return 'any'
}

function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => (isSchema(item) && typeof item.pattern === 'string' ? item.pattern : String(item)))
  return value === undefined ? [] : [String(value)]
}

// ── Conditionals ─────────────────────────────────────────────────────────────

/** Whether `values` meet the `if` of a conditional: `const`, `enum` and `type` of properties, and `required`. */
export function conditionHolds(condition: unknown, values: Record<string, unknown>): boolean {
  if (!isSchema(condition)) return Boolean(condition)
  for (const name of (condition.required as string[] | undefined) ?? []) if (!(name in values)) return false
  for (const [name, wanted] of Object.entries((condition.properties as Record<string, Schema> | undefined) ?? {})) {
    if (!(name in values) || !isSchema(wanted)) continue
    const value = values[name]
    if ('const' in wanted && value !== wanted.const) return false
    if (Array.isArray(wanted.enum) && !wanted.enum.includes(value)) return false
    if (wanted.type === 'boolean' && typeof value !== 'boolean') return false
    if (wanted.type === 'string' && typeof value !== 'string') return false
  }
  if (Array.isArray(condition.allOf)) return condition.allOf.every((part) => conditionHolds(part, values))
  if (isSchema(condition.not)) return !conditionHolds(condition.not, values)
  return true
}

interface Section {
  title: string
  description?: string
}

// The properties and required names of an object, its `allOf` groups and the branches the
// values choose, in that order; a name seen first keeps its place and its `allOf` section.
function objectParts(schema: Schema, root: Schema, values: Record<string, unknown>, depth: number) {
  const properties: Array<[string, unknown]> = []
  const required = new Set<string>()
  const sections = new Map<string, Section>()
  const add = (part: Schema, level: number, section?: Section) => {
    if (level > MAX_DEPTH) return
    for (const [name, item] of Object.entries((part.properties as Record<string, unknown> | undefined) ?? {})) {
      if (properties.some(([known]) => known === name)) continue
      properties.push([name, item])
      if (section) sections.set(name, section)
    }
    for (const name of (part.required as string[] | undefined) ?? []) required.add(name)
    for (const member of (part.allOf as unknown[] | undefined) ?? []) {
      const resolved = resolveSchema(member, root)
      const own = typeof resolved.title === 'string' && resolved.title
        ? { title: resolved.title, description: typeof resolved.description === 'string' ? resolved.description : undefined }
        : section
      add(resolved, level + 1, own)
    }
    if (part.if !== undefined) {
      const branch = conditionHolds(resolveSchema(part.if, root), values) ? part.then : part.else
      if (branch !== undefined) add(resolveSchema(branch, root), level + 1, section)
    }
  }
  add(schema, depth)
  return { properties, required, sections }
}

// ── The form ─────────────────────────────────────────────────────────────────

/** The fields of `schema` for `values`; branches follow the values, so build again after a change. */
export function buildForm(schema: Schema, values: unknown = {}): FormField {
  const top = resolveSchema(schema, schema)
  const kind = fieldKind(top)
  return field(top, schema, values, '', '', kind === 'object' || isSchema(top.properties), 0)
}

/** A schema key as a person reads it when the schema names no title: `genome_index` is "Genome index". */
export function plainName(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : name
}

function field(part: Schema, root: Schema, value: unknown, pointer: string, name: string, required: boolean, depth: number): FormField {
  const schema = resolveSchema(part, root)
  const kind = fieldKind(schema)
  const base: FormField = {
    pointer,
    name,
    // A title that only repeats the key reads as the key would.
    title: typeof schema.title === 'string' && schema.title !== name ? schema.title : plainName(name),
    description: typeof schema.description === 'string' ? schema.description : undefined,
    helpText: typeof schema.help_text === 'string' && schema.help_text ? schema.help_text : undefined,
    kind,
    required,
    nullable: schema.nullable === true,
    choices: Array.isArray(schema.enum) ? schema.enum : undefined,
    default: schema.default,
    fileFormats: list(schema.fileFormat),
    secondaryFiles: list(schema.secondaryFiles),
    sheetSchema: kind === 'sample-sheet' ? schema.schema ?? schema.items : undefined,
    // nf-schema hides expert parameters behind `hidden`.
    hidden: schema.hidden === true,
    children: [],
    schema,
  }
  if (depth > MAX_DEPTH) return { ...base, kind: 'any' }
  if (kind === 'object') {
    const current = isSchema(value) ? value : {}
    const { properties, required: names, sections } = objectParts(schema, root, current, depth)
    base.children = properties.map(([key, item]) => {
      const child = field(item as Schema, root, current[key], joinPointer(pointer, key), key, names.has(key), depth + 1)
      const section = sections.get(key)
      return section ? { ...child, section: section.title, sectionDescription: section.description } : child
    })
  } else if (kind === 'array') {
    const items = resolveSchema(schema.items, root)
    base.items = items
    if (!base.fileFormats.length) base.fileFormats = list(items.fileFormat)
    base.children = (Array.isArray(value) ? value : []).map((item, index) =>
      field(items, root, item, joinPointer(pointer, index), `item ${index + 1}`, true, depth + 1))
  }
  return base
}

const OUTPUT_NAMES = new Set(['outdir', 'output_dir', 'out_dir'])

/** A top-level output folder such as nf-core's `outdir`: a name the run writes to, never data to pick. */
export function isOutputPathField(field: FormField): boolean {
  const top = field.pointer.startsWith('/') && !field.pointer.slice(1).includes('/')
  return top && OUTPUT_NAMES.has(field.name.toLowerCase()) && (field.kind === 'directory' || field.kind === 'path' || field.kind === 'string')
}

/** Every field of the form, depth first, the root included. */
export function formFields(form: FormField): FormField[] {
  return [form, ...form.children.flatMap(formFields)]
}

/** The fields with a value of their own: no objects or lists. */
export function leafFields(form: FormField): FormField[] {
  return formFields(form).filter((entry) => entry.kind !== 'object' && entry.kind !== 'array')
}

// ── Values ───────────────────────────────────────────────────────────────────

/** Whether a text is a whole number that JSON keeps exactly, like `-12`; not `3.5` or `1e3`. */
export function wholeNumber(text: string): boolean {
  return /^[+-]?\d+$/.test(text) && Number.isSafeInteger(Number(text))
}

/**
 * The typed value of a field's text; undefined when it is empty. A text that is no number goes
 * as typed, so the node's check refuses it instead of the form cutting it.
 */
export function readFieldText(kind: FieldKind, text: string): unknown {
  if (text === '') return undefined
  const trimmed = text.trim()
  if (kind === 'integer') return wholeNumber(trimmed) ? Number(trimmed) : text
  if (kind === 'number') return trimmed !== '' && Number.isFinite(Number(trimmed)) ? Number(trimmed) : text
  if (kind === 'any') {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return text
}

/**
 * A copy of `values` with the value at `pointer` set, or removed when undefined. With the `form` of
 * the values, an optional group goes with its last value, so it counts as left out again.
 */
export function setValue(values: unknown, pointer: string, value: unknown, form?: FormField | null): unknown {
  const tokens = pointerTokens(pointer)
  if (!tokens.length) return value
  const [head, ...rest] = tokens
  const inner = rest.length ? `/${rest.map(escapeToken).join('/')}` : ''
  if (Array.isArray(values)) {
    const copy = [...values]
    const index = Number(head)
    const next = rest.length ? setValue(copy[index], inner, value, form?.children[index]) : value
    if (next === undefined) copy.splice(index, 1)
    else copy[index] = next
    return copy
  }
  const copy: Record<string, unknown> = isSchema(values) ? { ...values } : {}
  const group = form?.children.find((child) => child.name === head)
  const next = rest.length ? setValue(copy[head], inner, value, group) : value
  const emptied = value === undefined && group?.required === false && isSchema(next) && !Object.keys(next).length
  if (next === undefined || emptied) delete copy[head]
  else Object.defineProperty(copy, head, { value: next, enumerable: true, writable: true, configurable: true })
  return copy
}

/** The list of `field` with one more item. The whole list is set: a place without a value would make an object of it. */
export function withItem(values: unknown, field: FormField): unknown[] {
  const kind = field.items ? fieldKind(field.items) : 'string'
  const seed = field.items?.default !== undefined ? field.items.default : (kind === 'boolean' ? false : kind === 'object' ? {} : kind === 'array' ? [] : '')
  const items = valueAt(values, field.pointer)
  return [...(Array.isArray(items) ? items : []), seed]
}

// ── Diagnostics ──────────────────────────────────────────────────────────────

/** A message of the node's value check, as uwe and JSON Schema validators give it. */
export interface ValueDiagnostic {
  message: string
  severity?: 'error' | 'warning'
  /** The pointer of the value, `instance_path` in uwe, `instancePath` in Ajv. */
  instance_path?: string
  instancePath?: string
  keyword?: string
  /** The missing input of a `required` message, as uwe names it: `a.b[2]`. */
  input?: string
  params?: { missingProperty?: string }
}

/**
 * The pointer of the field a diagnostic belongs to: the pointer itself, the missing property of a
 * `required` message, or else the closest field above it; "" is the form as a whole.
 */
export function diagnosticTarget(diagnostic: ValueDiagnostic, pointers: ReadonlySet<string>): string {
  let pointer = diagnostic.instance_path ?? diagnostic.instancePath ?? ''
  if (diagnostic.keyword === 'required') {
    const missing = diagnostic.params?.missingProperty
    if (missing !== undefined && pointers.has(joinPointer(pointer, missing))) return joinPointer(pointer, missing)
    if (diagnostic.input) {
      const named = `/${diagnostic.input.replace(/\[(\d+)\]/g, '.$1').split(/[.|]/).map(escapeToken).join('/')}`
      if (pointers.has(named)) return named
    }
  }
  while (pointer && !pointers.has(pointer)) pointer = pointer.slice(0, pointer.lastIndexOf('/'))
  return pointer
}

/** The diagnostics by the pointer of their field. */
export function diagnosticsByField(diagnostics: readonly ValueDiagnostic[], form: FormField): Map<string, ValueDiagnostic[]> {
  const pointers = new Set(formFields(form).map((entry) => entry.pointer))
  const found = new Map<string, ValueDiagnostic[]>()
  for (const diagnostic of diagnostics) {
    const target = diagnosticTarget(diagnostic, pointers)
    found.set(target, [...(found.get(target) ?? []), diagnostic])
  }
  return found
}

const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six']

/** What a data input takes in plain words, such as "Two FASTQ files". A number shows only when the schema states it. */
export function takesText(field: FormField, formatName: (format: string) => string): string {
  const kind = field.kind === 'array' && field.items ? fieldKind(field.items) : field.kind
  const [one, many] = kind === 'directory' ? ['folder', 'folders'] : kind === 'path' ? ['file or folder', 'files or folders'] : kind === 'sample-sheet' ? ['sample sheet', 'sample sheets'] : ['file', 'files']
  const formats = field.fileFormats.map(formatName).join(' or ')
  const named = (noun: string) => [formats, noun].filter(Boolean).join(' ')
  const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
  if (field.kind !== 'array') return upper(named(one))
  const { minItems: least, maxItems: most } = field.schema as { minItems?: unknown; maxItems?: unknown }
  if (typeof least !== 'number' || least < 1) return upper(named(many))
  const count = NUMBERS[least] ?? String(least)
  return least === most ? `${count} ${named(least === 1 ? one : many)}` : `${count} or more ${named(many)}`
}
