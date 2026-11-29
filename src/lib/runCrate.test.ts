import { describe, expect, it } from 'vitest'
import { parseRunCrate, resultsFolder, runClaimedIds, runDuration, runState, workflowRunIdOf } from './runCrate'

const RUN = 'https://w3id.org/aruna/01RUNRECORD'
const crate = {
  '@graph': [
    { '@id': 'ro-crate-metadata.json', about: { '@id': RUN } },
    { '@id': RUN, '@type': 'Dataset', conformsTo: { '@id': 'https://w3id.org/ro/wfrun/process/0.5' }, name: 'Annotation', mentions: { '@id': '#run-01EXEC' } },
    {
      '@id': '#run-01EXEC',
      '@type': 'CreateAction',
      location: { '@id': '#execution-site' },
      additionalProperty: [{ '@id': '#cpu-cores' }, { '@id': '#ram-bytes' }],
      object: [{ '@id': 'input-db' }],
    },
    { '@id': '#execution-site', '@type': 'Place', additionalType: 'kubernetes', identifier: 'node-2' },
    { '@id': '#cpu-cores', '@type': 'PropertyValue', propertyID: 'https://w3id.org/aruna/terms/cpu-cores', value: '4' },
    { '@id': '#ram-bytes', '@type': 'PropertyValue', propertyID: 'https://w3id.org/aruna/terms/ram-bytes', value: '8589934592' },
    { '@id': 'input-db', '@type': 'MediaObject', name: 'bakta-db', identifier: '10.5281/zenodo.14916843', version: '6.0 light' },
  ],
}

describe('run crate', () => {
  it('reads where the run executed, its resources and what an input names as its release', () => {
    const run = parseRunCrate(crate, 'runs/01EXEC')!

    expect(run.site).toEqual({ nodeId: 'node-2', kind: 'kubernetes', reason: undefined })
    expect([run.cpuCores, run.ramBytes]).toEqual(['4', '8589934592'])
    expect(run.inputs[0]).toMatchObject({ name: 'bakta-db', identifier: '10.5281/zenodo.14916843', version: '6.0 light' })
  })

  it('reads the node that coordinated a workflow run', () => {
    const graph: Record<string, unknown>[] = crate['@graph'].map((entity) => (entity['@id'] === '#run-01EXEC' ? { ...entity, additionalProperty: [{ '@id': '#node-id' }] } : entity))
    graph.push({ '@id': '#node-id', '@type': 'PropertyValue', name: 'Coordinator node', propertyID: 'https://w3id.org/aruna/terms/node-id', value: 'node-3' })

    expect(parseRunCrate({ '@graph': graph }, 'runs/01EXEC')!.coordinator).toBe('node-3')
    expect(parseRunCrate(crate, 'runs/01EXEC')!.coordinator).toBeUndefined()
  })

  it('reads the source that served an input', () => {
    const graph: Record<string, unknown>[] = crate['@graph'].map((entity) => (entity['@id'] === 'input-db' ? { ...entity, additionalProperty: [{ '@id': 'input-db#source-served-by' }] } : entity))
    graph.push({ '@id': 'input-db#source-served-by', '@type': 'PropertyValue', name: 'Served by', value: 'https://mirror.example/db.tar.xz' })
    const run = parseRunCrate({ '@graph': graph }, 'runs/01EXEC')!

    expect(run.inputs[0]?.servedBy).toBe('https://mirror.example/db.tar.xz')
    expect(parseRunCrate(crate, 'runs/01EXEC')!.inputs[0]?.servedBy).toBeUndefined()
  })

  it('leaves what the crate does not say unset', () => {
    const graph = crate['@graph'].filter((entity) => !['#execution-site', '#cpu-cores', '#ram-bytes'].includes(entity['@id']))
    const run = parseRunCrate({ '@graph': graph }, 'runs/01EXEC')!

    expect(run.site).toBeUndefined()
    expect(run.cpuCores).toBeUndefined()
  })
})

