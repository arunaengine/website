import { describe, expect, it, vi } from 'vitest'
import { appletTools, withoutAppletWrites, type AppletBridge, type AppletDraftView, type AppletOffer } from '@/lib/assistant/appletTools'
import { DENIAL_MESSAGE, type ApprovalGate, type ApprovalRequest } from '@/lib/assistant/types'

const DRAFT = { group: 'Plant genomics', parts: [], kind: null, next_part: 'data' } as unknown as AppletDraftView

function bridge(offer: AppletOffer | string = { lines: ['Access: Members of Plant genomics, was Only me and approvers for now'], apply: vi.fn(() => null) }) {
  return {
    summary: vi.fn(() => DRAFT),
    choices: vi.fn(),
    findFiles: vi.fn(async () => ({ files: [{ key: 'metadata/samples.csv', size: '12 KiB' }], more: false })),
    readFile: vi.fn((path: string) => (path === 'index.html' ? { path, content: '<h1>Map</h1>' } : `${path} is no file of this app.`)),
    propose: vi.fn(async () => offer),
  } satisfies AppletBridge
}

function gate(approve = true, enabled = true) {
  const asked: Array<{ request: ApprovalRequest; always: boolean }> = []
  const value: ApprovalGate = { enabled: () => enabled, guards: () => true, ask: async (request, always) => (asked.push({ request, always }), approve) }
  return { value, asked }
}

async function call(tools: ReturnType<typeof appletTools>, name: string, input: unknown) {
  const entry = tools[name]
  if (!entry?.execute) throw new Error(`No tool ${name}`)
  return entry.execute(input as never, { toolCallId: 'call-1', messages: [], context: undefined })
}

describe('applet builder tools', () => {
  it('offers reading and proposals, and nothing that makes, saves or asks for approval', () => {
    expect(Object.keys(appletTools(bridge(), gate().value)).sort()).toEqual([
      'find_applet_files',
      'list_applet_choices',
      'read_applet_draft',
      'read_applet_file',
      'set_applet_access',
      'set_applet_data',
      'set_applet_files',
      'set_applet_look',
      'set_applet_name',
      'undo_applet_change',
    ])
  })

  it('asks the person with the lines of the change while approvals are on, and applies only after the go', async () => {
    const offer = { lines: ['Access: Members of Plant genomics, was Only me and approvers for now'], apply: vi.fn(() => null) }
    const approvals = gate(true, true)
    const result = await call(appletTools(bridge(offer), approvals.value), 'set_applet_access', { access: 'group_members' })
    expect(approvals.asked[0]).toMatchObject({ always: false, request: { title: 'Access', changes: offer.lines, name: 'set_applet_access' } })
    expect(offer.apply).toHaveBeenCalledOnce()
    expect(result).toEqual({ applied: offer.lines, draft: DRAFT })
  })

  it('applies a measured change without asking while approvals are off', async () => {
    const offer = { lines: ['Name: Yield'], apply: vi.fn(() => null) }
    const approvals = gate(false, false)
    const result = await call(appletTools(bridge(offer), approvals.value), 'set_applet_name', { name: 'Yield' })
    expect(approvals.asked).toHaveLength(0)
    expect(offer.apply).toHaveBeenCalledOnce()
    expect(result).toEqual({ applied: offer.lines, draft: DRAFT })
  })

  it('reads a file of the web app, and answers a path it does not have as data', async () => {
    const tools = appletTools(bridge(), gate().value)
    expect(await call(tools, 'read_applet_file', { path: 'index.html' })).toEqual({ path: 'index.html', content: '<h1>Map</h1>' })
    expect(JSON.stringify(await call(tools, 'read_applet_file', { path: 'map.js' }))).toContain('is no file of this app')
  })

  it('applies nothing when the person declines, and answers the denial', async () => {
    const offer = { lines: ['Name: Yield'], apply: vi.fn(() => null) }
    const result = await call(appletTools(bridge(offer), gate(false).value), 'set_applet_name', { name: 'Yield' })
    expect(offer.apply).not.toHaveBeenCalled()
    expect(result).toEqual({ error: DENIAL_MESSAGE })
  })

  it('answers why a change is not offered, or was not applied, as data', async () => {
    const refusedOffer = await call(appletTools(bridge('This changes nothing: the applet has this already.'), gate().value), 'set_applet_look', { files: 1 })
    expect(JSON.stringify(refusedOffer)).toContain('This changes nothing')
    const moved = { lines: ['Value: yield_g'], apply: vi.fn(() => 'The form changed while the person decided.') }
    expect(JSON.stringify(await call(appletTools(bridge(moved), gate().value), 'set_applet_look', { chart: { type: 'bar', x: 'condition', y: 'yield_g' } }))).toContain('The form changed')
  })

  it('hides only the node tools that make or change applets', () => {
    const tools = [
      { name: 'applet_create' },
      { name: 'applet_list', annotations: { readOnlyHint: true } },
      { name: 'list_buckets', annotations: { readOnlyHint: true } },
      { name: 'run_script' },
    ]
    expect(withoutAppletWrites(tools).map((entry) => entry.name)).toEqual(['applet_list', 'list_buckets', 'run_script'])
  })
})
