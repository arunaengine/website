// What "Mount as folder" offers for a bucket and a person, and the words for each refusal.
// The node checks every request again; these rules only leave out what would fail.
import { ApiError, type ApiRole, type FeatureStateValue, type S3CredentialSummary } from '@/lib/api'
import { errorMessage, truncateMiddle } from '@/lib/utils'
import type { System } from './commands'

export type Place = System | 'jupyter'

export const PLACES: ReadonlyArray<{ value: Place; label: string }> = [
  { value: 'windows', label: 'Windows' },
  { value: 'mac', label: 'macOS' },
  { value: 'linux', label: 'Linux' },
  { value: 'jupyter', label: 'Jupyter' },
]

const PLACE_KEY = 'aruna:mount-place'

/** The system of this computer from the browser; unknown reads as Windows. */
export function guessSystem(agent: string): System {
  if (/Windows/.test(agent)) return 'windows'
  if (/Macintosh|Mac OS X/.test(agent) && !/iPhone|iPad/.test(agent)) return 'mac'
  if (/Linux|X11|CrOS/.test(agent) && !/Android/.test(agent)) return 'linux'
  return 'windows'
}

/** The last choice in this browser, else the system of this computer. */
export function startPlace(storage: Pick<Storage, 'getItem'> | undefined, agent: string): Place {
  let saved: string | null = null
  try {
    saved = storage?.getItem(PLACE_KEY) ?? null
  } catch {
    saved = null
  }
  return PLACES.some((place) => place.value === saved) ? (saved as Place) : guessSystem(agent)
}

export function rememberPlace(storage: Pick<Storage, 'setItem'> | undefined, place: Place): void {
  try {
    storage?.setItem(PLACE_KEY, place)
  } catch {
    // A private window keeps no choice; the dialog still starts on the system.
  }
}

/** Windows and macOS mount over SMB, Linux over NFS. */
export function wayOf(system: System): 'smb' | 'nfs' {
  return system === 'linux' ? 'nfs' : 'smb'
}

export interface BucketFacts {
  name: string
  /** Kept on several nodes; the file servers serve only a bucket kept on one. */
  distributed: boolean
  /** Vault locked and locked on its node. */
  locked: boolean
  /** The node that holds the bucket publishes a REST address. */
  reachable: boolean
  nodeName: string
}

/**
 * Why no way of mounting serves the bucket, or null when one can. `cloudFiles` says whether aruna-cli
 * with Cloud Files is open here (Windows); it reads S3, so it also mounts a bucket spread over nodes.
 */
export function blocker(bucket: BucketFacts, cloudFiles = false): string | null {
  if (bucket.distributed && !cloudFiles) return `${bucket.name} is spread over several nodes. SMB and NFS serve only a bucket kept on one node. Only aruna-cli with Cloud Files on Windows mounts it.`
  if (bucket.locked) return `${bucket.name} is locked by the vault. The file server cannot read its files until a key holder unlocks it.`
  if (!bucket.reachable) return `${bucket.nodeName} publishes no address, so the portal cannot name its file server.`
  return null
}

/** The host name of the node's REST address; the node's file servers answer there (docs/deployment.md). */
export function serverName(apiBase: string, origin: string): string {
  try {
    return new URL(apiBase, origin).hostname
  } catch {
    return ''
  }
}

/** The node's REST address for aruna-cli, or null when the CLI refuses it (tunnel.rs validate_mount_url). */
export function tunnelAddress(apiBase: string, origin: string): string | null {
  try {
    const url = new URL(apiBase, origin)
    // Loopback is an IP literal or localhost; a DNS name such as 127.example.org is not.
    const host = url.hostname.toLowerCase()
    const loopback = host === 'localhost' || host === '[::1]' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
    return url.protocol === 'https:' || (url.protocol === 'http:' && loopback) ? url.href.replace(/\/+$/, '') : null
  } catch {
    return null
  }
}

