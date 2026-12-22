// Presentation helpers for configurable storage: the per-kind config tables the
// dialogs render, and the plain-language wording the location and quota
// surfaces need. Kept out of the components so both can be unit tested.
import type {
  BackendStatus,
  BlobCopyState,
  GroupBackendKind,
  GroupBackendResponse,
  RoutingTarget,
  StorageRoutingRule,
} from './api'

export interface BackendField {
  key: string
  label: string
  required?: boolean
  placeholder?: string
}

export interface BackendKindSchema {
  label: string
  /** Keys naming the physical store; the backend refuses to change them. */
  identity: string[]
  public: BackendField[]
  secret: BackendField[]
  /** When set, exactly one of these secrets suffices; otherwise all are needed. */
  secretOneOf?: string[]
  /** Hides the credentials form for a kind that needs none. */
  keyless?: boolean
  /** Optional boolean public key, written as "true" or omitted. */
  toggle?: { key: string; label: string; hint: string }
}

// Mirrors the backend allowlists in aruna
// domain/ops-identity/src/groups/backends/validation.rs (rules_for_kind, identity_keys).
// Keys outside these lists are rejected: the denylist alternative is
// unenforceable because opendal silently accepts a wide alias set.
export const BACKEND_KIND_SCHEMAS: Record<GroupBackendKind, BackendKindSchema> = {
  s3: {
    label: 'S3',
    identity: ['endpoint', 'bucket', 'root'],
    public: [
      { key: 'endpoint', label: 'Endpoint', required: true, placeholder: 'https://s3.example.org' },
      // Only older storages have a fixed bucket; new ones name a bucket per rule.
      { key: 'bucket', label: 'Bucket', placeholder: 'my-bucket' },
      { key: 'region', label: 'Region', placeholder: 'Leave empty for us-east-1' },
      { key: 'root', label: 'Root prefix', placeholder: 'aruna/' },
    ],
    secret: [
      { key: 'access_key_id', label: 'Access key ID', required: true },
      { key: 'secret_access_key', label: 'Secret access key', required: true },
    ],
    toggle: {
      key: 'force_path_style',
      label: 'Path-style addressing',
      hint: 'Needed by most self-hosted S3 implementations; AWS uses virtual-host style.',
    },
  },
  gcs: {
    label: 'Google Cloud Storage',
    identity: ['endpoint', 'bucket', 'root'],
    public: [
      { key: 'bucket', label: 'Bucket', required: true, placeholder: 'my-bucket' },
      { key: 'endpoint', label: 'Endpoint', placeholder: 'https://storage.googleapis.com' },
      { key: 'root', label: 'Root prefix', placeholder: 'aruna/' },
    ],
    secret: [{ key: 'credential', label: 'Service account credential (base64 JSON)', required: true }],
  },
  azblob: {
    label: 'Azure Blob Storage',
    identity: ['endpoint', 'container', 'account_name', 'root'],
    public: [
      { key: 'endpoint', label: 'Endpoint', required: true, placeholder: 'https://acct.blob.core.windows.net' },
      { key: 'container', label: 'Container', required: true, placeholder: 'my-container' },
      { key: 'account_name', label: 'Account name', required: true, placeholder: 'acct' },
      { key: 'root', label: 'Root prefix', placeholder: 'aruna/' },
    ],
    secret: [
      { key: 'account_key', label: 'Account key' },
      { key: 'sas_token', label: 'SAS token' },
    ],
    secretOneOf: ['account_key', 'sas_token'],
  },
  azdls: {
    label: 'Azure Data Lake Storage',
    identity: ['endpoint', 'filesystem', 'account_name', 'root'],
    public: [
      { key: 'endpoint', label: 'Endpoint', required: true, placeholder: 'https://acct.dfs.core.windows.net' },
      { key: 'filesystem', label: 'Filesystem', required: true, placeholder: 'my-filesystem' },
      { key: 'account_name', label: 'Account name', required: true, placeholder: 'acct' },
      { key: 'root', label: 'Root prefix', placeholder: 'aruna/' },
    ],
    secret: [
      { key: 'account_key', label: 'Account key' },
      { key: 'sas_token', label: 'SAS token' },
    ],
    secretOneOf: ['account_key', 'sas_token'],
  },
  b2: {
    label: 'Backblaze B2',
    identity: ['bucket', 'bucket_id', 'root'],
    public: [
      { key: 'bucket', label: 'Bucket', required: true, placeholder: 'my-bucket' },
      { key: 'bucket_id', label: 'Bucket ID', required: true, placeholder: '4a48fe8875c6214145260818' },
      { key: 'root', label: 'Root prefix', placeholder: 'aruna/' },
    ],
    secret: [
      { key: 'application_key_id', label: 'Application key ID', required: true },
      { key: 'application_key', label: 'Application key', required: true },
    ],
  },
  fs: {
    label: 'Local folder',
    identity: ['root', 'folder'],
    public: [
      { key: 'root', label: 'Approved folder', required: true },
      { key: 'folder', label: 'Folder inside it', placeholder: 'raw/2026/' },
    ],
    secret: [],
    keyless: true,
  },
}

/** Why a folder inside an approved root is not accepted; null when it is fine or empty. */
export function folderProblem(folder: string): string | null {
  const value = folder.trim()
  if (!value) return null
  if (!value.endsWith('/')) return 'End the folder with a slash.'
  const bad = value.slice(0, -1).split('/').some((name) => name === '' || name === '.' || name === '..')
  return value.startsWith('/') || bad ? 'Use a relative folder without empty names, "." or "..".' : null
}

