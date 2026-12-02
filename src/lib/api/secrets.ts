// Named secrets of the four scopes: the caller's own, a group's, the realm's and this node's.
// Field values go in on create and rotate and never come back, except the owner read-back of a
// readable user secret. Replace, rotate and delete pass the revision as `If-Match`.
import { apiRequest, type ApiClientOptions } from './client'

export type SecretKind = 'fields' | 'bearer' | 'basic' | 'header' | 'hmac'
export type SecretScope = 'user' | 'group' | 'realm' | 'node'

/** A secret as its managers see it; field values are never part of it. */
export interface SecretView {
  name: string
  /** Empty while an incomplete user or group secret has not reached this node. */
  kind: SecretKind | ''
  description: string
  settings: Record<string, string>
  /** Names of the stored fields. */
  fields: string[]
  uses: unknown[]
  readable: boolean
  /** Its info or value has not reached this node yet, so it is not usable. */
  incomplete?: boolean
  revision: string
  created_by: string
  created_at_ms: number
  updated_by: string
  updated_at_ms: number
}

export interface SecretPage {
  secrets: SecretView[]
  next_cursor?: string | null
}

export interface SecretValueView {
  fields: Record<string, string>
  revision: string
}

export interface CreateSecretRequest {
  name: string
  kind: SecretKind
  description?: string
  settings?: Record<string, string>
  fields: Record<string, string>
  uses?: unknown[]
  /** User secrets only, and only at create. */
  readable?: boolean
}

export interface ReplaceSecretRequest {
  description?: string
  settings?: Record<string, string>
  uses?: unknown[]
}

export interface RotateSecretRequest {
  fields: Record<string, string>
}

/** The collection route of a scope; a group scope needs its group id. */
export function secretsPath(scope: SecretScope, groupId = ''): string {
  if (scope === 'user') return '/access/users/me/secrets'
  if (scope === 'realm') return '/system/realm/secrets'
  if (scope === 'node') return '/system/node/secrets'
  return `/data/groups/${encodeURIComponent(groupId)}/secrets`
}

const named = (scope: SecretScope, name: string, groupId?: string) => `${secretsPath(scope, groupId)}/${encodeURIComponent(name)}`
const ifMatch = (revision?: string): HeadersInit => (revision ? { 'If-Match': `"${revision}"` } : {})

/** Every secret of a scope, page after page; a failed page fails the whole read. */
export async function listSecrets(scope: SecretScope, client: ApiClientOptions, groupId?: string): Promise<SecretView[]> {
  const out: SecretView[] = []
  let cursor: string | undefined
  do {
    const page = await apiRequest<SecretPage>(secretsPath(scope, groupId), { query: { cursor, limit: 200 } }, client)
    out.push(...page.secrets)
    cursor = page.next_cursor ?? undefined
  } while (cursor)
  return out
}

export function getSecret(scope: SecretScope, name: string, client: ApiClientOptions, groupId?: string): Promise<SecretView> {
  return apiRequest<SecretView>(named(scope, name, groupId), {}, client)
}

export function createSecret(scope: SecretScope, body: CreateSecretRequest, client: ApiClientOptions, groupId?: string): Promise<SecretView> {
  return apiRequest<SecretView>(secretsPath(scope, groupId), { method: 'POST', body: JSON.stringify(body) }, client)
}

export function replaceSecret(scope: SecretScope, name: string, body: ReplaceSecretRequest, revision: string | undefined, client: ApiClientOptions, groupId?: string): Promise<SecretView> {
  return apiRequest<SecretView>(named(scope, name, groupId), { method: 'PUT', body: JSON.stringify(body), headers: ifMatch(revision) }, client)
}

export function rotateSecret(scope: SecretScope, name: string, body: RotateSecretRequest, revision: string | undefined, client: ApiClientOptions, groupId?: string): Promise<SecretView> {
  return apiRequest<SecretView>(`${named(scope, name, groupId)}/rotate`, { method: 'POST', body: JSON.stringify(body), headers: ifMatch(revision) }, client)
}

