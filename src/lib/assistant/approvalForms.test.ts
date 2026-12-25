import { describe, expect, it } from 'vitest'
import { approvalText, EMPTY_PORTAL, NOTHING_READ, type Portal } from './approvalText'
import type { NotebookSummary } from './notebookTools'
import type { ProfileFormSummary } from './profileFormTools'
import type { RunFormSummary } from './runFormTools'

const run = {
  name: 'Counts', description: '', group: 'g-1', executor: { mode: 'runtime', runtime: 'python-uv', image: '', command: '', workdir: '/work' }, script: null, inputs: [], outputs: [],
  resources: { cpuCores: '2', ramGb: '', diskGb: '' }, placement: { target: 'realm', node: '', executorKind: '', constraints: [], matchingNodes: 2 }, problems: [], unassignedPaths: [],
} satisfies RunFormSummary
const notebook = {
  name: 'Soil', bucket: 'soil', key: 'soil.ipynb', runtime: 'python-notebook', workspace_bucket: 'soil', session: { state: 'running', kernel: '', job_id: '' },
  cells: [{ cell_id: 'c1', kind: 'markdown', source: '# Soil', outputs: 0 }, { cell_id: 'c2', kind: 'code', source: 'x = 1', outputs: 1 }],
} satisfies NotebookSummary
const portal: Portal = {
  ...EMPTY_PORTAL,
  group: (id) => ({ 'g-1': 'Plant genomics', 'g-2': 'Soil lab' })[id] ?? null,
  entity: (id) => (id === '#lena' ? { name: 'Lena Fischer', type: 'Person', links: 3 } : id === '#lone' ? { name: '', type: 'Thing', links: 0 } : null),
  runForm: () => run,
  profileForm: () => ({ name: 'Soil', description: '', version: '1', license: '', slug: 's', group: 'g-1', visibility: 'group', entities: [], problems: [] }) satisfies ProfileFormSummary,
  notebook: () => notebook,
  query: () => 'select 1',
}
const say = (name: string, input: unknown) => approvalText({ name, input }, portal, NOTHING_READ)
const fact = (name: string, input: unknown, label: string) => say(name, input).facts.find((entry) => entry.label === label)

describe('a delete in the dataset editor', () => {
  it('names the entry, what it is and what loses it, in red', () => {
    const text = say('delete_entity', { id: '#lena' })
    expect(text).toMatchObject({ danger: true, about: { thing: 'entity', name: 'Lena Fischer' }, warning: expect.stringContaining('cannot be undone here') })
    expect(text.facts.map((entry) => entry.value)).toEqual(['Person', '#lena', '3\u00a0places, which lose it'])
  })

  it('falls back to the id and claims no uses it does not know', () => {
    expect(say('delete_entity', { id: '#lone' })).toMatchObject({ about: { name: '#lone' }, facts: [{}, {}, { value: 'No other place' }] })
    expect(say('delete_entity', { id: '#gone' }).facts.map((entry) => entry.label)).toEqual(['Id'])
  })
})

describe('the run form', () => {
  it('shows what stands there now beside what it becomes', () => {
    expect(fact('set_run_field', { field: 'name', value: 'Reef counts' }, 'Name')).toMatchObject({ value: 'Reef counts', was: 'Counts' })
    expect(fact('set_run_field', { field: 'group', value: 'g-2' }, 'Group')).toMatchObject({ value: 'Soil lab', was: 'Plant genomics' })
    expect(fact('set_run_executor', { runtime: 'bash' }, 'Runs with')).toMatchObject({ value: 'Bash', was: 'Python' })
    expect(fact('set_run_resources', { cpu_cores: '4' }, 'Cores')).toMatchObject({ value: '4', was: '2' })
    expect(fact('set_run_resources', { ram_gb: '' }, 'Memory')).toMatchObject({ value: 'The node decides' })
    expect(fact('set_run_placement', { target: 'local' }, 'Runs on')).toMatchObject({ value: 'This computer', was: 'The realm' })
  })

  it('shows run memory and disk directly in GiB without decimal conversion', () => {
    const withRoom: Portal = {
      ...portal,
      runForm: () => ({ ...run, resources: { cpuCores: '2', ramGb: '4', diskGb: '20' } }),
    }
    const facts = approvalText({ name: 'set_run_resources', input: { ram_gb: '8', disk_gb: '50' } }, withRoom, NOTHING_READ).facts

    expect(facts.find((entry) => entry.label === 'Memory')).toMatchObject({ value: '8\u00a0GiB', was: '4\u00a0GiB' })
    expect(facts.find((entry) => entry.label === 'Disk')).toMatchObject({ value: '50\u00a0GiB', was: '20\u00a0GiB' })
  })

  it('shows a script as code and an input by its place', () => {
    expect(say('set_run_script', { text: 'print(1)' }).content).toMatchObject({ language: 'python', text: 'print(1)' })
    expect(say('add_run_input', { bucket: 'soil', key: 'reads/a.fq' })).toMatchObject({ about: { name: 'a.fq' }, facts: [{ value: 'soil/reads/a.fq' }] })
    expect(fact('capture_run_output', { path: '/out/' }, 'Kept in')?.value).toBe('The folder of the run')
  })
})

