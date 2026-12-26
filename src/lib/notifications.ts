import type { Component } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import {
  AlertTriangle,
  ArrowLeftRight,
  Bell,
  FileJson2,
  HardDrive,
  KeyRound,
  Lock,
  Megaphone,
  ShieldAlert,
  Trash2,
  Upload,
  UserMinus,
  UserPlus,
  Users,
} from '@lucide/vue'
import type { ApiNotification } from '@/lib/api'
import { bucketUnlockLink } from '@/lib/bucketEncryption'
import { formatBytes, truncateMiddle } from '@/lib/utils'

// Lookup helpers the caller can provide so titles use display names the portal
// already knows (never fetched per notification).
export interface NotificationDisplayContext {
  groupName(groupId: string): string | undefined
  /** The node's display name, when the realm names it. */
  nodeName?(nodeId: string): string | undefined
}

export interface NotificationKindDescriptor {
  icon: Component
  title(n: ApiNotification, ctx: NotificationDisplayContext): string
  detail(n: ApiNotification, ctx: NotificationDisplayContext): string | undefined
  // null = not linkable; the row still renders and can be marked read.
  link(n: ApiNotification): RouteLocationRaw | null
}

function groupLabel(n: ApiNotification, ctx: NotificationDisplayContext): string {
  if (!n.group_id) return 'a group'
  return ctx.groupName(n.group_id) ?? truncateMiddle(n.group_id)
}

function nodeLabel(nodeId: string, ctx: NotificationDisplayContext): string {
  return ctx.nodeName?.(nodeId) ?? truncateMiddle(nodeId)
}

// Object keys prefixed with the S3 key's parent folder open the bucket at that prefix.
function keyPrefix(key: string): string {
  return key.split('/').slice(0, -1).join('/')
}

