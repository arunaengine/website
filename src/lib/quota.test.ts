import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { UsageResponse } from './api'
import * as quota from './quota'

describe('quota counter contract', () => {
  it('does not export a derived reference-object count', () => {
    expect(quota).not.toHaveProperty('referencedObjectCount')
    expect(quota).not.toHaveProperty('storedReferencedHint')
  })

  it('keeps realm logical and referenced byte selection unchanged', () => {
    const usage = {
      logical_bytes: 3,
      referenced_bytes: 5,
      realm: { logical_bytes: 7, referenced_bytes: 11 },
    } as UsageResponse

    expect(quota.quotaCountedBytes(usage)).toBe(7)
    expect(quota.referencedBytes(usage)).toBe(11)
  })

  it('counts the charged replicas the node reports in used_bytes', () => {
    const usage = {
      logical_bytes: 3,
      referenced_bytes: 0,
      realm: { logical_bytes: 60, referenced_bytes: 0 },
      quota: { quota_bytes: 100, ceiling_bytes: 110, warn_threshold_percent: 80, warning: true, used_bytes: 95 },
    } as UsageResponse

    expect(quota.quotaCountedBytes(usage)).toBe(95)
    expect(quota.storedLogicalBytes(usage)).toBe(60)
  })

  it('falls back to logical bytes on a node without used_bytes', () => {
    const stats = { logical_bytes: 40, quota: { quota_bytes: 100, ceiling_bytes: 110, warn_threshold_percent: 80, warning: false } }

    expect(quota.quotaCountedBytes(stats)).toBe(40)
    expect(quota.quotaCountedBytes({})).toBe(0)
  })

  it('refuses an upload that charged replicas push past the hard cap', () => {
    const status = { quota_bytes: 100, ceiling_bytes: 110, warn_threshold_percent: 80, warning: true, used_bytes: 95 }
    const usage = { logical_bytes: 60, referenced_bytes: 0, realm: { logical_bytes: 60, referenced_bytes: 0 }, quota: status } as UsageResponse

    const projected = quota.assessQuota(status, quota.quotaCountedBytes(usage) + 20)

    expect(projected.state).toBe('over-ceiling')
    expect(projected.remainingToCeiling).toBe(0)
    // The logical counter alone would only have warned.
    expect(quota.assessQuota(status, quota.storedLogicalBytes(usage) + 20).state).toBe('warning')
  })
})

describe('physical blob labels', () => {
  it.each([
    '../views/StatusView.vue',
    '../views/AdminView.vue',
    '../components/groups/GroupDetail.vue',
    '../components/nodes/NodeDetailPanel.vue',
  ])('%s labels stored_blobs without deriving references', (relativePath) => {
    const source = readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')
    expect(source).toContain('physical blob locations')
    expect(source).not.toContain('storedReferencedHint')
    expect(source).not.toContain('referencedObjectCount')
  })
})
