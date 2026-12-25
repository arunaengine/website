import { describe, expect, it } from 'vitest'
import { approvalText, EMPTY_PORTAL, NOTHING_READ, type ApprovalFact, type Portal, type Stored } from './approvalText'

const portal: Portal = {
  ...EMPTY_PORTAL,
  group: (id) => (id === 'g-1' ? 'Plant genomics' : null),
  node: (id) => (id === 'n-1' ? 'Giessen main' : null),
}
const say = (name: string, input: unknown, stored: Partial<Stored> = {}) => approvalText({ name, input }, portal, { ...NOTHING_READ, ...stored })
const lines = (facts: ApprovalFact[]) => facts.map((fact) => [fact.label, fact.value, ...(fact.was ? [`was ${fact.was}`] : []), ...(fact.hint ? [fact.hint] : [])].join(' | '))

const crate = (over: Record<string, unknown> = {}, files = ['reads/a.fastq.gz', 'reads/b.fastq.gz']) => ({
  '@graph': [
    { '@id': 'ro-crate-metadata.json', about: { '@id': './' } },
    { '@id': './', '@type': 'Dataset', name: 'Soil reads', description: 'Two samples', license: { '@id': 'https://cc/by' }, hasPart: files.map((key) => ({ '@id': `s3://soil/${key}` })), ...over },
    { '@id': 'https://cc/by', '@type': 'CreativeWork', name: 'CC BY 4.0' },
    ...files.map((key) => ({ '@id': `s3://soil/${key}`, '@type': 'File', name: key.split('/').pop(), contentUrl: `s3://soil/${key}`, contentSize: '1024' })),
  ],
})

describe('datasets', () => {
  it('names a new dataset, its group, its access and its files', () => {
    const text = say('create_dataset', { group_id: 'g-1', path: 'x', rocrate: crate() })
    expect(text.about).toEqual({ thing: 'dataset', action: 'Create dataset', name: 'Soil reads' })
    expect(lines(text.facts)).toEqual(['Group | Plant genomics', 'Access | Group only', 'Description | Two samples', 'License | CC BY 4.0', 'Files | 2\u00a0files, 2\u00a0KiB'])
    expect(text.files).toEqual([{ name: 'a.fastq.gz', hint: 'soil/reads', size: '1\u00a0KiB' }, { name: 'b.fastq.gz', hint: 'soil/reads', size: '1\u00a0KiB' }])
    expect(text.warning).toBeUndefined()
  })

  it('warns when a dataset becomes public and says when a group is not known', () => {
    const text = say('create_dataset', { group_id: '01KE6P4YM04R6ZC8QW34RDRTJH', rocrate: crate(), public: true })
    expect(text.warning).toContain('without signing in')
    expect(text.danger).toBe(false)
    expect(lines(text.facts)[0]).toBe('Group | 01KE6P…RDRTJH | Not known here')
  })

  it('shows what a new version changes against the stored one', () => {
    const stored = { dataset: { crate: crate(), groupId: 'g-1', public: false } }
    const text = say('replace_dataset', { id: 'd', rocrate: crate({ name: 'Soil reads 2026' }, ['reads/a.fastq.gz', 'reads/c.fastq.gz']), public: true }, stored)
    expect(text.about.name).toBe('Soil reads')
    expect(lines(text.facts)).toEqual([
      'Group | Plant genomics', 'Access | Public | was Group only', 'Name | Soil reads 2026 | was Soil reads',
      'Added | 1\u00a0file: c.fastq.gz', 'Taken out | 1\u00a0file: b.fastq.gz', 'Items | 2\u00a0items changed',
    ])
    expect(text.warning).toContain('without signing in')
  })

  it('shows a property of its own making as a field, so it never stands as a fact of the portal', () => {
    const stored = { dataset: { crate: crate(), groupId: 'g-1', public: false } }
    const { facts } = say('replace_dataset', { id: 'd', rocrate: crate({ Access: 'Group only', datePublished: '2026' }), public: true }, stored)
    expect(facts.filter((fact) => fact.label === 'Access')).toEqual([
      { label: 'Access', value: 'Public', was: 'Group only' },
      { label: 'Access', value: 'Group only', was: 'Nothing', field: true },
    ])
    expect(facts).toContainEqual({ label: 'Date published', value: '2026', was: 'Nothing' })
  })

  it('never takes an unread dataset for an unchanged one', () => {
    expect(lines(say('replace_dataset', { id: 'd', rocrate: crate() }, { reading: true }).facts)[0]).toBe('Stored now | Reading…')
    expect(lines(say('replace_dataset', { id: 'd', rocrate: crate() }).facts)[0]).toBe('Stored now | Could not be read')
    const same = say('replace_dataset', { id: 'd', rocrate: crate() }, { dataset: { crate: crate(), groupId: 'g-1', public: false } })
    expect(lines(same.facts)).toContain('Changes | None found')
  })

  it('wears red for a delete and says what stays', () => {
    const text = say('delete_dataset', { id: 'd' }, { dataset: { crate: crate(), groupId: 'g-1', public: true } })
    expect(text).toMatchObject({ danger: true, about: { action: 'Delete dataset', name: 'Soil reads' }, warning: 'This cannot be undone. The files stay in their buckets.' })
    expect(say('delete_dataset', { id: 'd-1' }).about.name).toBeUndefined()
  })

  it('describes profiles without a list of files', () => {
    const text = say('create_profile', { group_id: 'g-1', slug: 'soil', rocrate: crate({ name: 'Soil profile' }) })
    expect(text).toMatchObject({ about: { thing: 'profile', action: 'Create profile', name: 'Soil profile' }, files: [] })
  })
})

