import type { JsonSchema, ProfileEntityRule, ProfilePropertyRule } from '@/lib/profiles/types'
import type { ModeFile } from '@/lib/profiles/mode'

// -----------------------------------------------------------------------------
// Realms, nodes, and federation primitives
// -----------------------------------------------------------------------------

export interface Realm {
  id: string
  name: string
  shortName: string
  color: string
  description: string
  established: string
  homeCountry: string
  sharedQuotaBytes: number
  contact: string
}

export interface Node {
  id: string
  name: string
  slug: string
  realmId: string
  region: string
  country: string
  lat: number
  lng: number
  endpoint: string
  status: 'healthy' | 'degraded' | 'offline' | 'syncing' | 'unknown'
  version: string
  storageUsedBytes: number
  storageQuotaBytes: number
  objectCount: number
  bucketCount: number
  metadataCount: number
  peers: string[]
  // null mirrors the wire value: the default strategy replicates to all
  // eligible nodes, so no numeric factor exists to display.
  replicaFactor: number | null
  established: string
}

// -----------------------------------------------------------------------------
// Users and groups (permission principals inside a realm)
// -----------------------------------------------------------------------------

export type GroupRole = 'admin' | 'user' | 'viewer' | 'auditor'
export type RealmRole = 'realm-admin' | 'realm-operator' | 'realm-member' | 'realm-guest'

export interface User {
  id: string
  name: string
  email: string
  orcid?: string
  affiliation: string
  title?: string
  avatarColor: string
  initials: string
  preferredProfileId?: string
  favouriteMetadataIds?: string[]
}

export interface Group {
  id: string
  realmId: string
  name: string
  slug: string
  description: string
  createdAt: string
  quotaBytes: number
  usedBytes: number
  ownerId: string
  tags: string[]
  // Undefined when the member list is hidden from the caller.
  memberCount?: number
}

export interface GroupMembership {
  userId: string
  groupId: string
  role: GroupRole
  since: string
}

export interface RealmMembership {
  userId: string
  realmId: string
  role: RealmRole
  since: string
}

export type BucketAccess = 'admin' | 'read-write' | 'read-only'

export interface BucketPermission {
  bucketId: string
  principalId: string
  principalKind: 'group' | 'user'
  access: BucketAccess
  grantedBy: string
  grantedAt: string
}

export interface Invitation {
  id: string
  realmId: string
  groupId?: string
  email: string
  role: GroupRole | RealmRole
  status: 'pending' | 'accepted' | 'revoked'
  invitedBy: string
  invitedAt: string
}

export interface AccessToken {
  id: string
  name: string
  scopes: string[]
  createdAt: string
  lastUsedAt?: string
  revoked: boolean
  preview: string
  realmId: string
}

// -----------------------------------------------------------------------------
// Buckets and objects
// -----------------------------------------------------------------------------

export type BucketKind = 'local' | 'virtual' | 'staging' | 'replica'

export interface Bucket {
  id: string
  name: string
  displayName: string
  kind: BucketKind
  nodeId: string
  realmId: string
  ownerGroupId: string
  description: string
  sizeBytes: number
  objectCount: number
  replicas: number
  replicaNodes: string[]
  tags: string[]
  createdAt: string
  updatedAt: string
  virtualSources?: { bucketId: string; cached: boolean }[]
  syncState?: 'in-sync' | 'syncing' | 'drift' | 'paused'
  visibility: 'public' | 'internal' | 'private'
}

export type ObjectKind = 'file' | 'folder' | 'reference' | 'cached'

export interface S3Object {
  id: string
  bucketId: string
  key: string
  name: string
  kind: ObjectKind
  parent: string
  sizeBytes: number
  mime: string
  blake3?: string
  createdAt: string
  updatedAt: string
  replicas: string[]
  sourceNode?: string
  sourceBlake3?: string
  metadataId?: string
  cacheState?: 'cached' | 'remote' | 'pinned' | 'staging'
  tags?: string[]
}

// -----------------------------------------------------------------------------
// Metadata (RO-Crate)
// -----------------------------------------------------------------------------

