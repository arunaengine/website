// Share links as each node keeps them: the link, its tokens, its use counters and its log.
// The seed gives an open folder link, an expired one and a password link with a visitor's uploads.
import { datasetStore } from '../datasets/store'
import { hashParts, makeSecret, makeUlid } from '../random'
import { refuse } from '../router'
import type { SimState } from '../state'
import type { Bucket } from '../world'

export type ShareTarget =
  | { kind: 'bucket'; bucket: string }
  | { kind: 'folder'; bucket: string; prefix: string }
  | { kind: 'object'; bucket: string; key: string }
  | { kind: 'dataset'; dataset_id: string }

export type ShareMode = 'read' | 'read_upload' | 'upload'

export interface ShareEvent {
  id: string
  atMs: number
  action: 'open' | 'wrong_password' | 'download' | 'upload'
  key: string | null
  bytes: number | null
  client: string | null
}

export interface ShareLink {
  id: string
  nodeSlug: string
  groupId: string
  target: ShareTarget
  mode: ShareMode
  createdBy: string
  createdAtMs: number
  label: string
  /** Unix seconds, or null for no expiry. */
  expiresAt: number | null
  /** A hash of the password; the password itself is never kept. */
  passwordHash: number | null
  secret: string
  revokedAtMs: number | null
  events: ShareEvent[]
}

export interface ShareStore {
  links: ShareLink[]
  /** Download tickets already used; each one works once. */
  spent: Set<string>
}

export const VISIT_SECONDS = 3600
export const TICKET_SECONDS = 60
// Documentation networks, so no seeded visitor looks like a real address.
const NETWORKS = ['192.0.2.0/24', '198.51.100.0/24', '203.0.113.0/24']

export function shareStore(state: SimState): ShareStore {
  return state.area('shares', () => ({ links: seed(state), spent: new Set<string>() }))
}

export function passwordHash(state: SimState, linkId: string, password: string): number {
  return hashParts(state.seed, 'share-password', linkId, password)
}

export function linkToken(link: ShareLink): string {
  return `${link.id}.${link.secret}`
}

export function visitToken(state: SimState, link: ShareLink, expiresAt: number): string {
  return `v.${link.id}.${expiresAt}.${makeSecret(43, state.seed, 'visit', link.id, link.secret, expiresAt)}`
}

export interface TicketBody {
  share: string
  bucket: string
  key: string
  versionId: string | null
  expiresAt: number
  nonce: string
}

