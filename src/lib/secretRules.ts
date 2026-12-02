// The checks the node makes on a named secret (aruna/domain/core/src/vault/secrets.rs), run in
// the form first so a person sees the problem next to the field. The node still decides.
import type { SecretKind } from './api/secrets'

/** What the secret dialog does: create one, edit its info, or give it a new value. */
export type SecretDialogMode = 'create' | 'edit' | 'rotate'

export const SECRET_KINDS: SecretKind[] = ['fields', 'bearer', 'basic', 'header', 'hmac']
export const MAX_SECRET_FIELDS = 32
export const MAX_SECRET_BYTES = 16 * 1024
export const MAX_SECRET_DESCRIPTION = 1024

/** The field names a kind needs; `fields` takes any names. */
export const KIND_FIELDS: Record<SecretKind, string[] | null> = {
  fields: null,
  bearer: ['token'],
  basic: ['username', 'password'],
  header: ['value'],
  hmac: ['key'],
}

/** Settings a kind needs, and the ones it may have. */
export const KIND_SETTINGS: Record<SecretKind, { required: string[]; optional: string[] }> = {
  fields: { required: [], optional: [] },
  bearer: { required: [], optional: [] },
  basic: { required: [], optional: [] },
  header: { required: ['header'], optional: [] },
  hmac: { required: ['header'], optional: ['prefix'] },
}

export const KIND_LABELS: Record<SecretKind, string> = {
  fields: 'Value',
  bearer: 'Bearer token',
  basic: 'Username and password',
  header: 'Header value',
  hmac: 'HMAC key',
}

const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
const FIELD = /^[a-z0-9_]{1,32}$/
const HEADER = /^[A-Za-z0-9!#$%&'*+\-.^_`|~]{1,64}$/
const RESERVED_HEADERS = ['connection', 'content-length', 'cookie', 'host', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']

export function kindLabel(kind: string): string {
  return KIND_LABELS[kind as SecretKind] ?? (kind || 'Unknown')
}

export function nameProblem(name: string): string | null {
  if (!name) return 'Enter a name.'
  return NAME.test(name) ? null : 'Use 1 to 64 of a-z, 0-9, dot, underscore and hyphen, starting with a letter or digit.'
}

export function fieldNameProblem(name: string): string | null {
  return FIELD.test(name) ? null : 'Use 1 to 32 of a-z, 0-9 and underscore.'
}

export function headerProblem(name: string): string | null {
  if (!name) return 'Enter the header name.'
  if (!HEADER.test(name)) return 'Not a valid header name.'
  return RESERVED_HEADERS.includes(name.toLowerCase()) ? 'This header cannot carry a secret.' : null
}

function varintBytes(value: number): number {
  let bytes = 1
  while (value >= 0x80) {
    value = Math.floor(value / 0x80)
    bytes++
  }
  return bytes
}

/** The size of the fields as the node encodes them (postcard of the sorted map). */
export function encodedBytes(fields: Record<string, string>): number {
  const encoder = new TextEncoder()
  let total = varintBytes(Object.keys(fields).length)
  for (const [name, value] of Object.entries(fields)) {
    const key = encoder.encode(name).length
    const text = encoder.encode(value).length
    total += varintBytes(key) + key + varintBytes(text) + text
  }
  return total
}

/** What keeps these fields from being stored for the kind, or null. */
export function fieldsProblem(kind: SecretKind, fields: Record<string, string>): string | null {
  const names = Object.keys(fields)
  if (!names.length) return 'Add at least one field.'
  if (names.length > MAX_SECRET_FIELDS) return `A secret holds at most ${MAX_SECRET_FIELDS} fields.`
  const badName = names.find((name) => fieldNameProblem(name))
  if (badName !== undefined) return `Field ${badName || '(empty)'}: ${fieldNameProblem(badName)}`
  const needed = KIND_FIELDS[kind]
  if (needed && (names.length !== needed.length || needed.some((name) => !(name in fields)))) return `This kind needs ${needed.join(' and ')}.`
  if (Object.values(fields).some((value) => !value)) return 'Every field needs a value.'
  return encodedBytes(fields) > MAX_SECRET_BYTES ? 'The value is larger than 16 KiB.' : null
}

/** What keeps these settings from being stored for the kind, or null. */
export function settingsProblem(kind: SecretKind, settings: Record<string, string>): string | null {
  const allowed = KIND_SETTINGS[kind]
  for (const name of allowed.required) if (!settings[name]) return `Enter the ${name} setting.`
  for (const [name, value] of Object.entries(settings)) {
    if (!allowed.required.includes(name) && !allowed.optional.includes(name)) return `This kind takes no ${name} setting.`
    if (name === 'header') {
      const problem = headerProblem(value)
      if (problem) return problem
    } else if (value.length > 256 || !/^[\x21-\x7e]*$/.test(value)) {
      return `The ${name} setting takes up to 256 visible ASCII characters without spaces.`
    }
  }
  return null
}

const DELIVERY: Record<string, string> = { inject: 'added to its requests', verify: 'checks incoming requests', value: 'reads the value' }

/** One use rule in words: who may use the secret, how, and toward where. */
export function ruleText(rule: unknown): string {
  const entry = (rule && typeof rule === 'object' ? rule : {}) as {
    consumer?: { plugin?: { plugin_id?: string }; workflow?: { workflow_id?: string } }
    delivery?: string
    origins?: string[]
    groups?: string[]
  }
  const who = entry.consumer?.plugin ? `Plugin ${entry.consumer.plugin.plugin_id ?? ''}`
    : entry.consumer?.workflow ? `Workflow ${entry.consumer.workflow.workflow_id ?? ''}` : 'Unknown user'
  const parts = [`${who.trim()}, ${DELIVERY[entry.delivery ?? ''] ?? entry.delivery ?? 'unknown use'}`]
  if (entry.origins?.length) parts.push(`to ${entry.origins.join(', ')}`)
  if (entry.groups?.length) parts.push(`for ${entry.groups.length === 1 ? '1 group' : `${entry.groups.length} groups`}`)
  return parts.join(' ')
}
