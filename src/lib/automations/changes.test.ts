import { describe, expect, it } from 'vitest'
import type { Automation, AutomationDiff } from '@/lib/api/automations'
import { changeSections, shownPaths } from './changes'

const spec = {
  triggers: [{ kind: 'manual' }], conditions: { mode: 'all', items: [] }, scope: { limits: {} },
  stages: [
    { name: 'quality', kind: 'run', workflow_id: 'W1', version: 3 },
    { name: 'tell', kind: 'notify', audience: 'group_admins', message: 'Done.' },
  ],
}
const diff = {
  revision: 2, triggers_added: [], triggers_removed: [], conditions_added: [], conditions_removed: [], stages_added: ['quality', 'tell'], stages_removed: [], stages_changed: [],
  read_added: [], read_removed: [], write_added: [], write_removed: [], metadata_added: [], metadata_removed: [], workflows_added: [{ workflow_id: 'W1', version: 3 }], workflows_removed: [],
  linked_applets: [], audiences_added: [], audiences_removed: [], secrets_added: [], secrets_removed: [], limits_after: {}, limits_before: null, loop_warnings: [], applet_warnings: [],
  outside_input: false, unsandboxed: false, conditions_mode_after: 'all',
} as unknown as AutomationDiff

describe('the changes of a review', () => {
  it('shows a results folder once, though its own path and all below it are granted', () => {
    expect(shownPaths(['/r/g/x/data/n', '/r/g/x/data/n/raw/out', '/r/g/x/data/n/raw/out/**', '/r/g/x/data/n/raw/other'])).toEqual(['/r/g/x/data/n/raw/out/**', '/r/g/x/data/n/raw/other'])
  })

  it('says in words that tasks may start on the node, apart from what is written', () => {
    const writes = { ...diff, write_added: ['/r/g/x/data/n', '/r/g/x/data/n/raw/out', '/r/g/x/data/n/raw/out/**'] }
    const found = changeSections(writes, { spec, pending: null, approved_by: null } as unknown as Automation, new Date(0), { workflow: () => null })
    const lines = found.sections.flatMap((section) => section.lines.map((line) => `${section.title}: ${line.sign} ${line.text}`))
    expect(lines).toContain('Starts tasks: + On the node that keeps it')
    expect(lines.filter((line) => line.startsWith('Writes:'))).toEqual(['Writes: + raw/out/'])
  })

  it('names the workflow a step runs and who a notice goes to', () => {
    const found = changeSections(diff, { spec, pending: null, approved_by: null } as unknown as Automation, new Date(0), { workflow: (id) => (id === 'W1' ? 'Read quality' : null) })
    const lines = found.sections.flatMap((section) => section.lines.map((line) => `${section.title}: ${line.text}`))
    expect(lines).toContain('Steps: quality, runs Read quality, version 3')
    expect(lines).toContain('Steps: tell, send a notice to group admins')
    expect(lines).toContain('Runs workflows: Read quality, version 3')
  })
})
