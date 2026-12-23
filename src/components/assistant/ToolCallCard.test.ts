import * as VueRuntime from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, mountApp, nodes } from '@/test/clientRender'
import * as approvalCall from '@/lib/assistant/approvalCall'

const ToolCallCard = compileClientComponent(new URL('./ToolCallCard.vue', import.meta.url), {
  vue: VueRuntime,
  '@/lib/assistant/approvalCall': approvalCall,
})
const show = async (call: Record<string, unknown>) => (await mountApp(ToolCallCard, { props: { call } })).root

describe('ToolCallCard', () => {
  it('writes out the name of the tool, what it was given and what came back', async () => {
    const text = content(await show({ name: 'set_run_field', input: { field: 'name' }, output: { ok: true } }))
    expect(text).toContain('set_run_field')
    expect(text).toContain('"field": "name"')
    expect(text).toContain('"ok": true')
  })

  it('leaves out what a call does not have and prefers the reason of a failed one', async () => {
    expect(content(await show({ name: 'whoami', input: {} }))).toBe('whoami')
    expect(content(await show({ name: 'whoami', input: {}, output: 'x', error: 'boom' }))).toContain('Answerboom')
  })

  it('keeps markup as text, shows hidden marks and bounds a huge value', async () => {
    const root = await show({ name: 'write_object', input: { text: `<b>x</b>\u202e${'y'.repeat(60_000)}` } })
    const written = content(root)
    expect(written).toContain('<b>x</b>[U+202E]')
    expect(written.length).toBeLessThan(21_000)
    expect(nodes(root).some((node) => 'innerHTML' in node.props)).toBe(false)
  })
})