export interface MetadataVersion {
  version: number
  versionVector: string
  createdAt: string
  author: string
  changelog: string
  hash: string
}

export interface MetadataProfile {
  id: string
  documentId?: string
  documentPath?: string
  graphIri?: string
  profileUri?: string
  name: string
  shortName: string
  description: string
  domain: string
  version?: string
  iconColor: string
  // Structured RO-Crate entity rules parsed from the profile crate.
  entityRules: ProfileEntityRule[]
  // Property rules on the root dataset entity, kept for quick display/fallback.
  propertyRules: ProfilePropertyRule[]
  schema?: JsonSchema
  // Raw Describo/Crate-O mode file, for verbatim re-export and re-open.
  mode?: ModeFile
  // Non-schema.org term → URI mappings recovered from the profile crate context.
  contextTerms?: Record<string, string>
  // Generated SHACL shapes (shapes.ttl) Turtle text, validated by the server.
  shapesText?: string
  // Attached expert SHACL shapes (shapes.custom.ttl), preserved verbatim.
  customShapesText?: string
  // S3 contentUrl of one published artifact; editing derives the publish
  // destination (bucket/prefix) from it so re-saving keeps the chosen place.
  artifactUrl?: string
  // Suggested keywords / vocabularies that are pre-populated when this profile is used
  suggestedKeywords: string[]
  // Owning group of the stored profile document; absent for bundled profiles.
  groupId?: string
  // Whether this profile is editable by the current user (some are realm-managed templates)
  managed: boolean
  // Bundled with the portal (e.g. Process Run Crate): read-only, no stored document.
  builtIn?: boolean
  // How many documents conform to this profile. Absent until a server-side
  // derived view supplies it: it cannot be counted over a paged catalog.
  usedCount?: number
}

export interface MetadataContributor {
  name: string
  role: string
  orcid?: string
  affiliation?: string
}

export interface MetadataDoc {
  ulid: string
  title: string
  description: string
  type: string
  license: string
  keywords: string[]
  currentVersion: number
  versions: MetadataVersion[]
  linkedObjects: string[]
  primaryBucketId: string
  realmId: string
  createdAt: string
  updatedAt: string
  author: string
  organization: string
  nodeId: string
  profileId: string
  profileIds?: string[]
  // Raw conformsTo conformance ids (RO-Crate spec URIs filtered out), retained so the UI
  // can surface an external profile IRI even when it does not resolve to a local profile.
  // Always populated by mapMetadataDoc; optional so ad-hoc doc literals may omit it.
  conformsToIds?: string[]
  contributors: MetadataContributor[]
  // Optional richer fields commonly present in research RO-Crates
  doi?: string
  citation?: string
  funding?: string
  temporalCoverage?: string
  spatialCoverage?: string
  language?: string
  relatedWorks?: { title: string; doi?: string; url?: string }[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  roCrate: any
}

// -----------------------------------------------------------------------------
// Activity and query
// -----------------------------------------------------------------------------

export interface ActivityEvent {
  id: string
  kind:
    | 'replication.started'
    | 'replication.completed'
    | 'metadata.published'
    | 'metadata.updated'
    | 'object.uploaded'
    | 'bucket.created'
    | 'sparql.query'
    | 'sync.drift'
    | 'stage.pinned'
    | 'group.created'
    | 'group.member.added'
    | 'permission.granted'
    | 'invitation.sent'
  at: string
  actor: string
  realmId?: string
  nodeId?: string
  bucketId?: string
  groupId?: string
  metadataUlid?: string
  blake3?: string
  message: string
}

export type SparqlExecutionMode = 'local' | 'distributed-best-effort' | 'distributed-strict'

export interface SparqlResult {
  columns: string[]
  rows: Record<string, string>[]
  tookMs: number
  totalRows: number
  complete: boolean
  nodesQueried: number
  nodesFailed: number
  failedPartitions: string[]
  mode: SparqlExecutionMode
}

export interface SavedQuery {
  id: string
  realmId: string
  name: string
  description: string
  sparql: string
  savedBy: string
  savedAt: string
  tags: string[]
}
