// Checks the workflow registry and tool catalog of the simulated node through `handle`.
import { describe, expect, it } from 'vitest'
import type { WorkflowSummary } from '../../src/lib/api/workflows'
import { answer, call, clockedSimulation, groupId, post, tokenOf } from './testing'

const UWE = `uwe_version: "1"
name: trim-only
inputs:
  reads:
    type: file
    pair: true
    formats:
      - http://edamontology.org/format_1930
steps:
  trim:
    tool: fastp
    version: 0.23.4
    in:
      reads: reads
outputs:
  trimmed: trim/trimmed
`

describe('seeded registry', () => {
  it('repeats per seed', async () => {
    const list = async (seed: number) => {
      const { sim } = clockedSimulation(seed)
      return (await answer<{ items: WorkflowSummary[] }>(sim, '/compute/workflows', { token: tokenOf(sim, 'Lena Fischer') })).body.items
    }
    const first = await list(7)
    expect(await list(7)).toEqual(first)
    expect((await list(8)).map((item) => item.workflow_id)).not.toEqual(first.map((item) => item.workflow_id))
    expect(first.map((item) => item.language)).toEqual(expect.arrayContaining(['uwe', 'nextflow', 'snakemake', 'cwl']))
  })

  it('shares public ones', async () => {
    const { sim } = clockedSimulation()
    const tom = tokenOf(sim, 'Tom Becker')
    const items = (await answer<{ items: WorkflowSummary[] }>(sim, '/compute/workflows', { token: tom })).body.items
    const shared = items.find((item) => item.group_id === groupId(sim, 'Plant genomics') && item.name === 'Read quality')!
    expect(shared).toMatchObject({ name: 'Read quality', visibility: 'public', can_write: false })
    // The public example and the workflow with triggers that holds a copy of its tools.
    expect(items.filter((item) => item.group_id === groupId(sim, 'Plant genomics')).map((item) => item.name).sort()).toEqual(['Nightly quality check', 'Read quality'])
    const hidden = sim.state.area('workflows', () => null) as unknown as { workflows: Array<{ id: string; groupId: string; visibility: string }> }
    const other = hidden.workflows.find((entry) => entry.groupId === groupId(sim, 'Plant genomics') && entry.visibility === 'group')!
    expect((await answer(sim, `/compute/workflows/${other.id}`, { token: tom })).status).toBe(404)
    expect((await answer(sim, `/compute/workflows/${shared.workflow_id}`, { token: tom, method: 'DELETE' })).status).toBe(403)
  })
})

