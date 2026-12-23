// The example realm: a small fixed core of people, groups and nodes, plus bulk made from the seed.
import { createRandom, hashParts, makeKeyText, makePeerId, makeUlid } from './random'

export type WorldSize = 'empty' | 'normal' | 'large'

export interface Person {
  id: string
  name: string
  email: string
  affiliation: string
  /** The identity provider's subject, what the example sign-in page hands out. */
  subject: string
  realmAdmin: boolean
  /** One of the fixed example people the sign-in page offers. */
  example: boolean
  role: string
}

export interface Group {
  id: string
  name: string
  admins: string[]
  members: string[]
  /** Members with the node's `viewer` role: READ on the group's data and metadata only. */
  viewers: string[]
  createdAtMs: number
}

export interface WorldNode {
  id: string
  /** The path segment the node answers under, such as `n2`; `d1` is the simulated desktop's own node. */
  slug: string
  name: string
  kind: 'management' | 'server' | 'user'
  compute: boolean
  place: string
  coordinates: { lat: number; lon: number }
}

/** The computer Aruna Desktop runs on: a node of one person, never a realm server. */
export interface Device extends WorldNode {
  owner: string
}

export interface Bucket {
  name: string
  groupId: string
  nodeSlug: string
  createdAtMs: number
  /** How many generated files the bucket holds before any write. */
  fileCount: number
  /** A table bucket holds Iceberg tables and no files of its own. */
  tables?: boolean
}

export interface World {
  seed: number
  size: WorldSize
  realmId: string
  realmName: string
  epochMs: number
  nodes: WorldNode[]
  /** The simulated desktop's node once it joined the realm. */
  device: Device | null
  people: Person[]
  groups: Group[]
  buckets: Bucket[]
}

// Fixed so the same seed shows the same dates on every start.
const WORLD_EPOCH_MS = Date.UTC(2026, 10, 1, 9, 0, 0)
const DAY_MS = 86_400_000

const CORE_PEOPLE = [
  { name: 'Maria Keller', role: 'Realm admin', realmAdmin: true },
  { name: 'Jonas Weber', role: 'Group admin of Plant genomics', realmAdmin: false },
  { name: 'Lena Fischer', role: 'Member of Plant genomics', realmAdmin: false },
  { name: 'Tom Becker', role: 'Member of Soil microbiome', realmAdmin: false },
] as const

// After the bulk people, so no seeded person or membership moves; its index is unused by them.
const READER = { name: 'Paul Schneider', role: 'Viewer in Plant genomics, may only read', index: 410 }

const CORE_GROUPS = [
  { name: 'Plant genomics', admins: [1], members: [2] },
  { name: 'Soil microbiome', admins: [0], members: [1, 3] },
  { name: 'Imaging core', admins: [0], members: [] },
  { name: 'Climate models', admins: [0], members: [2] },
] as const

const FIRST_NAMES = ['Anna', 'Ben', 'Clara', 'David', 'Eva', 'Felix', 'Greta', 'Hanna', 'Ilias', 'Julia', 'Karim', 'Laura', 'Mats', 'Nora', 'Omar', 'Paula', 'Ralf', 'Sofia', 'Timo', 'Ute', 'Vera', 'Yusuf']
const LAST_NAMES = ['Schmidt', 'Meyer', 'Wagner', 'Schulz', 'Hoffmann', 'Koch', 'Richter', 'Klein', 'Wolf', 'Neumann', 'Schwarz', 'Braun', 'Zimmermann', 'Hartmann', 'Lange', 'Krause', 'Lehmann', 'Kaiser']
const GROUP_TOPICS = ['Proteomics', 'Marine biology', 'Root imaging', 'Wheat breeding', 'Metabolomics', 'Pollinator survey', 'Leaf spectra', 'Forest plots', 'Lake sediments', 'Yeast screens']
const BUCKET_WORDS = ['reads', 'assemblies', 'annotations', 'images', 'raw', 'shared', 'results', 'samples', 'archive', 'scratch']

const NODES: Array<Omit<WorldNode, 'id'>> = [
  { slug: 'n1', name: 'Giessen main', kind: 'management', compute: false, place: 'Giessen', coordinates: { lat: 50.58, lon: 8.68 } },
  { slug: 'n2', name: 'Marburg storage', kind: 'server', compute: false, place: 'Marburg', coordinates: { lat: 50.81, lon: 8.77 } },
  { slug: 'n3', name: 'Frankfurt compute', kind: 'server', compute: true, place: 'Frankfurt', coordinates: { lat: 50.11, lon: 8.68 } },
]

