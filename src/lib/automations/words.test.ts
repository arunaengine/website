import { describe, expect, it } from 'vitest'
import type { AutomationRun, AutomationTrigger } from '@/lib/api/automations'
import { checkResult, conditionLines, conditionSummary, daysText, limitConditions, retryText, startedText, stepSummary, triggerSummary, withLimitConditions } from './words'

const winter = new Date(Date.UTC(2026, 10, 28, 12, 0, 0))
const summer = new Date(Date.UTC(2026, 6, 1, 12, 0, 0))
const names = { workflow: (id: string) => (id === 'w1' ? 'RNA-seq QC' : null), applet: () => 'Sample intake', person: () => 'Lena Fischer' }

describe('trigger and condition lines', () => {
  it('names a schedule with the zone of its moment, kept on one line', () => {
    const daily: AutomationTrigger = { kind: 'schedule', every: 'week', at: '06:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'], zone: 'Europe/Berlin' }
    expect(triggerSummary(daily, winter)).toBe('Every Monday to Friday at 06:00 CET')
    expect(triggerSummary(daily, summer)).toBe('Every Monday to Friday at 06:00 CEST')
    expect(triggerSummary({ kind: 'schedule', every: 'hours', hours: 6, at: '00:00', zone: 'UTC' }, winter)).toBe('Every 6 hours, from 00:00 UTC')
  })

  it('names the other triggers with their values and falls back to short IDs', () => {
    expect(triggerSummary({ kind: 'data_uploaded', bucket: 'reads', prefix: 'run1/', pattern: '*.fastq.gz' }, winter)).toBe('A file is uploaded to reads/run1/ that matches *.fastq.gz')
    expect(triggerSummary({ kind: 'run_finished', workflow_id: 'w1', status: 'failed' }, winter, names)).toBe('The workflow RNA-seq QC fails a run')
    expect(triggerSummary({ kind: 'run_finished', workflow_id: '01K8W3A0000000000000000000' }, winter)).toMatch(/^The workflow Workflow 01K8W3A000…/)
    expect(triggerSummary({ kind: 'applet_submission' }, winter)).toBe('Someone submits an applet that starts this workflow')
    expect(triggerSummary({ kind: 'applet_submission', applet_id: '01M65S44T1000000000079EDDH' }, winter, names)).toBe('Someone submits the applet Sample intake')
    expect(triggerSummary({ kind: 'applet_submission', applet_id: '01M65S44T1000000000079EDDH' }, winter)).toBe('Someone submits the applet 01M65S44T1…79EDDH')
  })

  it('says days and conditions as the Studio shows them', () => {
    expect(daysText(['sat', 'sun'])).toBe('Saturday and Sunday')
    expect(daysText(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])).toBe('Every day')
    expect(conditionSummary({ kind: 'time_of_day', from: '22:00', to: '06:00', zone: 'UTC' }, winter)).toBe('Between 22:00 and 06:00 UTC, over midnight')
    expect(conditionSummary({ kind: 'file', pattern: '*.bam', min_bytes: 1024 ** 2 }, winter)).toBe('The file name matches *.bam and the file is at least 1 MiB')
    const spec = { conditions: { mode: 'any' as const, items: [{ kind: 'weekdays' as const, days: ['sat' as const], zone: 'UTC' }, { kind: 'file' as const, max_bytes: 1024 }] }, scope: { limits: { per_day: 1 } } }
    expect(conditionLines(spec, winter)).toEqual(['Saturday, or the file is at most 1 KiB', 'At most 1 start per day'])
  })
})

describe('limits as conditions', () => {
  it('moves starts and runs at once between the limits and the conditions', () => {
    const limits = { per_hour: 5, max_active_firings: 1, bytes_per_day: 7, effective: { max_active_firings: 1, max_concurrent_workflows: 4, per_hour: 5, per_day: 200, bytes_per_day: 7, max_chain_depth: 3 } }
    const items = limitConditions(limits)
    expect(items).toEqual([{ kind: 'one_at_a_time', max: 1 }, { kind: 'starts', per: 'hour', max: 5 }])
    expect(withLimitConditions(limits, [{ kind: 'starts', per: 'day', max: 20 }])).toEqual({ per_hour: null, per_day: 20, max_active_firings: null, bytes_per_day: 7 })
  })
})

describe('run words', () => {
  it('says what started a run, with an unknown size as not known', () => {
    const upload = { trigger_kind: 'data_uploaded', trigger_event: { kind: 'data_uploaded', bucket: 'reads', key: 'a.fastq', version_id: 'v', path: '/p', size_bytes: null } } as Pick<AutomationRun, 'trigger_kind' | 'trigger_event'>
    expect(startedText(upload, winter)).toBe('The file reads/a.fastq, size not known, was uploaded')
    const manual = { trigger_kind: 'manual', trigger_event: { kind: 'manual', actor: 'u3', values: {} } } as Pick<AutomationRun, 'trigger_kind' | 'trigger_event'>
    expect(startedText(manual, winter, names)).toBe('Lena Fischer started it with the Run button')
  })

  it('words a step, a check and a retry time', () => {
    expect(stepSummary({ name: 'approve', kind: 'approval', message: 'Look', timeout_ms: 3 * 3_600_000 })).toBe('A group admin decides within 3 hours')
    expect(stepSummary({ name: 'qc', kind: 'run', workflow_id: 'w1', version: 2, output_bucket: 'results', output_prefix: 'qc/' }, names)).toBe('Runs RNA-seq QC, version 2, into results/qc/')
    expect(checkResult({ held: false, why: 'It was Sunday.' })).toBe('Not met. It was Sunday.')
    expect(retryText(30, winter, 'UTC')).toBe('You can try again in 30 seconds.')
    expect(retryText(1800, winter, 'Europe/Berlin')).toBe('You can try again at 13:30 CET.')
    expect(retryText(null, winter, 'UTC')).toBe('You can try again later.')
  })
})