describe('check before saving', () => {
  const validate = async (body: unknown) => {
    const { sim } = clockedSimulation()
    return answer<{ check: { ok: boolean; diagnostics: Array<{ severity: string; message: string; line?: number }> }; graph: { nodes: unknown[] } | null }>(sim, '/compute/workflows/validate', { token: tokenOf(sim, 'Lena Fischer'), ...post({ group_id: groupId(sim, 'Plant genomics'), ...(body as object) }) })
  }

  it('reads a composed text', async () => {
    const good = await validate({ language: 'uwe', uwe_yaml: UWE })
    expect(good.body.check).toEqual({ ok: true, diagnostics: [] })
    expect(good.body.graph!.nodes).toHaveLength(3)
    const unknown = await validate({ language: 'uwe', uwe_yaml: UWE.replace('fastp', 'cutadapt') })
    expect(unknown.body.check.ok).toBe(false)
    expect(unknown.body.check.diagnostics[0]!.message).toContain('no tool cutadapt')
    const broken = await validate({ language: 'uwe', uwe_yaml: 'steps:\n  trim: [unclosed\n' })
    expect(broken.body.check.ok).toBe(false)
    expect(broken.body.check.diagnostics[0]!.line).toBeGreaterThan(0)
  })

  it('reads workflow code', async () => {
    const nextflow = await validate({ language: 'nextflow', entrypoint: 'main.nf', files: [{ path: 'main.nf', content: 'process A {\n  script:\n  "echo"\n}\nprocess B {\n  script:\n  "echo"\n}\nworkflow {\n  B(A.out)\n}\n' }] })
    expect(nextflow.body.check.ok).toBe(true)
    expect(nextflow.body.graph).toMatchObject({ complete: false, edges: [{ from: { node: 'A' }, to: { node: 'B' } }] })
    const spaced = await validate({ language: 'nextflow', entrypoint: 'main.nf', files: [{ path: 'main.nf', content: 'params.reads = null\n\n\nprocess A {\n  input:\n  val x\n}\n' }] })
    expect(spaced.body.graph!.nodes).toContainEqual(expect.objectContaining({ id: 'A', file: 'main.nf', line: 4 }))
    expect(spaced.body.check.diagnostics).toContainEqual(expect.objectContaining({ node: 'A', line: 4 }))
    const open = await validate({ language: 'nextflow', entrypoint: 'main.nf', files: [{ path: 'main.nf', content: 'process A {\n  script:\n  "echo"\n' }] })
    expect(open.body.check.diagnostics).toContainEqual(expect.objectContaining({ severity: 'error', line: 1 }))
    const empty = await validate({ language: 'snakemake', entrypoint: 'Snakefile', files: [{ path: 'Snakefile', content: 'print("no rules")\n' }] })
    expect(empty.body.check.ok).toBe(false)
    const wir = await validate({ language: 'wir', entrypoint: 'w.json', files: [{ path: 'w.json', content: '{}' }] })
    expect(wir.body.check.diagnostics[0]).toMatchObject({ severity: 'warning' })
    expect((await validate({ language: 'cwl', entrypoint: 'missing.cwl', files: [{ path: 'a.cwl', content: '' }] })).status).toBe(400)
  })
})

describe('registry writes', () => {
  it('creates, versions and deletes', async () => {
    const { sim } = clockedSimulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const group = groupId(sim, 'Plant genomics')
    const created = await answer<{ workflow_id: string; version: string }>(sim, '/compute/workflows', { token, ...post({ group_id: group, name: 'Trim only', uwe_yaml: UWE }) })
    expect(created).toMatchObject({ status: 201, body: { version: '1' } })
    const id = created.body.workflow_id
    expect((await answer(sim, `/compute/workflows/${id}/versions`, { token, ...post({ upload: { entrypoint: 'main.nf', files: [{ path: 'main.nf', content: 'process A {}' }] } }) })).status).toBe(400)
    expect((await answer(sim, `/compute/workflows/${id}/versions`, { token, ...post({ uwe_yaml: UWE, message: 'Again' }) })).body).toMatchObject({ version: '2' })
    expect((await answer(sim, `/compute/workflows/${id}`, { token })).body).toMatchObject({ version_count: 2, latest_version: '2', can_write: true })
    expect((await answer(sim, `/compute/workflows/${id}/versions/2/check`, { token })).body).toEqual({ ok: true, diagnostics: [] })
    expect((await answer(sim, `/compute/workflows/${id}`, { token, method: 'DELETE' })).status).toBe(204)
    expect((await answer(sim, `/compute/workflows/${id}`, { token, method: 'DELETE' })).status).toBe(404)
  })

  it('refuses an unknown Git address and strangers', async () => {
    const { sim } = clockedSimulation()
    const group = groupId(sim, 'Plant genomics')
    const git = await answer<{ error: string }>(sim, '/compute/workflows', { token: tokenOf(sim, 'Lena Fischer'), ...post({ group_id: group, name: 'From Git', git: { url: 'https://example.org/flow.git' } }) })
    expect(git).toMatchObject({ status: 400, body: { error: 'Git repository was not found' } })
    const stranger = await answer(sim, '/compute/workflows', { token: tokenOf(sim, 'Tom Becker'), ...post({ group_id: group, name: 'Not mine', uwe_yaml: UWE }) })
    expect(stranger.status).toBe(403)
  })

  it('imports bucket objects', async () => {
    const { sim } = clockedSimulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const group = groupId(sim, 'Plant genomics')
    const bucket = sim.state.world.buckets.find((entry) => entry.groupId === group && entry.nodeSlug === 'n2')!
    sim.state.store.put(bucket, 'flows/Snakefile', new TextEncoder().encode('rule a:\n    shell: "echo"\n'), 'text/plain', 'test')
    const source = { group_id: group, name: 'From a bucket', objects: { bucket: bucket.name, prefix: 'flows/' } }
    expect((await answer(sim, '/compute/workflows', { token, node: 'n1', ...post(source) })).status).toBe(404)
    const created = await answer<{ workflow_id: string }>(sim, '/compute/workflows', { token, node: 'n2', ...post(source) })
    expect(created.status).toBe(201)
    expect((await answer(sim, `/compute/workflows/${created.body.workflow_id}`, { token })).body).toMatchObject({ language: 'snakemake' })
  })
})