describe('the profile form', () => {
  it('words the strength of a rule and the access of the profile', () => {
    expect(say('add_profile_property', { entity: 'http://schema.org/Person', name: 'affiliation', obligation: 'MUST', kind: 'entity', target_type: 'http://schema.org/Organization' }))
      .toMatchObject({ about: { name: 'affiliation' }, facts: [{ value: 'Person' }, { value: 'Required' }, { value: 'entity, Organization' }] })
    expect(fact('set_profile_basics', { visibility: 'public' }, 'Access')).toMatchObject({ value: 'Public', was: 'Group only' })
    expect(say('remove_profile_entity', { type: 'http://schema.org/Person' }).danger).toBe(false)
  })
})

describe('the notebook and the query', () => {
  it('compares a cell with its text now and counts cells from the top', () => {
    const text = say('edit_notebook_cell', { cell_id: 'c2', source: 'x = 2' })
    expect(text.facts[0]?.value).toBe('2 of 2')
    expect(text.content).toEqual({ title: 'Changes', language: 'python', text: 'x = 2', before: 'x = 1' })
  })

  it('wears red where a cell, its results or the variables are lost', () => {
    expect(say('remove_notebook_cell', { cell_id: 'c1' })).toMatchObject({ danger: true, content: { language: 'markdown', text: '# Soil' } })
    expect(say('stop_notebook_kernel', {}).danger).toBe(true)
    expect(say('start_notebook_kernel', { restart: true })).toMatchObject({ danger: true, about: { action: 'Restart the notebook session' } })
    expect(say('start_notebook_kernel', {}).danger).toBe(false)
    expect(say('run_all_cells', {}).facts[0]?.value).toBe('1\u00a0cell')
  })

  it('counts only code cells when asking to run all cells', () => {
    const withPipeline: Portal = {
      ...portal,
      notebook: () => ({
        ...notebook,
        cells: [
          { cell_id: 'c1', kind: 'code', source: 'a = 1', outputs: 0 },
          { cell_id: 'c2', kind: 'code', source: 'b = 2', outputs: 0 },
          { cell_id: 'c3', kind: 'code', source: 'c = 3', outputs: 0 },
          { cell_id: 'c4', kind: 'code', source: 'd = 4', outputs: 0 },
          { cell_id: 'c5', kind: 'pipeline', source: '', outputs: 0 },
          { cell_id: 'c6', kind: 'raw', source: 'note', outputs: 0 },
        ],
      }),
    }
    expect(approvalText({ name: 'run_all_cells', input: {} }, withPipeline, NOTHING_READ).facts[0]?.value).toBe('4\u00a0cells')
  })

  it('compares the query with the one that stands there', () => {
    expect(say('set_sql_query', { sql: 'select 2' }).content).toMatchObject({ title: 'Changes', text: 'select 2', before: 'select 1' })
    expect(say('add_sql_source', { alias: 'reads', kind: 'key', location: 'a.csv' })).toMatchObject({ about: { name: 'reads' }, facts: [{ value: 'A file' }, { value: 'a.csv' }] })
  })
})

it('leaves the words of a builder as they are', () => {
  const text = approvalText({ name: 'set_workflow_trigger', input: { trigger: {} }, title: 'Trigger', changes: ['Every day at 02:00 CET.'] })
  expect(text).toMatchObject({ about: { thing: 'workflow', action: 'Set what starts the workflow' }, changes: ['Every day at 02:00 CET.'], facts: [], danger: false })
})
