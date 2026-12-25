import { describe, expect, it } from 'vitest'
import type { AppletRefusal, VersionDiff } from '@/lib/api/applets'
import { ACCESS_WORDS, domainSteps, embeddingText, guestWords, outsideInput, servedAt } from './access'
import { grantLines, limitWords, requestText, shortPath } from './grants'
import { refusalText } from './refusals'
import { accessChange, reviewGroups, reviewWarnings, whoDecides } from './review'
import { NO_GRANTS, sampleApplet } from './testing'

const NB = ' '
const refusal = (kind: AppletRefusal['kind'], detail = ''): AppletRefusal => ({ kind, status: 409, detail, feature: null, scope: null, node: null, retryAfter: null })

describe('applet words', () => {
  it('says plainly who opens an applet and who sends its forms', () => {
    expect(Object.keys(ACCESS_WORDS)).toEqual(['private', 'group_members', 'public'])
    expect(ACCESS_WORDS.public.visitors).toContain('without signing in')
    expect(ACCESS_WORDS.public.submissions).toContain('unless guests are allowed')
    expect(outsideInput(sampleApplet({ access: 'group_members' }))).toBe(false)
    expect(outsideInput(sampleApplet({ access: 'group_members', guests: { in_frames: false, cpu_cores: 1, ram_bytes: 1, walltime_ms: 1, file_bytes: 1, hourly: 1, daily: 1, expiry_days: 1 } }))).toBe(true)
  })

  it('serves at its own address and at active custom domains only', () => {
    const applet = sampleApplet({ domains: [{ host: 'reads.lab.example.org', state: 'active', txt_value: 'v', checked_at: '' }, { host: 'new.lab.example.org', state: 'pending', txt_value: 'w', checked_at: '' }] })
    expect(servedAt(applet)).toEqual(['submit-reads.apps.example.org', 'reads.lab.example.org'])
    expect(domainSteps(applet.domains[1]!, applet.host)[0]).toBe('Add a TXT record named _aruna-verify.new.lab.example.org with the value w.')
    expect(domainSteps(applet.domains[0]!, applet.host)).toEqual([])
    expect(embeddingText(sampleApplet({ embedding: { enabled: true, origins: [] } }))).toBe('Embedding is on, but no other site is approved yet.')
  })

  it('writes grants and limits as one fact a line, with units kept whole', () => {
    const grants = { ...NO_GRANTS, read: ['/realm/g/g1/data/node/raw/**'], start: { kind: 'workflow' as const, workflow_id: '01KWORKFLOW000000000000001', version: 3 }, submissions: { bucket: 'reads', prefix: 'in/' }, limits: { ...NO_GRANTS.limits, visitor_hourly: 1, upload_bytes: 1024 ** 3, walltime_ms: 3_600_000 } }
    expect(shortPath('/realm/g/g1/data/node/raw/**')).toBe('raw/**')
    expect(grantLines(grants, { workflow: () => 'Read quality' })).toEqual([
      ['Reads', 'raw/**'],
      ['Starts', `Workflow Read quality, version${NB}3`],
      ['Takes in files', 'reads/in/, one folder per visitor'],
      ['Each visitor', `Up to 1${NB}upload, form or run an hour`],
      ['Largest upload', `1${NB}GiB`],
      ['Each run', `Up to 1${NB}hour`],
    ])
    expect(limitWords({}).every(([, text]) => text === 'no cap')).toBe(true)
    expect(requestText(sampleApplet({ pending: { version: 4, access: 'public', grants, origins: [], requested_by: 'u1', requested_at: '' } }))).toBe('Version 4, update of version 1, 6 grants')
    expect(guestWords(null)[0]![1]).toBe('Off. Visitors sign in to send forms and files')
    const guests = { in_frames: false, cpu_cores: 1, ram_bytes: 1, walltime_ms: 1, file_bytes: 1024 ** 3, hourly: 1, daily: 1, expiry_days: 30 }
    expect(guestWords(guests)[1]).toEqual(['Files', `Up to 1${NB}GiB each, kept 30${NB}days`])
    expect(guestWords({ ...guests, expiry_days: 0 })[1]).toEqual(['Files', `Up to 1${NB}GiB each`])
    const from = new Date(2027, 0, 24, 12).toISOString()
    expect(guestWords(guests, from)[1]).toEqual(['Files', `Up to 1${NB}GiB each, deleted 30${NB}days after the upload, not before 24 Jan 2027`])
    expect(guestWords({ ...guests, expiry_days: 0 }, from)[1]).toEqual(['Files', `Up to 1${NB}GiB each, deleted, not before 24 Jan 2027`])
  })

  it('gives plain words for each refusal, never the node text', () => {
    expect(refusalText(refusal('stale', 'the applet changed meanwhile; read it again'))).toBe('Someone changed this applet since you opened it. Nothing changed. Read it again.')
    expect(refusalText(refusal('conflict', 'the applet is not live'))).toBe('Only a live applet can be paused.')
    expect(refusalText(refusal('conflict', 'something new'))).toBe('This changed in the meantime. Nothing changed.')
    expect(refusalText(refusal('invalid', '/x/y is not a path of the applet\'s group'))).toBe('Every path it reads must be in the applet\'s group.')
    expect(refusalText(refusal('node_refuses', 'this node does not allow guest submissions'))).toBe('This node does not take guest submissions.')
    expect(refusalText(refusal('taken'), 'domain')).toBe('This domain is on the applet already.')
    expect(refusalText({ ...refusal('feature_off'), feature: 'automations', scope: 'dependency' })).toBe('Automatic workflow starts are off because workflows are turned off.')
    expect(refusalText({ ...refusal('limited'), retryAfter: 30 })).toBe('Not now. A limit of this applet is reached. You can try again in 30 seconds.')
    for (const kind of ['not_found', 'forbidden', 'elsewhere', 'taken_down', 'no_room', 'busy', 'outside_input', 'gone', 'paused', 'source_moved', 'unavailable', 'failed'] as const) {
      expect(refusalText(refusal(kind, 'raw node text'))).not.toContain('raw node text')
    }
  })

  it('groups what a review changes and says who decides', () => {
    const diff = { grants_before: NO_GRANTS, grants_after: { ...NO_GRANTS, read: ['/r/g/g/data/n/raw/**'] }, access_before: 'group_members', access_after: 'public', unsandboxed: true, shared_domains: [], pending: true } as Pick<VersionDiff, 'grants_before' | 'grants_after' | 'access_before' | 'access_after' | 'unsandboxed' | 'shared_domains' | 'pending'>
    expect(reviewGroups(diff)).toEqual([{ title: 'What it may read', lines: [{ mark: 'New', text: 'Reads: raw/**' }] }])
    expect(accessChange(diff)).toBe('From members of the group to anyone with the address')
    expect(reviewWarnings(diff).map((warning) => warning.kind)).toEqual(['unsandboxed'])
    expect(whoDecides(diff.grants_after, true, 'Plant genomics')).toContain('a group admin of Plant genomics approves it')
    expect(whoDecides(NO_GRANTS, false, 'Plant genomics')).toContain('once applets are on again')
  })
})