// A role pattern as the node compiles it (permission_path.rs): `*` and `?` stay inside a segment,
// `**` as a whole segment spans any. Classes, braces and escapes give null: they are not read here.
function patternRegex(pattern: string): RegExp | null {
  if (/[[\]{}\\]/.test(pattern)) return null
  let out = ''
  for (let at = 0; at < pattern.length;) {
    const whole = (at === 0 || pattern[at - 1] === '/') && pattern.startsWith('**', at) && (at + 2 === pattern.length || pattern[at + 2] === '/')
    if (whole) {
      const last = at + 2 === pattern.length
      out += last ? '.*' : '(?:.*/)?'
      at += last ? 2 : 3
    } else if (pattern[at] === '*') {
      out += '[^/]*'
      at++
    } else if (pattern[at] === '?') {
      out += '[^/]'
      at++
    } else {
      out += pattern[at]!.replace(/[.+^$()|]/g, '\\$&')
      at++
    }
  }
  return new RegExp(`^${out}$`)
}

/**
 * What the caller's own roles allow on `target`: a matching Deny wins, and a pattern this page cannot
 * read makes the answer unknown, never none. The node decides again.
 */
export function pathAccess(roles: readonly Pick<ApiRole, 'permissions'>[], target: string): 'write' | 'read' | 'none' | 'unknown' {
  let best: 'write' | 'read' | 'none' = 'none'
  let unread = false
  for (const role of roles) {
    for (const [pattern, value] of Object.entries(role.permissions)) {
      const matcher = patternRegex(pattern)
      if (!matcher) {
        unread = true
        continue
      }
      if (!matcher.test(target)) continue
      const permission = value.toLowerCase()
      if (permission === 'deny') return 'none'
      if (permission === 'write') best = 'write'
      else if (permission === 'read' && best === 'none') best = 'read'
    }
  }
  return unread ? 'unknown' : best
}

/** The path the node checks before it issues a key for a folder (credentials mod.rs authorization_probe_path). */
export function probePath(realmId: string, groupId: string, nodeId: string, bucket: string, prefix: string): string {
  const folder = prefix.replace(/^\/+|\/+$/g, '')
  return `/${realmId}/g/${groupId}/data/${nodeId}/${bucket}${folder ? `/${folder}` : ''}/.aruna-delegation-probe`
}

/**
 * Why `aruna-cli mount` cannot issue its own temporary key for the folder, or null. It needs S3 keys
 * confirmed on in the group on the node (an older node without feature state is `legacy`), rights on
 * the folder, and a folder the key scope can name.
 */
export function autoKeyBlock(facts: { keys: FeatureStateValue; legacy?: boolean; access: 'write' | 'read' | 'none' | 'unknown'; bucket: string; prefix: string; groupName: string; nodeName: string }): string | null {
  if (facts.keys === 'off') return `S3 keys are off for ${facts.groupName} on ${facts.nodeName}, so aruna-cli cannot make its temporary key.`
  if (facts.keys !== 'on' && !facts.legacy) return `Whether ${facts.groupName} has S3 keys on ${facts.nodeName} is not confirmed, so aruna-cli may not get its temporary key.`
  if (facts.access === 'none') return `You may not read this folder of ${facts.groupName}.`
  if (/[?*[\]{}]/.test(`${facts.bucket}/${facts.prefix}`)) return 'aruna-cli cannot make a temporary key for a folder name with ?, *, [, ], { or }.'
  return null
}

/** A key that names only read restrictions may only read; one without restrictions has the group's rights. */
export function keyWrites(key: Pick<S3CredentialSummary, 'path_restrictions'>): boolean {
  return !key.path_restrictions.length || key.path_restrictions.some((rule) => rule.permission.toLowerCase() === 'write')
}

/** A key as a person reads it: the name given to it in this app with its shortened ID, then its rules. */
export function keyText(key: Pick<S3CredentialSummary, 'access_key_id' | 'path_restrictions'>, name: string | undefined, realmId: string, groupName: string, groupId: string): string {
  const id = name ? `${name}, ${truncateMiddle(key.access_key_id, 6, 4)}` : key.access_key_id
  const own = new RegExp(`^/${realmId}/g/${groupId}/data(/[^/*]+)?/\\*\\*$`)
  const rules = key.path_restrictions.map((rule) => {
    const permission = rule.permission.toLowerCase()
    const verb = permission === 'write' ? 'reads and writes' : permission === 'deny' ? 'may not reach' : 'reads'
    return `${verb} ${realmId && own.test(rule.pattern) ? `all data of ${groupName}` : `path ${truncateMiddle(rule.pattern, 12, 8)}`}`
  })
  return [id, ...rules].join(', ')
}

/** The live keys of the bucket's group that the bucket's node issued. */
export function bucketKeys(keys: readonly S3CredentialSummary[], groupId: string, now: number): S3CredentialSummary[] {
  return keys.filter((key) => key.status === 'active' && key.group_id === groupId && !(key.expires_at && Date.parse(key.expires_at) <= now))
}

