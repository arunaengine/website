// What the simulated realm holds right now: the example world, writes on top, sessions and scenarios.
import type { ApiWatch } from '../src/lib/api'
import { makeSecret, makeUlid } from './random'
import { refuse } from './router'
import { ObjectStore } from './storage'
import { buildWorld, everyNode, findBucket, findGroup, findPerson, type Bucket, type Group, type Person, type World, type WorldNode, type WorldSize } from './world'

export interface Scenario {
  size: WorldSize
  /** The node slug that does not answer, or null. */
  offlineNode: string | null
  rateLimitNext: boolean
  slowMs: number
  /** The seeded central setup that answers from a script; it outlives a reset. */
  scriptedAssistant: boolean
}

export interface TokenClaims {
  sub: string
  iss: string
  iat: number
  exp: number
  jti: string
  sid?: string
  session_kind?: 'interactive' | 'federated'
  aud?: string
  name?: string
  email?: string
}

export interface S3Grant {
  accessKeyId: string
  secretAccessKey: string
  sessionToken: string
  userId: string
  groupId: string
  nodeSlug: string
  createdAtMs: number
  expiresAtMs: number
}

export interface SimNotification {
  id: string
  userId: string
  kind: string
  category: string
  createdAtMs: number
  read: boolean
  groupId?: string
  bucket?: string
  key?: string
  actorUserId?: string
}

export interface SimWatch extends ApiWatch {
  userId: string
}

export interface MisdirectedCall {
  path: string
  node: string
  owner: string
}

export const REALM_ISSUER = 'aruna-simulated-realm'
export const OIDC_ISSUER_PATH = '/__sim/idp'
const TOKEN_SECONDS = 12 * 3600

export class SimState {
  world: World
  store: ObjectStore
  scenario: Scenario = { size: 'normal', offlineNode: null, rateLimitNext: false, slowMs: 0, scriptedAssistant: true }
  readonly revoked = new Set<string>()
  readonly s3 = new Map<string, S3Grant>()
  readonly watches = new Map<string, SimWatch>()
  readonly codes = new Map<string, { subject: string; challenge: string; redirect: string }>()
  notifications: SimNotification[] = []
  misdirected: MisdirectedCall[] = []
  revision = 0
  private counter = 0
  private listeners = new Set<() => void>()
  private readonly areas = new Map<string, unknown>()

  constructor(
    readonly seed: number,
    readonly now: () => number,
    readonly wait: (ms: number) => Promise<void>,
  ) {
    this.world = buildWorld(seed, this.scenario.size)
    this.store = this.newStore()
    this.notifications = this.firstNotifications()
  }

  private newStore(): ObjectStore {
    const store = new ObjectStore(this.seed, this.now)
    store.writer = (bucket) => findGroup(this.world, bucket.groupId)?.admins[0] ?? ''
    // Runs write to the group's first bucket on the compute node, under `runs/`.
    store.results = (bucket) => bucket === this.world.buckets.find((entry) => entry.groupId === this.world.groups[0]?.id && entry.nodeSlug === 'n3')
    return store
  }

  /** Drops every write and rebuilds the example data; sign-ins and S3 sessions stay. */
  reset() {
    this.world = buildWorld(this.seed, this.scenario.size)
    this.store = this.newStore()
    this.notifications = this.firstNotifications()
    this.misdirected = []
    this.watches.clear()
    this.areas.clear()
    this.changed()
  }

  /** The state an area keeps for itself: made on first use, dropped by a reset. */
  area<T>(name: string, make: () => T): T {
    if (!this.areas.has(name)) this.areas.set(name, make())
    return this.areas.get(name) as T
  }

  hasArea(name: string): boolean {
    return this.areas.has(name)
  }

  dropArea(name: string) {
    this.areas.delete(name)
  }

  /** Marks a change, so open streams send the new state. */
  changed() {
    this.revision++
    for (const listener of this.listeners) listener()
    this.listeners.clear()
  }

  /** Resolves on the next change after `seen`, or after `ms` at the latest. */
  waitForChange(seen: number, ms: number): Promise<void> {
    if (this.revision !== seen) return Promise.resolve()
    return Promise.race([new Promise<void>((resolve) => this.listeners.add(resolve)), this.wait(ms)])
  }

  nextId(kind: string): string {
    return makeUlid(this.now(), this.seed, kind, ++this.counter)
  }

  secret(length: number, kind: string): string {
    return makeSecret(length, this.seed, kind, this.now(), ++this.counter)
  }

  node(slug: string): WorldNode {
    return everyNode(this.world).find((entry) => entry.slug === slug) ?? refuse(404, 'Unknown node')
  }

  /** A realm token for the person; a stateless example token, checked by its signature part. */
  issueToken(person: Person, seconds = TOKEN_SECONDS): string {
    const iat = Math.floor(this.now() / 1000)
    const claims: TokenClaims = { sub: person.id, iss: REALM_ISSUER, iat, exp: iat + seconds, jti: this.nextId('jti'), sid: this.nextId('session'), session_kind: 'interactive', name: person.name }
    return this.sign(claims)
  }

