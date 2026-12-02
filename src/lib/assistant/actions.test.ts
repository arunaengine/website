import { describe, expect, it } from 'vitest'
import { checkAction, safeActions } from '@/lib/assistant/actions'

describe('portal actions', () => {
  it('takes a named route with its params and allowed query values as plain text', () => {
    expect(checkAction({ label: ' Run it ', route: 'workflow-launch', params: { workflowId: 'wf1' }, query: { version: 3 }, hint: 'Version 3' }))
      .toEqual({ label: 'Run it', route: 'workflow-launch', params: { workflowId: 'wf1' }, query: { version: '3' }, hint: 'Version 3' })
    expect(checkAction({ label: 'New Dataset', route: 'dataset-new' })).toEqual({ label: 'New Dataset', route: 'dataset-new' })
  })

  it('refuses outside addresses, script links, unknown routes, params and query keys', () => {
    for (const route of ['https://example.org', 'javascript:alert(1)', '/app/compute', 'admin', 'constructor', '__proto__']) {
      expect(checkAction({ label: 'Go', route })).toMatch(/is not a portal place/)
    }
    expect(checkAction({ label: 'Go', route: 'notebook', params: { bucketId: 'b' } })).toContain('needs the param key')
    expect(checkAction({ label: 'Go', route: 'dataset', params: { id: 'd', path: '/x' } })).toContain('takes no param path')
    expect(checkAction({ label: 'Go', route: 'compute', query: { tab: 'admin' } })).toContain('one of desk, catalog, monitor')
    expect(checkAction({ label: 'Go', route: 'compute', query: { redirect: 'https://example.org' } })).toContain('takes no query redirect')
    expect(checkAction({ label: 'Go', route: 'dataset', params: { id: { toString: 'x' } } })).toContain('as plain text')
    expect(checkAction({ label: 'Go', route: 'bucket', params: { bucketId: 'a\nb' } })).toContain('as plain text')
    expect(checkAction({ label: '', route: 'datasets' })).toContain('needs a label')
  })

  it('keeps only the safe actions of a stored list', () => {
    expect(safeActions([{ label: 'Data', route: 'buckets' }, { label: 'x', route: 'javascript:void(0)' }, null])).toEqual([{ label: 'Data', route: 'buckets' }])
    expect(safeActions('nope')).toEqual([])
  })
})