/** Read only, and why, for a person and a key. */
export function mountAccess(groupWrites: boolean, groupName: string, key: S3CredentialSummary | null): { readOnly: boolean; reason: string | null } {
  if (!groupWrites) return { readOnly: true, reason: `You may only read in ${groupName}.` }
  if (key && !keyWrites(key)) return { readOnly: true, reason: `The key ${key.access_key_id} may only read. Pick another key to write.` }
  return { readOnly: false, reason: null }
}

/** The first network in a list that is no network in CIDR notation, or ''. */
export function badNetwork(list: readonly string[]): string {
  return (
    list.find((entry) => {
      const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(entry)
      if (v4) return v4.slice(1, 5).some((part) => Number(part) > 255) || Number(v4[5]) > 32
      const v6 = /^[0-9a-f:]*:[0-9a-f:]*\/(\d{1,3})$/i.exec(entry)
      return !(v6 && Number(v6[1]) <= 128)
    }) ?? ''
  )
}

export function splitNetworks(text: string): string[] {
  return text.split(',').map((entry) => entry.trim()).filter(Boolean)
}

/** Permission bits as the node takes them, from "0755" or "755"; null when they are none. */
export function parseMode(text: string): number | null {
  const trimmed = text.trim()
  if (!/^0?[0-7]{3,4}$/.test(trimmed)) return null
  const value = Number.parseInt(trimmed, 8)
  return value <= 0o7777 ? value : null
}

export const REASONS: Readonly<Record<string, { label: string; text: string }>> = {
  unlinked: { label: 'Deleted while open', text: 'The file was deleted while a computer still had it open and wrote to it.' },
  displaced: { label: 'Replaced by a rename', text: 'Another file was renamed onto this name while it was open.' },
  lost_life: { label: 'Changed elsewhere', text: 'The file was changed outside the file server, for example through S3, while it was open.' },
}

/** A refusal of the file server routes in words; `known` names the status codes the caller expects. */
export function refusal(error: unknown, known: Partial<Record<number, string>> = {}): string {
  if (!(error instanceof ApiError)) return 'No answer came, so it is not confirmed. Read the list again to see what happened.'
  const said = known[error.status]
  if (said) return said
  if (error.status === 400) return `The node refused the input: ${error.message}`
  if (error.code === 'distributed_bucket') return 'This bucket is spread over several nodes. The file server serves only buckets kept on one node.'
  if (error.code === 'vault_locked') return 'This bucket is locked by the vault. Unlock it first.'
  if (error.status === 403) return 'The node refused this.'
  if (error.status === 409) return 'It changed since you looked. Read the list again and try once more.'
  if (error.status === 413) return 'The group quota is full. Free some room, then publish again.'
  if (error.status === 503) return 'The storage of the node is unavailable right now. Try again later.'
  return errorMessage(error)
}

/** The bucket "Mount as folder" opens with, as the bucket page knows it. */
export interface MountTarget {
  bucket: string
  /** The node that holds the bucket; null for the connected node. */
  nodeId: string | null
  groupId: string
  prefix: string
  distributed: boolean
  locked: boolean
}

/**
 * Discards each write once, in turn. A node that does not answer would fail every other write too,
 * so the run stops there and says it once; other refusals are named per file.
 */
export async function discardEach<T extends { key: string }>(list: readonly T[], send: (item: T) => Promise<void>, nodeName: string) {
  const kept: string[] = []
  let done = 0
  let silent = false
  for (const item of list) {
    try {
      await send(item)
      done++
    } catch (cause) {
      if (!(cause instanceof ApiError) || cause.status === 503) {
        silent = true
        break
      }
      kept.push(`${item.key}: ${refusal(cause, { 404: 'already gone.', 409: 'written again since you looked, so it was kept.' })}`)
    }
  }
  const failed = silent || kept.length > 0
  const tone: 'success' | 'warning' | 'error' = !failed ? 'success' : done ? 'warning' : 'error'
  const text = `Discarded ${done} of ${list.length} retained ${list.length === 1 ? 'write' : 'writes'}.${silent ? ` ${nodeName} did not answer.` : ''}${kept.length ? ` Not discarded: ${kept.join(' ')}` : ''}`
  return { tone, text }
}
