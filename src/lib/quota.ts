// Client-side interpretation of the server-computed GroupQuotaStatus
// (GET /access/groups/{id}/usage). The server owns the warn flag and the limits;
// this module only classifies "where usage sits relative to those limits"
// so the quota bar, dashboard cards and upload precheck all say the same
// thing. The QuotaGate counts quota.used_bytes (logical plus charged replicas);
// older nodes send only the realm-wide logical_bytes. quotaCountedBytes() must
// be the only way callers pick the counter.
import type { GroupQuotaStatus, UsageResponse, UsageTotals } from './api'

export type QuotaState =
  | 'no-policy' // usage response carried no quota block (old backend)
  | 'unlimited' // policy reports no byte quota for this group
  | 'ok'
  | 'warning' // server warn flag set (>= warn threshold)
  | 'over-quota' // >= quota, still below the hard cap (grace headroom in use)
  | 'over-ceiling' // >= quota x grace: the node rejects writes (QuotaExceeded)

export interface QuotaAssessment {
  state: QuotaState
  usedBytes: number
  quotaBytes: number | null
  ceilingBytes: number | null
  /** Bytes left before the soft quota (never negative); null when unlimited/no policy. */
  remainingToQuota: number | null
  /** Bytes left before the enforced hard cap (never negative); null when unlimited/no policy. */
  remainingToCeiling: number | null
}

/** Usage figures that carry a quota counter: group usage and admin group statistics. */
export interface QuotaCounters {
  quota?: GroupQuotaStatus | null
  realm?: Pick<UsageTotals, 'logical_bytes'>
  logical_bytes?: number
}

/** The counter the backend QuotaGate enforces against (groups.rs get_group_usage). */
export function quotaCountedBytes(usage: QuotaCounters): number {
  return usage.quota?.used_bytes ?? usage.realm?.logical_bytes ?? usage.logical_bytes ?? 0
}

/** Stored bytes without charged replicas, for plain storage totals. */
export function storedLogicalBytes(usage: QuotaCounters): number {
  return usage.realm?.logical_bytes ?? usage.logical_bytes ?? 0
}

export function referencedBytes(usage: UsageResponse): number {
  return usage.realm?.referenced_bytes ?? usage.referenced_bytes
}

export function assessQuota(
  quota: GroupQuotaStatus | null | undefined,
  usedBytes: number,
): QuotaAssessment {
  if (!quota) {
    return {
      state: 'no-policy',
      usedBytes,
      quotaBytes: null,
      ceilingBytes: null,
      remainingToQuota: null,
      remainingToCeiling: null,
    }
  }
  const quotaBytes = quota.quota_bytes
  const ceilingBytes = quota.ceiling_bytes
  if (quotaBytes == null) {
    return {
      state: 'unlimited',
      usedBytes,
      quotaBytes: null,
      ceilingBytes: null,
      remainingToQuota: null,
      remainingToCeiling: null,
    }
  }
  const remainingToQuota = Math.max(0, quotaBytes - usedBytes)
  const remainingToCeiling = ceilingBytes == null ? null : Math.max(0, ceilingBytes - usedBytes)
  const state: QuotaState =
    ceilingBytes != null && usedBytes >= ceilingBytes
      ? 'over-ceiling'
      : usedBytes >= quotaBytes
        ? 'over-quota'
        : quota.warning
          ? 'warning'
          : 'ok'
  return { state, usedBytes, quotaBytes, ceilingBytes, remainingToQuota, remainingToCeiling }
}

// Single source of truth for the quota bar segment tones so callers and the
// bar never scatter hex literals; stored and referenced follow the theme (main.css).
export const QUOTA_BAR_COLORS = {
  counted: 'var(--quota-stored)',
  warn: 'hsl(var(--status-warn))',
  danger: 'hsl(var(--status-failed))',
} as const

// One badge vocabulary for every quota surface.
export const QUOTA_STATE_BADGES: Record<
  QuotaState,
  { label: string; variant: 'outline' | 'warn' | 'destructive' } | null
> = {
  'no-policy': null,
  unlimited: { label: 'Unlimited', variant: 'outline' },
  ok: null,
  warning: { label: 'Near quota', variant: 'warn' },
  'over-quota': { label: 'Over quota', variant: 'warn' },
  'over-ceiling': { label: 'Writes blocked', variant: 'destructive' },
}