  /** An identity provider token for the example person, as an OIDC ID token would be. */
  issueOidcToken(person: Person, issuer: string, audience: string): string {
    const iat = Math.floor(this.now() / 1000)
    return this.sign({ sub: person.subject, iss: issuer, aud: audience, iat, exp: iat + 300, jti: this.nextId('oidc'), name: person.name, email: person.email })
  }

  sign(claims: TokenClaims): string {
    const head = encodePart({ alg: 'none', typ: 'JWT', note: 'simulated' })
    const body = encodePart(claims)
    return `${head}.${body}.${makeSecret(43, this.seed, 'sign', head, body)}`
  }

  /** The claims of a token this simulation signed, or null for anything else. */
  verify(token: string): TokenClaims | null {
    const [head, body, signature] = token.split('.')
    if (!head || !body || signature !== makeSecret(43, this.seed, 'sign', head, body)) return null
    try {
      return decodePart(body) as TokenClaims
    } catch {
      return null
    }
  }

  /** The signed-in person behind a realm bearer token; null without one, 401 for a bad one. */
  actor(request: Request): Person | null {
    const header = request.headers.get('Authorization') ?? ''
    if (!header.startsWith('Bearer ')) return null
    const claims = this.verify(header.slice(7).trim())
    if (!claims || claims.iss !== REALM_ISSUER || claims.exp * 1000 < this.now() || (claims.sid && this.revoked.has(claims.sid))) {
      refuse(401, 'Not authorized')
    }
    return findPerson(this.world, claims.sub) ?? refuse(401, 'Not authorized')
  }

  /** The person behind an identity provider token, for register and token exchange. */
  oidcPerson(request: Request): Person {
    const header = request.headers.get('Authorization') ?? ''
    const claims = this.verify(header.replace(/^Bearer\s+/, ''))
    if (!claims || claims.exp * 1000 < this.now()) refuse(401, 'Not authorized')
    if (claims.iss === REALM_ISSUER) return findPerson(this.world, claims.sub) ?? refuse(401, 'Not authorized')
    return this.world.people.find((entry) => entry.subject === claims.sub) ?? refuse(401, 'No account is registered for this sign-in.', 'account_missing')
  }

  group(groupId: string): Group {
    return findGroup(this.world, groupId) ?? refuse(404, 'Not found')
  }

  bucket(name: string): Bucket {
    return findBucket(this.world, name) ?? refuse(404, 'Not found')
  }

  /** A new empty bucket on the node; a taken or malformed name is refused. */
  addBucket(name: string, groupId: string, nodeSlug: string): Bucket {
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name)) refuse(400, 'Invalid bucket name')
    if (findBucket(this.world, name)) refuse(409, 'The bucket name is taken.')
    const bucket: Bucket = { name, groupId, nodeSlug, createdAtMs: this.now(), fileCount: 0 }
    this.world.buckets.push(bucket)
    this.store.dropBucket(name)
    this.changed()
    return bucket
  }

  /** Group data needs membership, as the node's group permission paths grant it. */
  requireMember(person: Person, group: Group) {
    if (!group.members.includes(person.id)) refuse(403, 'Forbidden')
  }

  /** WRITE on the group's data and metadata: the admin and user roles, never the viewer role. */
  requireWriter(person: Person, group: Group) {
    if (!group.members.includes(person.id) || group.viewers.includes(person.id)) refuse(403, 'Forbidden')
  }

  requireGroupAdmin(person: Person, group: Group) {
    if (!group.admins.includes(person.id)) refuse(403, 'Forbidden')
  }

  requireRealmAdmin(person: Person) {
    if (!person.realmAdmin) refuse(403, 'Forbidden')
  }

  /** Data on one node is answered by that node only; a call to another node is recorded. */
  requireOwner(bucket: Bucket, node: WorldNode, path: string) {
    if (bucket.nodeSlug === node.slug) return
    this.misdirected.push({ path, node: node.slug, owner: bucket.nodeSlug })
    refuse(404, 'Not found')
  }

  notify(entry: Omit<SimNotification, 'id' | 'createdAtMs' | 'read'>) {
    this.notifications.unshift({ ...entry, id: this.nextId('notification'), createdAtMs: this.now(), read: false })
    this.changed()
  }

  private firstNotifications(): SimNotification[] {
    const list: SimNotification[] = []
    const groups = this.world.groups
    this.world.people.filter((entry) => entry.example).forEach((person, index) => {
      const own = groups.filter((group) => group.members.includes(person.id))
      own.slice(0, 3).forEach((group, turn) => {
        const at = this.world.epochMs + (index * 5 + turn) * 3_600_000
        list.push({ id: makeUlid(at, this.seed, 'note', person.id, turn), userId: person.id, kind: 'added_to_group', category: 'groups', createdAtMs: at, read: turn > 0, groupId: group.id })
      })
    })
    return list.sort((left, right) => right.createdAtMs - left.createdAtMs)
  }
}

function encodePart(value: unknown): string {
  const binary = String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value)))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decodePart(part: string): unknown {
  const binary = atob(part.replace(/-/g, '+').replace(/_/g, '/'))
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0))))
}