describe('files and buckets', () => {
  it('compares a text with the stored file, by the place of the bucket', () => {
    const text = say('write_object', { bucket: 'soil', key: 'notes/today.md', text: 'new\n' }, { bucket: { node: 'Giessen main', group: 'g-1' }, file: { size: 4, text: 'old\n' } })
    expect(text.about).toEqual({ thing: 'file', action: 'Write file', name: 'today.md' })
    expect(lines(text.facts)).toEqual(['Bucket | soil | Giessen main', 'Folder | notes', 'Replaces | The stored file, 4\u00a0B | It stays as a version', 'Size | 4\u00a0B'])
    expect(text.content).toEqual({ title: 'Changes', language: 'md', text: 'new\n', before: 'old\n' })
  })

  it('tells a new file from one that could not be read', () => {
    const replaces = (stored: Partial<Stored>) => say('write_object', { bucket: 'soil', key: 'a.txt', text: 'a' }, stored).facts.find((fact) => fact.label === 'Replaces')?.value
    expect(replaces({ file: null })).toBe('Nothing, the file is new')
    expect(replaces({ reading: true })).toBe('Reading…')
    expect(replaces({})).toBe('Not known')
  })

  it('reads an empty key with a slash as a folder', () => {
    expect(say('write_object', { bucket: 'soil', key: 'raw/2026/', text: '' })).toMatchObject({ about: { thing: 'folder', action: 'Create folder', name: '2026' } })
  })

  it('says where a file goes and that a deleted one keeps its versions', () => {
    expect(lines(say('move_object', { source_bucket: 'a', source_key: 'x/y.txt', dest_bucket: 'b', dest_key: 'y.txt' }).facts)).toEqual(['From | a/x/y.txt', 'To | b/y.txt'])
    expect(say('delete_object', { bucket: 'a', key: 'x/y.txt' }, { file: { size: 2048 } })).toMatchObject({ danger: true, about: { name: 'y.txt' }, warning: expect.stringContaining('earlier versions stay') })
  })

  it('names buckets, their words and a query', () => {
    expect(say('create_bucket', { group_id: 'g-1', name: 'soil', node_id: 'n-1' })).toMatchObject({ about: { action: 'Create bucket', name: 'soil' }, facts: [{ value: 'Plant genomics' }, { value: 'Giessen main' }] })
    expect(say('describe_bucket', { bucket: 'soil', title: 'Soil', description: 'x', public: true }).warning).toContain('without signing in')
    expect(say('query_sql', { bucket: 'soil', sql: 'select 1' }).content).toMatchObject({ language: 'sql', text: 'select 1' })
    expect(lines(say('query_sql', { bucket: 'soil', sql: 'select 1', output: { bucket: 'shared', key: 'r.csv', format: 'csv' } }).facts)).toContain('Stored as | shared/r.csv')
  })
})