/** Builds the whole realm from the seed; the same seed and size give the same realm. */
export function buildWorld(seed: number, size: WorldSize): World {
  const realmId = makeKeyText(seed, 'realm')
  const nodes = NODES.map((node) => ({ ...node, id: makePeerId(seed, node.slug) }))
  const people = CORE_PEOPLE.map((core, index) => person(seed, realmId, index, core.name, core.role, core.realmAdmin, true))
  const bulkPeople = size === 'large' ? 400 : size === 'normal' ? 24 : 0
  const random = createRandom(seed, 'people')
  for (let index = 0; index < bulkPeople; index++) {
    const name = `${random.pick(FIRST_NAMES)} ${random.pick(LAST_NAMES)}`
    people.push(person(seed, realmId, CORE_PEOPLE.length + index, name, 'Member', false, false))
  }
  people.push(person(seed, realmId, READER.index, READER.name, READER.role, false, true))
  const groups = size === 'empty' ? [] : buildGroups(seed, size, people)
  const buckets = groups.flatMap((group) => buildBuckets(seed, size, group, nodes))
  // The first bucket of Climate models holds enough files to fill two S3 buckets and start a third.
  const spread = groups[3] && buckets.find((bucket) => bucket.groupId === groups[3]!.id)
  if (spread) spread.fileCount = 260
  // After the other buckets, so none of them moves to another node.
  for (const group of groups.slice(0, 2)) buckets.push({ name: `${slugOf(group)}-tables`, groupId: group.id, nodeSlug: 'n1', createdAtMs: group.createdAtMs + 30 * DAY_MS, fileCount: 0, tables: true })
  return { seed, size, realmId, realmName: 'Example research realm', epochMs: WORLD_EPOCH_MS, nodes, device: null, people, groups, buckets }
}

function person(seed: number, realmId: string, index: number, name: string, role: string, realmAdmin: boolean, example: boolean): Person {
  const ulid = makeUlid(WORLD_EPOCH_MS - (400 - index) * DAY_MS, seed, 'person', index)
  const handle = name.toLowerCase().replace(/[^a-z]+/g, '.')
  return {
    id: `${ulid}@${realmId}`,
    name,
    email: `${handle}${example ? '' : `.${index}`}@example.org`,
    affiliation: 'Example University',
    subject: `example-${index}`,
    realmAdmin,
    example,
    role,
  }
}

function buildGroups(seed: number, size: WorldSize, people: Person[]): Group[] {
  const groups: Group[] = CORE_GROUPS.map((core, index) => ({
    id: makeUlid(WORLD_EPOCH_MS - (300 - index) * DAY_MS, seed, 'group', index),
    name: core.name,
    admins: core.admins.map((at) => people[at]!.id),
    members: [...core.admins, ...core.members].map((at) => people[at]!.id),
    createdAtMs: WORLD_EPOCH_MS - (300 - index) * DAY_MS,
    viewers: [],
  }))
  const extra = size === 'large' ? 40 : 0
  for (let index = 0; index < extra; index++) {
    const at = CORE_GROUPS.length + index
    const topic = GROUP_TOPICS[index % GROUP_TOPICS.length]!
    const createdAtMs = WORLD_EPOCH_MS - (250 - index) * DAY_MS
    groups.push({ id: makeUlid(createdAtMs, seed, 'group', at), name: `${topic} ${Math.floor(index / GROUP_TOPICS.length) + 1}`, admins: [people[0]!.id], members: [people[0]!.id], viewers: [], createdAtMs })
  }
  // Bulk people join groups by their own hash, so membership is stable per person.
  for (const someone of people.filter((entry) => !entry.example)) {
    const random = createRandom(seed, 'joins', someone.id)
    const joins = 1 + random.int(3)
    for (let turn = 0; turn < joins; turn++) {
      const group = random.pick(groups)
      if (!group.members.includes(someone.id)) group.members.push(someone.id)
    }
  }
  const reader = people.find((entry) => entry.name === READER.name)!
  groups[0]!.members.push(reader.id)
  groups[0]!.viewers.push(reader.id)
  return groups
}

function slugOf(group: Group): string {
  return group.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
}

function buildBuckets(seed: number, size: WorldSize, group: Group, nodes: WorldNode[]): Bucket[] {
  const random = createRandom(seed, 'buckets', group.id)
  const count = size === 'large' ? 10 + random.int(20) : 3 + random.int(4)
  const slug = slugOf(group)
  const names = new Set<string>()
  const buckets: Bucket[] = []
  for (let index = 0; names.size < count && index < count * 4; index++) {
    const word = index === 0 ? 'raw' : BUCKET_WORDS[(index + random.int(3)) % BUCKET_WORDS.length]!
    const name = names.has(`${slug}-${word}`) ? `${slug}-${word}-${index}` : `${slug}-${word}`
    names.add(name)
    // The first buckets of a group go to each node in turn, so every group has data on every node.
    const node = index < nodes.length ? nodes[index]! : nodes[hashParts(seed, name) % nodes.length]!
    const big = size === 'large' && index === 1
    buckets.push({
      name,
      groupId: group.id,
      nodeSlug: node.slug,
      createdAtMs: group.createdAtMs + (index + 1) * DAY_MS,
      fileCount: big ? 2400 : 6 + random.int(40),
    })
  }
  return buckets
}

/** The members who may change the group's things; seeds pick authors and submitters from them. */
export function writersOf(group: Group): string[] {
  return group.members.filter((id) => !group.viewers.includes(id))
}

/** The realm's servers and the joined desktop. */
export function everyNode(world: World): WorldNode[] {
  return world.device ? [...world.nodes, world.device] : world.nodes
}

export function findPerson(world: World, userId: string): Person | undefined {
  return world.people.find((entry) => entry.id === userId)
}

export function findGroup(world: World, groupId: string): Group | undefined {
  return world.groups.find((entry) => entry.id === groupId)
}

export function findBucket(world: World, name: string): Bucket | undefined {
  return world.buckets.find((entry) => entry.name === name)
}