describe('tool catalog', () => {
  it('lists, adds and suggests', async () => {
    const { sim } = clockedSimulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const group = groupId(sim, 'Plant genomics')
    const unchecked = await answer<{ items: Array<{ tool_id: string }> }>(sim, `/compute/tools?group_id=${group}&curation=unchecked`, { token })
    expect(unchecked.body.items.map((tool) => tool.tool_id)).toEqual(['plot-counts'])
    const definition = { id: 'cutadapt', version: '4.9', title: 'Cutadapt', inputs: [{ name: 'reads', kind: 'file' }], outputs: [] }
    expect((await answer(sim, '/compute/tools', { token, ...post({ group_id: group, definition }) })).status).toBe(201)
    expect((await answer(sim, '/compute/tools', { token, ...post({ group_id: group, definition }) })).status).toBe(409)
    expect((await answer(sim, '/compute/tools', { token, ...post({ group_id: group, definition: { id: 'x' } }) })).status).toBe(400)
    const next = await answer<{ suggestions: Array<{ tool: { tool_id: string }; fit: string }> }>(sim, '/compute/tools/suggest', { token, ...post({ group_id: group, direction: 'next', kind: 'file', formats: ['http://edamontology.org/format_1930'] }) })
    expect(next.body.suggestions[0]!.fit).toBe('fits')
    expect(next.body.suggestions.map((entry) => entry.tool.tool_id)).toContain('fastqc')
  })

  it('extracts from a version', async () => {
    const { sim } = clockedSimulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const group = groupId(sim, 'Plant genomics')
    const items = (await answer<{ items: WorkflowSummary[] }>(sim, `/compute/workflows?group_id=${group}&language=nextflow`, { token })).body.items
    const extracted = await answer<{ tools: Array<{ tool_id: string; group_id: string }> }>(sim, '/compute/tools/extract', { token, ...post({ group_id: group, save: true, source: { workflow: { workflow_id: items[0]!.workflow_id, version: '1' } } }) })
    expect(extracted.body.tools.map((tool) => tool.tool_id)).toEqual(['fastp', 'star_align', 'featurecounts'])
    expect((await answer(sim, '/compute/tools/star_align/versions/1', { token })).body).toMatchObject({ group_id: group, language: 'nextflow' })
  })
})