export function deleteSecret(scope: SecretScope, name: string, revision: string | undefined, client: ApiClientOptions, groupId?: string): Promise<void> {
  return apiRequest<void>(named(scope, name, groupId), { method: 'DELETE', headers: ifMatch(revision) }, client)
}

// ── User ─────────────────────────────────────────────────────────────────────

export const listUserSecrets = (client: ApiClientOptions) => listSecrets('user', client)
export const getUserSecret = (name: string, client: ApiClientOptions) => getSecret('user', name, client)
export const createUserSecret = (body: CreateSecretRequest, client: ApiClientOptions) => createSecret('user', body, client)
export const replaceUserSecret = (name: string, body: ReplaceSecretRequest, revision: string | undefined, client: ApiClientOptions) => replaceSecret('user', name, body, revision, client)
export const rotateUserSecret = (name: string, body: RotateSecretRequest, revision: string | undefined, client: ApiClientOptions) => rotateSecret('user', name, body, revision, client)
export const deleteUserSecret = (name: string, revision: string | undefined, client: ApiClientOptions) => deleteSecret('user', name, revision, client)

/** The field values of a readable user secret; a management node serves it and audits the read. */
export function readUserSecretValue(name: string, client: ApiClientOptions): Promise<SecretValueView> {
  return apiRequest<SecretValueView>(`${named('user', name)}/value`, {}, client)
}

// ── Group ────────────────────────────────────────────────────────────────────

export const listGroupSecrets = (groupId: string, client: ApiClientOptions) => listSecrets('group', client, groupId)
export const getGroupSecret = (groupId: string, name: string, client: ApiClientOptions) => getSecret('group', name, client, groupId)
export const createGroupSecret = (groupId: string, body: CreateSecretRequest, client: ApiClientOptions) => createSecret('group', body, client, groupId)
export const replaceGroupSecret = (groupId: string, name: string, body: ReplaceSecretRequest, revision: string | undefined, client: ApiClientOptions) => replaceSecret('group', name, body, revision, client, groupId)
export const rotateGroupSecret = (groupId: string, name: string, body: RotateSecretRequest, revision: string | undefined, client: ApiClientOptions) => rotateSecret('group', name, body, revision, client, groupId)
export const deleteGroupSecret = (groupId: string, name: string, revision: string | undefined, client: ApiClientOptions) => deleteSecret('group', name, revision, client, groupId)

// ── Realm ────────────────────────────────────────────────────────────────────

export const listRealmSecrets = (client: ApiClientOptions) => listSecrets('realm', client)
export const getRealmSecret = (name: string, client: ApiClientOptions) => getSecret('realm', name, client)
export const createRealmSecret = (body: CreateSecretRequest, client: ApiClientOptions) => createSecret('realm', body, client)
export const replaceRealmSecret = (name: string, body: ReplaceSecretRequest, revision: string | undefined, client: ApiClientOptions) => replaceSecret('realm', name, body, revision, client)
export const rotateRealmSecret = (name: string, body: RotateSecretRequest, revision: string | undefined, client: ApiClientOptions) => rotateSecret('realm', name, body, revision, client)
export const deleteRealmSecret = (name: string, revision: string | undefined, client: ApiClientOptions) => deleteSecret('realm', name, revision, client)

// ── Node ─────────────────────────────────────────────────────────────────────

export const listNodeSecrets = (client: ApiClientOptions) => listSecrets('node', client)
export const getNodeSecret = (name: string, client: ApiClientOptions) => getSecret('node', name, client)
export const createNodeSecret = (body: CreateSecretRequest, client: ApiClientOptions) => createSecret('node', body, client)
export const replaceNodeSecret = (name: string, body: ReplaceSecretRequest, revision: string | undefined, client: ApiClientOptions) => replaceSecret('node', name, body, revision, client)
export const rotateNodeSecret = (name: string, body: RotateSecretRequest, revision: string | undefined, client: ApiClientOptions) => rotateSecret('node', name, body, revision, client)
export const deleteNodeSecret = (name: string, revision: string | undefined, client: ApiClientOptions) => deleteSecret('node', name, revision, client)
