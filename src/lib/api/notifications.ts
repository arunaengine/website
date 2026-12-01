// --- Notifications (GET /system/notifications, /system/notifications/unread, POST /system/notifications/read) ---
import { apiRequest, type ApiClientOptions } from './client'

// Backend NotificationResponse. Kind-specific fields are omitted (not null)
// when absent; new kinds appear over time, so `kind`/`category` stay open strings.
export interface ApiNotification {
  id: string
  category: string
  kind: string
  class: 'direct' | 'transient'
  created_at_ms: number
  read: boolean
  group_id?: string
  request_id?: string
  member_user_id?: string
  actor_user_id?: string
  node_id?: string
  realm_id?: string
  path?: string
  document_id?: string
  bucket?: string
  key?: string
  size_bytes?: number
  // share_upload: the link a visitor uploaded through
  share_id?: string
  // sync_completed / sync_failed (bucket sync watch events)
  relationship_id?: string
  versions_synced?: number
  error?: string
  // secret_use_widened: the secret name; group_id or node_id names its scope
  secret?: string
  // automation_notice: the notify stage of an approved automation and its fixed text
  automation_id?: string
  firing_id?: string
  stage?: string
  message?: string
  run_link?: string
}

export interface NotificationListResponse {
  notifications: ApiNotification[]
  // Opaque base64url cursor; omitted on the last page. Pass back verbatim.
  next_cursor?: string
}

// Bounded lower-bound count: the backend stops counting at 100 and sets capped.
export interface UnreadCountResponse {
  count: number
  capped: boolean
}

export interface NotificationStateResponse {
  epoch: string
  revision: number
  unread: UnreadCountResponse
}

export interface MarkReadRequest {
  ids: string[]
  // Inclusive created_at_ms sweep; ids: [] + up_to_ms marks everything up to it.
  up_to_ms?: number
}

export interface MarkReadResponse {
  marked: number
}

// --- Notification watches (GET/POST /system/notifications/watches, DELETE /system/notifications/watches/{id}) ---

// Backend WatchResponse. `events` carries stable WatchEventKind names
// (metadata_created, data_uploaded, sync_completed, sync_failed); the list
// stays open for future kinds.
export interface ApiWatch {
  id: string
  path_prefix: string
  events: string[]
  created_at_ms: number
  // Contract addition: whether the watch still delivers. A false row withholds
  // its details (empty path_prefix, no events, no timestamp) and only its id is
  // usable; an absent field means the backend still filters and the row is live.
  authorized?: boolean
}

export interface WatchListResponse {
  watches: ApiWatch[]
}

// path_prefix format: `s3/{group_id}/{node_id}/{bucket}/{key-prefix}` for
// data_uploaded, `meta/{group_id}/{document-path-prefix}` for metadata_created.
// The slash after the bucket or group is required, no leading slash, and the
// two namespaces cannot be combined in one watch.
export interface CreateWatchRequest {
  path_prefix: string
  events: string[]
}

// --- Notification channels (/system/notifications/email, /system/notifications/webhook) ---

/** The categories a notification email can carry; the inbox stays the full record. */
export const EMAIL_CATEGORIES = ['group.membership', 'share.upload', 'bucket.encryption'] as const

/** PUT body: the caller's verified address and the categories to send. */
export interface EmailOptInRequest {
  address: string
  categories: string[]
}

/** The opt-in without its address, which the node keeps sealed. */
export interface EmailOptIn {
  categories: string[]
  created_at_ms: number
}

export interface WebhookSubscription {
  subscription_id: string
  url: string
  /** The one delivered event, `share.upload`. */
  event: string
  created_at_ms: number
  /** The hex signing secret, only in the answer of the request that set it. */
  secret?: string
}

const EMAIL_PATH = '/system/notifications/email'
const WEBHOOK_PATH = '/system/notifications/webhook'

/** The caller's opt-in; a 404 means the caller receives no notification emails. */
export function getEmailOptIn(client: ApiClientOptions = {}, signal?: AbortSignal): Promise<EmailOptIn> {
  return apiRequest<EmailOptIn>(EMAIL_PATH, { signal }, client)
}

/** Turns notification emails on; 409 when the realm sends no email. */
export function setEmailOptIn(request: EmailOptInRequest, client: ApiClientOptions = {}): Promise<EmailOptIn> {
  return apiRequest<EmailOptIn>(EMAIL_PATH, { method: 'PUT', body: JSON.stringify(request) }, client)
}

export function deleteEmailOptIn(client: ApiClientOptions = {}): Promise<void> {
  return apiRequest<void>(EMAIL_PATH, { method: 'DELETE' }, client)
}

/** The caller's webhook without its secret; a 404 means none is set. */
export function getWebhook(client: ApiClientOptions = {}, signal?: AbortSignal): Promise<WebhookSubscription> {
  return apiRequest<WebhookSubscription>(WEBHOOK_PATH, { signal }, client)
}

/** Replaces the caller's webhook; the answer carries the new secret once. */
export function setWebhook(url: string, client: ApiClientOptions = {}): Promise<WebhookSubscription> {
  return apiRequest<WebhookSubscription>(WEBHOOK_PATH, { method: 'PUT', body: JSON.stringify({ url }) }, client)
}

export function deleteWebhook(client: ApiClientOptions = {}): Promise<void> {
  return apiRequest<void>(WEBHOOK_PATH, { method: 'DELETE' }, client)
}

// --- Realm email profile (/system/realm/email) ---

export type SmtpTls = 'starttls' | 'tls' | 'plain'

/** The profile as realm config admins see it; the password itself is never returned. */
export interface RealmEmailProfile {
  host: string
  port: number | null
  tls: SmtpTls
  username: string | null
  from: string
  has_password: boolean
  revision: string
  changed_by: string
  changed_at_ms: number
}

/** Every member learns whether the realm sends email; realm config admins also get the profile. */
export interface RealmEmailState {
  configured: boolean
  profile?: RealmEmailProfile
}

/** PUT body. A missing password keeps the stored one while the username is unchanged. */
export interface RealmEmailRequest {
  host: string
  port?: number | null
  tls: SmtpTls
  username?: string | null
  password?: string
  from: string
}

const REALM_EMAIL_PATH = '/system/realm/email'

export function getRealmEmail(client: ApiClientOptions = {}, signal?: AbortSignal): Promise<RealmEmailState> {
  return apiRequest<RealmEmailState>(REALM_EMAIL_PATH, { signal }, client)
}

export function setRealmEmail(request: RealmEmailRequest, client: ApiClientOptions = {}): Promise<RealmEmailProfile> {
  return apiRequest<RealmEmailProfile>(REALM_EMAIL_PATH, { method: 'PUT', body: JSON.stringify(request) }, client)
}

/** Turns realm emails off; users' opt-ins stay and work again once a profile is set. */
export function deleteRealmEmail(client: ApiClientOptions = {}): Promise<void> {
  return apiRequest<void>(REALM_EMAIL_PATH, { method: 'DELETE' }, client)
}
