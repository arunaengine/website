import { describe, expect, it } from 'vitest'
import {
  byteInputValue,
  computeConfigBodyFromDraft,
  computeConfigDraftFromBody,
  durationInputValue,
  emptyQuotaDraft,
  seedByteInput,
  seedDurationInput,
  serializeQuotaDraft,
  validateDirectedLinks,
  type ComputeConfigBody,
  type LocationLinkDraft,
} from './computeAdmin'

function link(from: string, to: string): LocationLinkDraft {
  return { from, to, bandwidth: { value: '100', unit: 'MiB' } }
}

describe('compute admin serialization', () => {
  it('omits empty quota dimensions instead of serializing zero', () => {
    const serialized = serializeQuotaDraft(emptyQuotaDraft())
    expect(serialized).toEqual({})
    expect(JSON.stringify(serialized)).not.toContain(':0')
  })

  it('rejects a duplicate directed pair while keeping the reverse direction distinct', () => {
    expect(validateDirectedLinks([link('eu', 'us'), link(' eu ', 'us')])).toContain(
      'The directed link eu to us appears twice.',
    )
    expect(validateDirectedLinks([link('eu', 'us'), link('us', 'eu')])).toEqual([])
  })
})

describe('compute admin units', () => {
  it('shows bytes in the unit they fill and gives the stored bytes back', () => {
    expect(seedByteInput(100 * 1024 ** 2)).toEqual({ value: '100', unit: 'MiB' })
    expect(seedByteInput(1280 * 1024 ** 2)).toEqual({ value: '1.25', unit: 'GiB' })
    expect(seedByteInput(125_000_000)).toMatchObject({ value: '119.2', unit: 'MiB' })
    for (const bytes of [0, 1, 1023, 12_500_000, 62_500_000, 125_000_000, 1024 ** 3 + 1, 5 * 1024 ** 4, Number.MAX_SAFE_INTEGER]) {
      expect(byteInputValue(seedByteInput(bytes))).toBe(bytes)
    }
  })

  it('reads a typed amount or another unit as it stands', () => {
    const stored = seedByteInput(125_000_000)
    expect(byteInputValue({ ...stored, value: '119.3' })).toBe(Math.round(119.3 * 1024 ** 2))
    expect(byteInputValue({ ...stored, unit: 'KiB' })).toBe(Math.round(119.2 * 1024))
    expect(byteInputValue({ ...stored, value: '' })).toBeUndefined()
  })

  it('shows milliseconds as seconds, minutes or hours and gives them back', () => {
    expect(seedDurationInput(30_000)).toEqual({ value: '30', unit: 's' })
    expect(seedDurationInput(300_000)).toEqual({ value: '5', unit: 'min' })
    expect(seedDurationInput(86_400_000)).toEqual({ value: '24', unit: 'h' })
    expect(seedDurationInput(5_400_000)).toEqual({ value: '90', unit: 'min' })
    expect(seedDurationInput(1_234)).toEqual({ value: '1.234', unit: 's' })
    for (const ms of [0, 1, 999, 1_234, 90_500, 1_800_000, 123_456_789]) {
      expect(durationInputValue(seedDurationInput(ms))).toBe(ms)
    }
    expect(durationInputValue({ value: '1.5', unit: 'h' })).toBe(5_400_000)
    expect(durationInputValue({ value: '-1', unit: 's' })).toBeUndefined()
  })

  it('sends an unedited configuration back unchanged', () => {
    const body: ComputeConfigBody = {
      links: [{ from: 'Giessen', to: 'Frankfurt', bandwidth_bytes_per_sec: 125_000_000 }],
      pessimistic_bandwidth_bytes_per_sec: 12_500_000,
      availability_stale_after_ms: 300_001,
      witness_base_delay_ms: 30_000,
      session_idle_after_ms: 1_800_000,
      default_group_quota: { max_jobs: 32, max_ram_bytes: 10_000_000_000, max_job_walltime_ms: 90_061_001 },
      group_quotas: [{ group_id: 'g1', quota: {} }],
    }
    expect(computeConfigBodyFromDraft(computeConfigDraftFromBody(body))).toEqual(body)
  })
})