describe('runs', () => {
  it('shows a script with what it runs on', () => {
    const text = say('run_script', {
      group_id: 'g-1', name: 'Count', bucket: 'soil', runtime: 'python-uv', script: 'print(1)', dependencies: ['pandas'], cpu_cores: 4, ram_bytes: 8 * 1024 ** 3, max_walltime_ms: 7_200_000,
      inputs: [{ bucket: 'soil', key: 'reads/a.fq' }, { bucket: 'soil', key: 'b.fq' }], outputs: [{ dest_key: 'out/c.csv' }],
    })
    expect(text.about).toEqual({ thing: 'run', action: 'Start run', name: 'Count' })
    expect(lines(text.facts)).toEqual(['Runs with | Python', 'Works in | soil', 'Inputs | 2\u00a0files: a.fq and 1 more', 'Results | out/c.csv', 'Packages | pandas', 'Resources | 4\u00a0cores, 8\u00a0GiB memory, up to 2h 00m', 'Group | Plant genomics'])
    expect(text.files.map((file) => file.hint)).toEqual(['soil/reads', 'soil'])
    expect(text.content).toEqual({ title: 'Script', language: 'python', text: 'print(1)' })
  })

  it('names the other bucket a result goes to', () => {
    const results = (outputs: unknown) => lines(say('run_script', { bucket: 'soil', script: '', outputs }).facts).find((line) => line.startsWith('Results'))
    expect(results([{ dest_key: 'c.csv', bucket: 'shared' }])).toBe('Results | shared/c.csv')
    expect(results([{ dest_key: 'c.csv' }, { dest_key: 'd.csv', bucket: 'shared' }])).toBe('Results | 2\u00a0files in shared, first c.csv')
  })

  it('writes the command of a full run as one would type it', () => {
    const text = say('submit_job', { spec: { group_id: 'g-1', name: 'QC', image: 'fastqc:1', command: ['fastqc', 'sample 1.fq'], env: { A: '1' }, workspace: { mode: 'existing', bucket: 'soil' } } })
    expect(text.about.name).toBe('QC')
    expect(text.content?.text).toBe("fastqc 'sample 1.fq'")
    expect(lines(text.facts)).toContain('Variables | 1\u00a0variable')
  })

  it('says what a canceled run is and what is lost', () => {
    expect(say('cancel_job', { id: '01JOB' }, { run: { label: 'Tool run', state: 'Running', sent: '5 min ago' } })).toMatchObject({ danger: true, about: { action: 'Cancel run' }, facts: [{ value: 'Tool run' }, { value: 'Running' }, { value: '5 min ago' }], warning: expect.stringContaining('lost') })
    expect(lines(say('cancel_job', { id: '01JOB' }).facts)).toEqual(['Run | 01JOB'])
  })

  it('warns before the variables of a notebook are lost', () => {
    expect(say('end_session', { id: 's' })).toMatchObject({ danger: true, warning: expect.stringContaining('variables') })
    expect(say('run_cell', { id: 's', code: 'x = 1' }).content?.text).toBe('x = 1')
  })
})

describe('workflows and applets', () => {
  it('says that a new workflow waits for an admin', () => {
    const text = say('automation_create', { group_id: 'g-1', name: 'Nightly', spec: { triggers: [{}], stages: [{}, {}] } })
    expect(text.about).toEqual({ thing: 'workflow', action: 'Create workflow', name: 'Nightly' })
    expect(lines(text.facts)).toEqual(['Group | Plant genomics', 'Starts | 1\u00a0trigger', 'Steps | 2\u00a0steps', 'Runs | After a group admin approves it'])
  })

  it('names who may open an applet and the files it saves', () => {
    expect(lines(say('applet_request_approval', { applet_id: 'a', version: 3, access: 'public' }).facts)).toContain('Who may open it | Anyone with the address')
    const saved = say('applet_commit', { applet_id: 'a', message: 'Fix', files: { 'index.html': '<p>' }, removed: ['old.js'] })
    expect(saved.files).toEqual([{ name: 'index.html', size: '3\u00a0B' }])
    expect(lines(saved.facts)).toContain('File | index.html')
    expect(lines(saved.facts)).toContain('Taken out | old.js')
  })

  it('explains that listing applet drafts also captures finished builds', () => {
    const text = say('applet_drafts', { applet_id: '01APPLET' })
    expect(text.about).toEqual({ thing: 'applet', action: 'Capture finished drafts of an applet' })
    expect(lines(text.facts)).toEqual(['Applet | 01APPLET', 'Effect | Lists drafts and captures any finished build'])
    expect(text.facts.some((fact) => fact.field)).toBe(false)
  })
})