describe('run state and duration', () => {
  it('words the end state and the time a run took', () => {
    const run = { inputs: [], outputs: [], actionStatus: 'CompletedActionStatus', startTime: '2026-10-28T10:00:00Z', endTime: '2026-10-28T10:04:12Z' }
    expect(runState(run)).toBe('succeeded')
    expect(runDuration(run)).toBe('4m 12s')
    expect(runDuration({ ...run, endTime: 'later' })).toBe('')
    expect(runState({ inputs: [], outputs: [] })).toBeNull()
  })

  it('reads the database and release an input is part of and the device it came from', () => {
    const run = parseRunCrate({
      '@graph': [
        { '@id': 'ro-crate-metadata.json', about: { '@id': RUN } },
        { '@id': RUN, '@type': 'Dataset', conformsTo: { '@id': 'https://w3id.org/ro/wfrun/process/0.5' }, name: 'Bakta', mentions: { '@id': '#run-01EXEC' } },
        { '@id': '#run-01EXEC', '@type': 'CreateAction', object: [{ '@id': 'db-file' }, { '@id': 'genome' }] },
        { '@id': 'db-file', '@type': 'File', name: '/work/in/db/psc.dmnd', isPartOf: [{ '@id': '#bucket-metadata-0123' }, { '@id': 'https://w3id.org/aruna/rel' }] },
        { '@id': '#bucket-metadata-0123', '@type': 'Dataset', name: 'Bakta database (light) (at admission)', version: '6.0', identifier: ['https://doi.org/10.5281/zenodo.14916843'] },
        { '@id': 'https://w3id.org/aruna/rel', '@type': 'Dataset', name: 'Release 6.0 light', version: '6.0 light', isBasedOn: [{ '@id': 'https://zenodo.org/records/14916843' }] },
        { '@id': 'genome', '@type': 'File', name: '/work/in/genome.fasta', isBasedOn: { '@id': '#device-d1' } },
        { '@id': '#device-d1', '@type': 'IndividualProduct', name: 'Aruna device', identifier: 'node-laptop' },
      ],
    }, 'runs/01EXEC')!

    expect(run.inputs[0]!.partOf).toEqual([
      { id: '#bucket-metadata-0123', kind: 'database', name: 'Bakta database (light)', version: '6.0', links: ['https://doi.org/10.5281/zenodo.14916843'] },
      { id: 'https://w3id.org/aruna/rel', kind: 'release', name: 'Release 6.0 light', version: '6.0 light', links: ['https://zenodo.org/records/14916843'] },
    ])
    expect(run.inputs[1]).toMatchObject({ device: 'node-laptop' })
    expect(run.inputs[1]!.partOf).toBeUndefined()
    expect(runClaimedIds(run)).toEqual(expect.arrayContaining(['#bucket-metadata-0123', 'https://w3id.org/aruna/rel']))
  })
})

describe('results folder', () => {
  const run = (urls: string[]) => ({ inputs: [], outputs: urls.map((url, index) => ({ id: `#out-${index}`, name: url.split('/').pop() ?? '', contentUrl: url })) })

  it('names the one folder every result went to', () => {
    expect(resultsFolder(run(['s3://laptop/results/bakta/a.gff3', 's3://laptop/results/bakta/b.tsv']))).toEqual({ bucket: 'laptop', prefix: 'results/bakta' })
  })

  it('names none when the results are spread or not stored in a bucket', () => {
    expect(resultsFolder(run(['s3://laptop/results/a.tsv', 's3://laptop/other/b.tsv']))).toBeNull()
    expect(resultsFolder(run([]))).toBeNull()
  })
})

describe('the workflow run a crate records', () => {
  const workflowCrate = (conformsTo: string[]) => ({
    '@graph': [
      { '@id': 'ro-crate-metadata.json', about: { '@id': './' } },
      { '@id': './', '@type': 'Dataset', conformsTo: conformsTo.map((id) => ({ '@id': id })) },
    ],
  })

  it('reads a workflow run id, an API path or a run of a Workflow Run Crate', () => {
    expect(workflowRunIdOf({ '@id': '#workflow-run-WR1', '@type': 'CreateAction' })).toBe('WR1')
    expect(workflowRunIdOf({ '@id': '#a', identifier: 'https://node.test/api/v1/compute/workflow-runs/WR%202' })).toBe('WR 2')
    expect(workflowRunIdOf({ '@id': '#a', url: { '@id': 'https://node.test/api/v1/compute/workflow-runs/WR3/' } })).toBe('WR3')
    expect(workflowRunIdOf({ '@id': '#run-WR4' }, workflowCrate(['https://w3id.org/ro/wfrun/process/0.5', 'https://w3id.org/ro/wfrun/workflow/0.5']))).toBe('WR4')
  })

  it('leaves a process run, a task path or an unrelated action without a workflow run', () => {
    expect(workflowRunIdOf({ '@id': '#run-T1' }, workflowCrate(['https://w3id.org/ro/wfrun/process/0.5']))).toBeUndefined()
    expect(workflowRunIdOf({ '@id': '#run-T1' })).toBeUndefined()
    expect(workflowRunIdOf({ '@id': '#a', identifier: 'https://node.test/api/v1/compute/workflow-runs/WR1/tasks/T1' })).toBeUndefined()
    expect(workflowRunIdOf({ '@id': '#workflow-run-' })).toBeUndefined()
    expect(parseRunCrate(crate, 'runs/01EXEC')?.workflowRunId).toBeUndefined()
  })
})
