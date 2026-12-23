import { describe, expect, it, vi } from 'vitest'
import { sqlTools, type SqlContext, type SqlTableBridge } from '@/lib/assistant/sqlTools'
import { DENIAL_MESSAGE, type ApprovalGate } from '@/lib/assistant/types'
import { runTool } from '@/test/aiTool'

const CONTEXT: SqlContext = { bucket: 'raw', node: 'node-2', table_bucket: false, tables: [], sources: [], sql: 'SELECT 1', answer: 'inline', problems: [], last: null }

function bridge(): SqlTableBridge {
  return {
    summary: () => CONTEXT,
    setQuery: vi.fn(() => null),
    addSource: vi.fn(() => null),
    preview: vi.fn(async () => 'The statement is empty.'),
  }
}

function gate(answer: boolean, enabled: boolean) {
  const asked: Array<{ name: string; always: boolean }> = []
  const value: ApprovalGate = { enabled: () => enabled, guards: () => true, ask: async (request, always) => (asked.push({ name: request.name, always }), answer) }
  return { value, asked }
}

describe('SQL tools', () => {
  it('asks through the toggle before a change of the form, and not while it is off', async () => {
    const on = gate(true, true)
    const api = bridge()
    expect(await runTool(sqlTools(api, on.value).set_sql_query, { sql: 'SELECT 2' })).toEqual(CONTEXT)
    expect(on.asked).toEqual([{ name: 'set_sql_query', always: false }])
    const off = gate(false, false)
    await runTool(sqlTools(api, off.value).add_sql_source, { alias: 't1', kind: 'key', location: 'a.csv' })
    expect(off.asked).toEqual([])
    expect(api.addSource).toHaveBeenCalledWith({ alias: 't1', kind: 'key', location: 'a.csv' })
  })

  it('changes nothing after a denial, and reads and previews without asking', async () => {
    const api = bridge()
    const denied = gate(false, true)
    expect(await runTool(sqlTools(api, denied.value).set_sql_query, { sql: 'SELECT 2' })).toEqual({ error: DENIAL_MESSAGE })
    expect(api.setQuery).not.toHaveBeenCalled()
    const reads = gate(true, true)
    expect(await runTool(sqlTools(api, reads.value).read_sql_context, {})).toEqual(CONTEXT)
    expect(await runTool(sqlTools(api, reads.value).run_sql_preview, {})).toEqual({ error: 'The request was refused: "The statement is empty."' })
    expect(reads.asked).toEqual([])
  })
})