describe('the request body limit', () => {
  it('refuses a create and a check above 1 MiB with 413 before reading them, as the node does', async () => {
    const { sim } = clockedSimulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const files = [{ path: 'main.nf', content: 'workflow {}\n' }, { path: 'assets/big.txt', content: 'x'.repeat(1024 * 1024) }]
    const group = groupId(sim, 'Plant genomics')
    for (const [path, body] of [
      ['/compute/workflows', { group_id: group, name: 'Big', language: 'nextflow', upload: { files, entrypoint: 'main.nf' } }],
      ['/compute/workflows/validate', { group_id: group, language: 'nextflow', files, entrypoint: 'main.nf' }],
    ] as const) {
      const response = await call(sim, path, { token, ...post(body) })
      expect(response.status).toBe(413)
      expect(await response.text()).toBe('Failed to buffer the request body: length limit exceeded')
    }
    const small = await answer(sim, '/compute/workflows', { token, ...post({ group_id: group, name: 'Small', language: 'nextflow', upload: { files: files.slice(0, 1), entrypoint: 'main.nf' } }) })
    expect(small.status).toBe(201)
  })
})

describe('a new version into an existing workflow', () => {
  const HELLO = 'process HELLO {\n  script:\n  "echo hello"\n}\nworkflow {\n  HELLO()\n}\n'
  const workflowNamed = async (sim: ReturnType<typeof clockedSimulation>['sim'], token: string, name: string) =>
    (await answer<{ items: WorkflowSummary[] }>(sim, '/compute/workflows', { token })).body.items.find((item) => item.name === name)!

  it('adds the next version with its message for a writer, and refuses a reader with 403', async () => {
    const { sim } = clockedSimulation()
    const lena = tokenOf(sim, 'Lena Fischer')
    const counts = await workflowNamed(sim, lena, 'RNA-seq counts')
    const upload = { files: [{ path: 'main.nf', content: HELLO }], entrypoint: 'main.nf' }
    const added = await answer<{ version: string }>(sim, `/compute/workflows/${counts.workflow_id}/versions`, { token: lena, ...post({ upload, message: 'Imported from release 1.2.0' }) })
    expect(added.status).toBe(201)
    expect(added.body.version).toBe(String(Number(counts.latest_version) + 1))
    const versions = (await answer<{ items: Array<{ version: string; message: string | null }> }>(sim, `/compute/workflows/${counts.workflow_id}/versions`, { token: lena })).body.items
    expect(versions.at(-1)).toMatchObject({ version: added.body.version, message: 'Imported from release 1.2.0' })

    const tom = tokenOf(sim, 'Tom Becker')
    const shared = await workflowNamed(sim, tom, 'Read quality')
    expect((await answer(sim, `/compute/workflows/${shared.workflow_id}/versions`, { token: tom, ...post({ upload }) })).status).toBe(403)
  })

  it('refuses a version above the request body limit with 413', async () => {
    const { sim } = clockedSimulation()
    const lena = tokenOf(sim, 'Lena Fischer')
    const counts = await workflowNamed(sim, lena, 'RNA-seq counts')
    const big = { files: [{ path: 'main.nf', content: HELLO }, { path: 'big.txt', content: 'x'.repeat(1024 * 1024) }], entrypoint: 'main.nf' }
    expect((await call(sim, `/compute/workflows/${counts.workflow_id}/versions`, { token: lena, ...post({ upload: big }) })).status).toBe(413)
  })
})

describe('EDAM formats', () => {
  it('pages the terms by id with their parents, for signed-in callers only', async () => {
    const { sim } = clockedSimulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const first = await answer<{ items: Array<{ id: string; parents: string[] }>; next_cursor: string | null; total: number }>(sim, '/compute/edam/formats?limit=2', { token })
    expect(first.body.items).toHaveLength(2)
    const rest = await answer<{ items: Array<{ id: string }> }>(sim, `/compute/edam/formats?limit=500&cursor=${first.body.next_cursor}`, { token })
    expect(rest.body.items.length + 2).toBe(first.body.total)
    const html = await answer<{ items: Array<{ id: string; label: string }> }>(sim, '/compute/edam/formats?q=html', { token })
    expect(html.body.items.map((term) => term.label)).toEqual(['HTML'])
    expect((await call(sim, '/compute/edam/formats')).status).toBe(401)
  })
})