export const BACKEND_KINDS = Object.keys(BACKEND_KIND_SCHEMAS) as GroupBackendKind[]

export function backendSchema(kind: string): BackendKindSchema | null {
  return BACKEND_KIND_SCHEMAS[kind as GroupBackendKind] ?? null
}

/** Whether two storages, such as one per node, point at the same physical store. */
export function sameStore(a: GroupBackendResponse, b: GroupBackendResponse): boolean {
  const keys = backendSchema(a.kind)?.identity ?? Object.keys({ ...a.public_config, ...b.public_config })
  return a.kind === b.kind && keys.every((key) => (a.public_config[key] ?? '') === (b.public_config[key] ?? ''))
}

/** Where this backend points, from the fields that identify it. */
export function backendSummary(backend: GroupBackendResponse): string {
  const schema = backendSchema(backend.kind)
  const keys = schema ? schema.identity : Object.keys(backend.public_config)
  const parts = keys.map((key) => backend.public_config[key]).filter(Boolean)
  const root = backend.public_config.root
  if (root && !keys.includes('root')) parts.push(root)
  return parts.join(' · ')
}

/** Storage classes this node makes available to groups. */
export function tenantClasses(backends?: BackendStatus[]): string[] {
  const classes = new Set<string>()
  for (const backend of backends ?? []) {
    if (backend.allow_tenants && backend.class) classes.add(backend.class)
  }
  return [...classes].sort()
}

/** Human label for a routing target; a group backend resolves to its name. */
export function targetLabel(
  target: RoutingTarget | null | undefined,
  backends: GroupBackendResponse[] = [],
): string {
  if (!target) return 'Node default'
  if (target.backend_id) {
    const known = backends.find((backend) => backend.backend_id === target.backend_id)
    return known ? known.name : target.backend_id
  }
  if (target.class) return `Class ${target.class}`
  return 'Node default'
}

export interface UploadPlace {
  place: string
  source: string
}

/**
 * Where an upload goes that no folder rule takes: the rule for the whole bucket, else the group
 * default, else the node's own storage. Null rules or an undefined default could not be read.
 */
export function uploadPlace(
  rules: readonly StorageRoutingRule[] | null | undefined,
  groupDefault: RoutingTarget | null | undefined,
  backends: GroupBackendResponse[],
  nodeName: string,
): UploadPlace {
  const own = rules?.find((rule) => !rule.exact && !rule.key_prefix)
  if (own) return { place: targetLabel(own.target, backends), source: 'Rule for the whole bucket' }
  // A rule this person may not read could send uploads elsewhere.
  if (!rules || groupDefault === undefined) return { place: 'Unknown', source: 'The rules could not be read' }
  if (groupDefault) return { place: targetLabel(groupDefault, backends), source: 'Group default' }
  return { place: nodeName, source: 'Node default' }
}

export interface BackendQuota {
  quotaBytes: number | null
  usedBytes: number | null
  /** True only when the node reports usage, which is what makes the limit real. */
  enforced: boolean
}

export function backendQuota(status: BackendStatus): BackendQuota {
  return {
    quotaBytes: status.quota_bytes ?? null,
    usedBytes: typeof status.used_bytes === 'number' ? status.used_bytes : null,
    enforced: typeof status.used_bytes === 'number',
  }
}

// Labels are the states the API reports; the description is the plain reading
// shown beside or under them.
const COPY_STATES: Record<BlobCopyState, { label: string; description: string }> = {
  present: { label: 'present', description: 'This node has the file.' },
  pending: {
    label: 'pending',
    description: 'A copy is on its way to this node; the file is not there yet.',
  },
  unreachable: {
    label: 'unreachable',
    description: 'This node is unreachable, so we cannot tell whether it has a copy.',
  },
  denied: {
    label: 'denied',
    description: 'This node keeps the bucket under rules you do not pass, so it would not say.',
  },
  'not-stored': {
    label: 'not stored',
    description: 'This version holds no data anywhere: it marks a deletion or points at data elsewhere.',
  },
}

export function copyState(state: string): { label: string; description: string } {
  return COPY_STATES[state as BlobCopyState] ?? { label: state, description: '' }
}

/**
 * One line saying why a copy is on its node. An origin the node did not report,
 * or one this portal does not know, returns null so nothing is claimed.
 */
export function copyOrigin(
  origin: string | null | undefined,
  where: { local?: boolean; path?: string | null } = {},
): string | null {
  switch (origin) {
    case 'write':
      return where.local ? 'this node, storage backend' : 'written here'
    case 'sync':
      return where.path ? `via sync into ${where.path}` : 'via sync'
    case 'replicate':
      return 'copied on request'
    case 'staging':
      return 'staged for a run'
    case 'reference':
      return 'points at data held elsewhere'
    default:
      return null
  }
}

/** Badge text for a copy its node holds back; null when allowed or unsaid. */
export function copyHeldBack(compliance: string | null | undefined): string | null {
  return compliance === 'quarantined' ? 'Held back: no longer matches its rules' : null
}


const SHORT_ERROR_LIMIT = 160

/** The first sentence of a save error, or a fixed text when that is still too long. */
export function shortError(message: string): string {
  const text = message.trim()
  const sentence = /^(.+?[.!?])(\s|$)/s.exec(text)?.[1] ?? text
  return sentence.length <= SHORT_ERROR_LIMIT ? sentence : 'The node could not save the backend.'
}
