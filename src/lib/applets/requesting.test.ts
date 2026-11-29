import { describe, expect, it } from 'vitest'
import type { PendingApproval } from '@/lib/api/applets'
import { dataRoot, formRequest, readPath, requestForm } from './requesting'
import { NO_GRANTS, sampleApplet } from './testing'

const root = dataRoot('r1', 'g1', 'n1')
const live = sampleApplet({ access: 'group_members', grants: { ...NO_GRANTS, read: [`${root}raw/**`], references: [`${root}ref/**`] }, embedding: { enabled: true, origins: ['https://lab.example.org'] } })

describe('the form of a request', () => {
  it('starts from what serves now, a private applet asking for members', () => {
    const form = requestForm(sampleApplet({ access: 'private' }), 1)
    expect(form.access).toBe('group_members')
    expect(requestForm(live, 1)).toMatchObject({ access: 'group_members', reads: [{ path: `${root}raw/**`, kept: true }], sites: 'https://lab.example.org' })
  })

  it('starts from the request that waits when there is one', () => {
    const pending: PendingApproval = { version: 2, access: 'public', grants: { ...NO_GRANTS, submissions: { bucket: 'raw', prefix: 'in/' } }, origins: [], requested_by: 'u1', requested_at: '2026-11-28T08:00:00Z' }
    expect(requestForm({ ...live, pending }, 2)).toMatchObject({ access: 'public', reads: [], bucket: 'raw', folder: 'in/', sites: '' })
  })

  it('makes a group path of a bucket path and refuses one that climbs out', () => {
    expect(readPath('results/batch-06/**', root)).toBe('/r1/g/g1/data/n1/results/batch-06/**')
    expect(readPath('/results/x.csv', root)).toBe('/r1/g/g1/data/n1/results/x.csv')
    expect(readPath('results/../other', root)).toBeNull()
    expect(readPath('  ', root)).toBeNull()
  })

  it('sends kept and new paths, the references it had, and sites only where framing is allowed', () => {
    const form = { ...requestForm(live, 1), more: 'results/**\n', bucket: 'raw', folder: '/in/', sites: 'https://lab.example.org\nhttps://wiki.example.org/' }
    form.reads[0]!.kept = false
    const result = formRequest(form, root, live, true, 8)
    expect(result).toEqual({ request: { version: 1, access: 'group_members', origins: ['https://lab.example.org', 'https://wiki.example.org'], grants: {
      read: [`${root}results/**`], references: [`${root}ref/**`], start: null, submissions: { bucket: 'raw', prefix: 'in/' }, limits: NO_GRANTS.limits } } })
    expect('request' in formRequest(form, root, live, false, 8) && formRequest(form, root, live, false, 8)).toMatchObject({ request: { origins: ['https://lab.example.org'] } })
  })

  it('says what is wrong instead of sending it', () => {
    const form = requestForm(live, 1)
    expect(formRequest({ ...form, version: null }, root, live, true, 8)).toMatchObject({ field: 'version' })
    expect(formRequest({ ...form, more: '../x' }, root, live, true, 8)).toMatchObject({ field: 'more' })
    expect(formRequest({ ...form, bucket: 'raw/in' }, root, live, true, 8)).toMatchObject({ field: 'bucket' })
    expect(formRequest({ ...form, sites: 'http://lab.example.org' }, root, live, true, 8)).toMatchObject({ field: 'sites' })
    expect(formRequest({ ...form, sites: 'https://a.example.org https://b.example.org' }, root, live, true, 1)).toMatchObject({ field: 'sites', error: 'At most 1 site may frame it.' })
  })
})