export function ticketText(state: SimState, link: ShareLink, body: TicketBody): string {
  const part = btoa(JSON.stringify(body)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${part}.${makeSecret(43, state.seed, 'ticket', link.id, link.secret, part)}`
}

export function ticketBody(state: SimState, link: ShareLink, ticket: string): TicketBody | null {
  const [part, mac] = ticket.split('.')
  if (!part || mac !== makeSecret(43, state.seed, 'ticket', link.id, link.secret, part)) return null
  try {
    return JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')))
  } catch {
    return null
  }
}

/** The share a ticket names, read before its signature is checked. */
export function ticketShare(ticket: string): string | null {
  try {
    const body = JSON.parse(atob(ticket.split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/'))) as Partial<TicketBody>
    return typeof body.share === 'string' ? body.share : null
  } catch {
    return null
  }
}

/** The link's state at `nowSeconds`, as the owner list shows it. */
export function linkStatus(link: ShareLink, nowSeconds: number): 'active' | 'expired' | 'revoked' {
  if (link.revokedAtMs !== null) return 'revoked'
  return link.expiresAt === null || nowSeconds < link.expiresAt ? 'active' : 'expired'
}

export function targetBucket(target: ShareTarget): string | null {
  return target.kind === 'dataset' ? null : target.bucket
}

/** The key prefix names below the link are relative to. */
export function rootOf(target: ShareTarget): string {
  if (target.kind === 'folder') return target.prefix
  if (target.kind === 'object') return target.key.includes('/') ? target.key.slice(0, target.key.lastIndexOf('/') + 1) : ''
  return ''
}

export function covers(target: ShareTarget, bucket: string, key: string): boolean {
  if (target.kind === 'bucket') return target.bucket === bucket
  if (target.kind === 'folder') return target.bucket === bucket && key.startsWith(target.prefix)
  if (target.kind === 'object') return target.bucket === bucket && target.key === key
  return false
}

/** A relative object path: no leading slash, no empty, `.` or `..` segment. */
export function relativePath(path: string): boolean {
  return path.length > 0 && path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

export function bucketHere(state: SimState, name: string, slug: string): Bucket {
  const bucket = state.world.buckets.find((entry) => entry.name === name)
  if (!bucket || bucket.nodeSlug !== slug) refuse(404, 'Not found')
  return bucket
}

function seed(state: SimState): ShareLink[] {
  const { world } = state
  const day = 86_400_000
  const person = (name: string) => world.people.find((entry) => entry.name === name)!
  const plant = world.groups.find((group) => group.name === 'Plant genomics')
  if (!plant) return []
  const buckets = world.buckets.filter((bucket) => bucket.groupId === plant.id)
  const onNode = (slug: string) => buckets.find((bucket) => bucket.nodeSlug === slug)
  const links: ShareLink[] = []
  const make = (at: number, name: string, fields: Omit<ShareLink, 'id' | 'createdAtMs' | 'secret' | 'revokedAtMs' | 'events' | 'groupId' | 'passwordHash'> & { password?: string }): ShareLink => {
    const id = makeUlid(at, state.seed, 'share', name)
    const { password, ...rest } = fields
    const link: ShareLink = { ...rest, id, groupId: plant.id, createdAtMs: at, secret: makeSecret(43, state.seed, 'share-secret', id), revokedAtMs: null, events: [], passwordHash: password ? passwordHash(state, id, password) : null }
    links.push(link)
    return link
  }
  const event = (link: ShareLink, atMs: number, action: ShareEvent['action'], key: string | null = null, bytes: number | null = null) => {
    link.events.push({ id: makeUlid(atMs, state.seed, 'share-event', link.id, link.events.length), atMs, action, key, bytes, client: NETWORKS[link.events.length % NETWORKS.length]! })
  }
  const lena = person('Lena Fischer')
  const first = onNode('n1')
  if (first) {
    const page = state.store.list(first, '', '/', '', 1000)
    const prefix = page.prefixes[0]
    const object = page.objects[0] ?? state.store.list(first, prefix ?? '', '', '', 1).objects[0]
    if (prefix) {
      const open = make(world.epochMs + 18 * day, 'folder', { nodeSlug: 'n1', target: { kind: 'folder', bucket: first.name, prefix }, mode: 'read', createdBy: lena.id, label: 'Field partners', expiresAt: Math.floor((world.epochMs + 60 * day) / 1000) })
      const files = state.store.list(first, prefix, '', '', 3).objects
      event(open, world.epochMs + 19 * day, 'open')
      files.forEach((file, index) => event(open, world.epochMs + 19 * day + (index + 1) * 60_000, 'download', file.key, file.size))
      event(open, world.epochMs + 23 * day, 'open')
    }
    if (object) {
      const ended = make(world.epochMs + 2 * day, 'object', { nodeSlug: 'n1', target: { kind: 'object', bucket: first.name, key: object.key }, mode: 'read', createdBy: lena.id, label: 'Review copy', expiresAt: Math.floor((world.epochMs + 9 * day) / 1000) })
      event(ended, world.epochMs + 3 * day, 'open')
      event(ended, world.epochMs + 3 * day + 120_000, 'download', object.key, object.size)
    }
  }
  const second = onNode('n2')
  if (second) {
    // The visitor's files are written once, when this store is made, and dated to their upload.
    const inbox = make(world.epochMs + 20 * day, 'inbox', { nodeSlug: 'n2', target: { kind: 'folder', bucket: second.name, prefix: 'from-partners/' }, mode: 'read_upload', createdBy: lena.id, label: 'Partner uploads', expiresAt: null, password: 'example-password' })
    event(inbox, world.epochMs + 21 * day, 'wrong_password')
    event(inbox, world.epochMs + 21 * day + 30_000, 'open')
    for (const [index, name] of ['site-a-counts.csv', 'site-b-counts.csv'].entries()) {
      const body = new TextEncoder().encode(`plot,count\n${index + 1},${10 + index * 7}\n`)
      const version = state.store.put(second, `from-partners/${name}`, body, 'text/csv', lena.id)
      const atMs = world.epochMs + 21 * day + (index + 1) * 90_000
      version.lastModifiedMs = atMs
      event(inbox, atMs, 'upload', `from-partners/${name}`, body.length)
    }
  }
  const jonas = person('Jonas Weber')
  const document = [...datasetStore(state).documents.values()].find((entry) => entry.groupId === plant.id && !entry.path.startsWith('profiles/'))
  // The link lives on the node that holds the dataset's first stored file.
  const stored = document && JSON.stringify(datasetStore(state).head(document).crate).match(/s3:\/\/([^/"]+)\//)?.[1]
  const holder = stored && world.buckets.find((bucket) => bucket.name === stored)
  if (document && holder) make(world.epochMs + 24 * day, 'dataset', { nodeSlug: holder.nodeSlug, target: { kind: 'dataset', dataset_id: document.id }, mode: 'read', createdBy: jonas.id, label: 'Reviewers', expiresAt: Math.floor((world.epochMs + 45 * day) / 1000) })
  return links
}
