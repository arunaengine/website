import { describe, expect, it } from 'vitest'
import type { Automation } from '@/lib/api/automations'
import type { CatalogItem, CatalogPart } from './catalog'
import { fitLine, fittingItems, importFor, launchWorkflow, missingLine, searchItems, selectedFormats } from './start'

const FASTQ = 'http://edamontology.org/format_1930'
const summary = (id: string, formats: string[]) => ({ workflow_id: id, group_id: 'plant', name: id, language: 'uwe', visibility: 'group', edam_formats: formats, can_write: true })
const workflow = (name: string, id: string, formats: string[], launch: CatalogItem['launch'] = { to: { name: 'workflow-launch', params: { workflowId: id } } }) =>
  ({ kind: 'workflow', key: `workflow:${id}`, name, about: '', from: 'Plant genomics', curation: null, launch, workflow: summary(id, formats), automation: null }) as unknown as CatalogItem
const whole = (name: string, stages: Array<{ kind: string; workflow_id?: string }>, launch: CatalogItem['launch'], linked: string | null = null) =>
  ({ kind: 'workflow', key: `automation:${name}`, name, about: '', from: 'Plant genomics', curation: null, launch, workflow: linked ? summary(linked, [FASTQ]) : null, automation: { spec: { stages } } as unknown as Automation }) as unknown as CatalogItem
const tool = (name: string) => ({ kind: 'tool', key: `tool:${name}@1`, name, about: 'Checks reads', from: 'Plant genomics', curation: 'curated', launch: null, tool: {} }) as unknown as CatalogItem
const file = (key: string) => ({ nodeId: 'n1', bucket: 'raw', key })

describe('what fits the selected files', () => {
  it('reads the formats from the file names and leaves folders and unknown names out', () => {
    expect(selectedFormats([file('raw/a.fastq'), file('raw/b.fq.gz'), file('raw/'), file('notes.xyz')])).toEqual({ formats: ['format_1930'], files: 4, known: 2 })
  })

  it('lists the workflows whose launch page takes a format, pinned first, and leaves out tools and whole starts', () => {
    const quality = workflow('Quality', 'wq', [FASTQ])
    const variants = workflow('Variants', 'wv', [FASTQ])
    const counts = workflow('Counts', 'wc', ['http://edamontology.org/format_3475'])
    // A whole start of the same workflow takes values only, so files never fill it.
    const nightly = whole('Nightly', [{ kind: 'run', workflow_id: 'wq' }, { kind: 'notify' }], { to: { name: 'automation-launch', params: { automationId: 'Nightly' } } }, 'wq')
    // A start with one step opens the launch page of that step's workflow.
    const archive = whole('Archive', [{ kind: 'run', workflow_id: 'wq' }], { to: { name: 'workflow-launch', params: { workflowId: 'wq' }, query: { automation: 'a' } } })
    const items = [quality, variants, counts, nightly, archive, tool('FastQC')]
    expect(fittingItems(items, ['format_1930'], ['workflow:wv']).map((item) => item.name)).toEqual(['Variants', 'Archive', 'Quality'])
    expect(fittingItems(items, [], [])).toEqual([])
  })

  it('finds the workflow of an item that offers no Run, so a reader sees what fits', () => {
    expect(launchWorkflow(workflow('Quality', 'wq', [FASTQ], null))).toBe('wq')
    expect(launchWorkflow(whole('One step', [{ kind: 'run', workflow_id: 'wq' }], null))).toBe('wq')
    expect(launchWorkflow(whole('Two steps', [{ kind: 'run', workflow_id: 'wq' }, { kind: 'notify' }], null))).toBeNull()
    expect(launchWorkflow(tool('FastQC'))).toBeNull()
  })

  it('says which format fits and that it comes from the names', () => {
    expect(fitLine({ formats: ['format_1930'], files: 2, known: 2 })).toBe('Workflows that take FASTQ, the format of the 2 selected files by their names.')
    expect(fitLine({ formats: ['format_1930'], files: 1, known: 1 })).toBe('Workflows that take FASTQ, the format of the selected file by its name.')
    expect(fitLine({ formats: ['format_1930', 'format_3475'], files: 3, known: 2 })).toBe('Workflows that take FASTQ and TSV, the format of 2 of the 3 selected items by their names.')
  })
})

describe('search, import and nodes that did not answer', () => {
  it('finds items by name, line, source or kind, pinned first', () => {
    const items = [workflow('Quality', 'wq', []), tool('FastQC'), workflow('Counts', 'wc', [])]
    expect(searchItems(items, 'reads', []).map((item) => item.name)).toEqual(['FastQC'])
    expect(searchItems(items, 'workflow', ['workflow:wq']).map((item) => item.name)).toEqual(['Quality', 'Counts'])
    expect(searchItems(items, '  ', [])).toEqual([])
  })

  it('offers the import page for words that ask for it, with the named source', () => {
    expect(importFor('nf-core rnaseq')).toEqual({ source: 'nfcore', label: 'Import an nf-core pipeline' })
    expect(importFor('import')).toEqual({ source: '', label: 'Import a workflow' })
    expect(importFor('quality')).toBeNull()
  })

  it('names each node once with the kinds it leaves not known, and nothing while a part still loads', () => {
    const parts: CatalogPart[] = [
      { kind: 'workflow', state: 'partial', missing: ['Frankfurt compute'], error: null },
      { kind: 'applet', state: 'partial', missing: ['Frankfurt compute'], error: null },
      { kind: 'notebook', state: 'loading', missing: ['Marburg'], error: null },
    ]
    expect(missingLine(parts)).toBe('Frankfurt compute did not answer, so workflows and applets there are not known.')
    expect(missingLine(parts.slice(2))).toBeNull()
  })
})