// The run page of an automation notice: the firing id, or the id at the end of its run link.
function runTarget(n: ApiNotification): string | undefined {
  if (n.firing_id) return n.firing_id
  const match = n.run_link?.match(/\/compute\/automation-runs\/([^/?#]+)$/)
  return match ? decodeURIComponent(match[1]!) : undefined
}

// A sync event opens the Transfers tab of its bucket with that sync marked.
function syncLink(n: ApiNotification): RouteLocationRaw | null {
  if (!n.bucket) return null
  const query = { tab: 'transfers', ...(n.node_id ? { node: n.node_id } : {}), ...(n.relationship_id ? { sync: n.relationship_id } : {}) }
  return { name: 'bucket-storage', params: { bucketId: n.bucket }, query }
}

// Registry of the notification kinds the backend actually emits (stable
// `name()` strings; see aruna docs/design/notifications.md §9). A kind nobody
// emits is not registered: an unknown kind already degrades to a generic row,
// so an entry here is a promise that the row can arrive.
export const NOTIFICATION_KINDS: Record<string, NotificationKindDescriptor> = {
  added_to_group: {
    icon: UserPlus,
    title: (n, ctx) => `You were added to ${groupLabel(n, ctx)}`,
    detail: () => undefined,
    link: (n) => (n.group_id ? { name: 'group', params: { id: n.group_id } } : { name: 'groups' }),
  },
  removed_from_group: {
    icon: UserMinus,
    title: (n, ctx) => `You were removed from ${groupLabel(n, ctx)}`,
    detail: () => undefined,
    // Membership is gone, so the detail page would 403; link to the list.
    link: () => ({ name: 'groups' }),
  },
  group_join_requested: {
    icon: UserPlus,
    title: (n, ctx) => `New member request for ${groupLabel(n, ctx)}`,
    detail: () => 'Review the request in Members.',
    link: (n) => (n.group_id ? { name: 'group', params: { id: n.group_id }, query: { tab: 'members' } } : { name: 'groups' }),
  },
  group_member_added: {
    icon: Users,
    title: (n, ctx) => `New member in ${groupLabel(n, ctx)}`,
    detail: (n) => (n.member_user_id ? `Member ${truncateMiddle(n.member_user_id)}` : undefined),
    link: (n) => (n.group_id ? { name: 'group', params: { id: n.group_id } } : { name: 'groups' }),
  },
  node_onboarded: {
    icon: HardDrive,
    title: () => 'A node joined the realm',
    detail: (n, ctx) => (n.node_id ? nodeLabel(n.node_id, ctx) : undefined),
    // StatusView reads route.query.node to focus a node.
    link: (n) => ({ name: 'status', query: n.node_id ? { node: n.node_id } : {} }),
  },
  metadata_created: {
    icon: FileJson2,
    title: () => 'New dataset',
    detail: (n) => n.path,
    link: (n) => (n.document_id ? { name: 'dataset', params: { id: n.document_id } } : null),
  },
  // The reader deleted this dataset while somebody changed it on another node, so it stayed.
  dataset_kept: {
    icon: FileJson2,
    title: () => 'A dataset was not deleted',
    detail: (n) => `${n.path ?? 'It'} was changed at about the same time. Look at the change, and delete it again if it should go.`,
    link: (n) => (n.document_id ? { name: 'dataset', params: { id: n.document_id } } : null),
  },
  // The dataset is gone for the reader, so the row names it without a link.
  change_dropped: {
    icon: Trash2,
    title: () => 'Your change was not kept',
    detail: (n) => `The dataset${n.path ? ` ${n.path}` : ''} was deleted. Create it again if you still need it.`,
    link: () => null,
  },
  data_uploaded: {
    icon: Upload,
    title: () => 'Data uploaded',
    detail: (n) => {
      if (!n.bucket || !n.key) return n.path
      const size = typeof n.size_bytes === 'number' ? `, ${formatBytes(n.size_bytes)}` : ''
      return `${n.bucket}/${n.key}${size}`
    },
    link: (n) => {
      if (!n.bucket) return null
      const prefix = n.key ? keyPrefix(n.key) : ''
      const query = { ...(prefix ? { prefix } : {}), ...(n.node_id ? { node: n.node_id } : {}), ...(n.group_id ? { group: n.group_id } : {}) }
      return { name: 'bucket', params: { bucketId: n.bucket }, query }
    },
  },
  // A visitor uploaded through one of the owner's share links; opens the file on its node.
  share_upload: {
    icon: Upload,
    title: () => 'A visitor uploaded a file through your link',
    detail: (n) => {
      if (!n.bucket || !n.key) return n.path
      const size = typeof n.size_bytes === 'number' ? `, ${formatBytes(n.size_bytes)}` : ''
      return `${n.bucket}/${n.key}${size}`
    },
    link: (n) => {
      if (!n.bucket || !n.key) return null
      const prefix = keyPrefix(n.key)
      const query = { ...(prefix ? { prefix } : {}), ...(n.node_id ? { node: n.node_id } : {}), object: n.key }
      return { name: 'bucket', params: { bucketId: n.bucket }, query }
    },
  },
  // ── Bucket sync (aruna feat/portal_extensions) ─────────────────────────────
  // Emitted for s3-namespace watches when a sync relationship finishes a run
  // (sync_completed with versions_synced) or records a failure (sync_failed
  // with the error text). Both carry bucket + node_id; the deep link opens the
  // bucket's syncs on its hosting node.
  sync_completed: {
    icon: ArrowLeftRight,
    title: (n) => (n.bucket ? `Bucket sync completed for ${n.bucket}` : 'Bucket sync completed'),
    detail: (n) =>
      typeof n.versions_synced === 'number'
        ? `${n.versions_synced} version${n.versions_synced === 1 ? '' : 's'} synced`
        : n.path,
    link: syncLink,
  },
  // Sent to each key holder when a node restart locked a vault-locked bucket
  // that was unlocked before; opens its Encryption tab on that node.
  bucket_locked_by_restart: {
    icon: Lock,
    title: (n) => (n.bucket ? `A node restart locked ${n.bucket}` : 'A node restart locked a bucket'),
    detail: () => 'A key holder must unlock it again before its data can be read.',
    link: (n) => (n.bucket ? bucketUnlockLink(n.bucket, n.node_id, n.group_id) : null),
  },
  // Sent once to each key holder when a vault-locked bucket no longer meets the recovery rule,
  // for example after an admin lost the role; opens its Encryption tab on the hosting node.
  bucket_recovery_degraded: {
    icon: ShieldAlert,
    title: (n) => (n.bucket ? `The key recovery of ${n.bucket} is weakened` : "A bucket's key recovery is weakened"),
    detail: () => 'Grant the key to another holder, or unlock the bucket so pending holders get their copies.',
    link: (n) => (n.bucket ? bucketUnlockLink(n.bucket, n.node_id, n.group_id) : null),
  },
  // Sent to key holders when a member got a role in an encrypted bucket and waits for its keys;
  // opens the bucket, and opening the vault then issues the keys.
  bucket_key_pending: {
    icon: Lock,
    title: (n) => {
      const member = n.member_user_id ? truncateMiddle(n.member_user_id) : 'A member'
      return `${member} is waiting for encryption keys for ${n.bucket ?? 'a bucket'}`
    },
    detail: () => 'Open your personal vault to issue the keys.',
    link: (n) =>
      n.bucket
        ? { name: 'bucket', params: { bucketId: n.bucket }, query: n.node_id ? { node: n.node_id } : {} }
        : null,
  },
  // The bucket is gone, so the row names it and its node without a link.
  bucket_deleted: {
    icon: Trash2,
    title: (n) => (n.bucket ? `Bucket ${n.bucket} was deleted` : 'A bucket was deleted'),
    detail: (n, ctx) => (n.node_id ? `On node ${nodeLabel(n.node_id, ctx)}` : undefined),
    link: () => null,
  },
  // A manager widened who may use a secret; a group or node id names its scope.
  secret_use_widened: {
    icon: KeyRound,
    title: (n) => (n.secret ? `Wider use of the secret ${n.secret}` : 'Wider use of a secret'),
    detail: (n, ctx) => {
      if (n.group_id) return `Group ${groupLabel(n, ctx)}`
      if (n.node_id) return `Node ${nodeLabel(n.node_id, ctx)}`
      return 'Realm secret'
    },
    link: (n) => {
      if (n.group_id) return { name: 'group', params: { id: n.group_id } }
      if (n.node_id) return { name: 'status', query: { node: n.node_id } }
      return null
    },
  },
  // The fixed text of an automation's notify stage; opens the run it came from.
  automation_notice: {
    icon: Megaphone,
    title: (n, ctx) => (n.group_id ? `Workflow notice in ${groupLabel(n, ctx)}` : 'Workflow notice'),
    detail: (n) => n.message,
    link: (n) => {
      const startId = runTarget(n)
      return startId ? { name: 'workflow-start', params: { startId }, ...(n.node_id ? { query: { node: n.node_id } } : {}) } : null
    },
  },
  sync_failed: {
    icon: AlertTriangle,
    title: (n) => (n.bucket ? `Bucket sync failed for ${n.bucket}` : 'Bucket sync failed'),
    detail: (n) => n.error ?? n.path,
    link: syncLink,
  },
}

export interface NotificationDisplay {
  icon: Component
  title: string
  detail?: string
  link: RouteLocationRaw | null
}

// Unknown kinds (newer backends) degrade to a generic, unlinked row.
export function describeNotification(
  n: ApiNotification,
  ctx: NotificationDisplayContext,
): NotificationDisplay {
  const descriptor = NOTIFICATION_KINDS[n.kind]
  if (!descriptor) {
    return { icon: Bell, title: n.kind.replace(/_/g, ' '), detail: n.path, link: null }
  }
  return {
    icon: descriptor.icon,
    title: descriptor.title(n, ctx),
    detail: descriptor.detail(n, ctx),
    link: descriptor.link(n),
  }
}
