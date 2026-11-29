// Checks the Git and bucket sources and the stored files of a version as the node at origin/main answers them.
import { describe, expect, it } from 'vitest'
import { answer, clockedSimulation, groupId, post, tokenOf } from './testing'

interface Files { workflow_id: string; version: string; entrypoint: string; files: Array<{ path: string; content: string; encoding: string; executable: boolean; size_bytes: number }> }

function world() {
  const { sim } = clockedSimulation()
  return { sim, lena: tokenOf(sim, 'Lena Fischer'), plant: groupId(sim, 'Plant genomics') }
}

describe('a Git source the node fetches', () => {
  it('checks, imports and versions a public repository, and pins the commit it read', async () => {
    const { sim, lena, plant } = world()
    const git = { url: 'https://github.com/lab/count-reads' }
    const checked = await answer<{ check: { ok: boolean } }>(sim, '/compute/workflows/validate', { token: lena, ...post({ language: 'nextflow', group_id: plant, git }) })
    expect(checked).toMatchObject({ status: 200, body: { check: { ok: true } } })
    const created = await answer<{ workflow_id: string; version: string; commit: string }>(sim, '/compute/workflows', { token: lena, ...post({ group_id: plant, name: 'Count reads', git }) })
    expect(created.status).toBe(201)
    expect(created.body.commit).toMatch(/^[0-9a-f]{40}$/)
    const next = await answer<{ version: string; commit: string }>(sim, `/compute/workflows/${created.body.workflow_id}/versions`, { token: lena, ...post({ git: { ...git, revision: 'v2' }, message: 'v2' }) })
    expect(next.body).toMatchObject({ version: '2' })
    expect(next.body.commit).not.toBe(created.body.commit)
  })

  it('refuses as the egress Git fetch does', async () => {
    const { sim, lena, plant } = world()
    const refusal = async (url: string, extra = {}) => answer<{ error: string }>(sim, '/compute/workflows/validate', { token: lena, ...post({ language: 'nextflow', group_id: plant, git: { url, ...extra } }) })
    expect(await refusal('https://github.com/lab/unknown')).toMatchObject({ status: 400, body: { error: 'Git repository was not found' } })
    expect(await refusal('https://github.com/lab/private')).toMatchObject({ status: 400, body: { error: 'Git repository requires authentication' } })
    expect(await refusal('https://git.lab.internal/flows/x')).toMatchObject({ status: 400, body: { error: 'host `git.lab.internal` resolved to no allowed address' } })
    expect(await refusal('https://git.unreachable.example.org/x')).toMatchObject({ status: 503 })
    expect((await refusal('https://github.com/lab/huge')).body.error).toMatch(/above the limit of 67108864$/)
    expect(await refusal('http://github.com/lab/count-reads')).toMatchObject({ status: 400, body: { error: 'the Git URL must be an https address without credentials' } })
    expect(await refusal('https://github.com/lab/count-reads', { entrypoint: 'other.nf' })).toMatchObject({ status: 400, body: { error: 'the entry file other.nf is not among the files' } })
  })

  it('refuses an import to a member who may only read', async () => {
    const { sim, plant } = world()
    const paul = tokenOf(sim, 'Paul Schneider')
    expect((await answer(sim, '/compute/workflows', { token: paul, ...post({ group_id: plant, name: 'Count reads', git: { url: 'https://github.com/lab/count-reads' } }) })).status).toBe(403)
  })
})

describe('a bucket source the node reads', () => {
  it('checks the objects on the node that holds the bucket and refuses another node id', async () => {
    const { sim, lena, plant } = world()
    const bucket = sim.state.world.buckets.find((entry) => entry.groupId === plant && entry.nodeSlug === 'n2')!
    sim.state.store.put(bucket, 'flows/Snakefile', new TextEncoder().encode('rule a:\n    shell: "echo"\n'), 'text/plain', 'test')
    const holder = sim.state.world.nodes.find((node) => node.slug === 'n2')!.id
    const objects = { bucket: bucket.name, prefix: 'flows/', node_id: holder }
    const checked = await answer<{ check: { ok: boolean } }>(sim, '/compute/workflows/validate', { token: lena, node: 'n2', ...post({ language: 'snakemake', group_id: plant, objects }) })
    expect(checked.status).toBe(200)
    sim.state.store.put(bucket, 'flows/README.md', new TextEncoder().encode('# Flows\n'), 'text/plain', 'test')
    const found = await answer<{ workflow_id: string }>(sim, '/compute/workflows', { token: lena, node: 'n2', ...post({ group_id: plant, name: 'From a bucket', objects }) })
    expect(found.status).toBe(201)
    expect((await answer<{ entrypoint: string }>(sim, `/compute/workflows/${found.body.workflow_id}/versions/1`, { token: lena })).body.entrypoint).toBe('Snakefile')
    const elsewhere = await answer(sim, '/compute/workflows/validate', { token: lena, node: 'n1', ...post({ language: 'snakemake', group_id: plant, objects }) })
    expect(elsewhere).toMatchObject({ status: 400, body: { error: 'the bucket is read on the node that holds it; send the import there' } })
    const whole = await answer<{ error: string }>(sim, '/compute/workflows', { token: lena, node: 'n2', ...post({ group_id: plant, name: 'Whole bucket', objects: { bucket: bucket.name } }) })
    expect(whole).toMatchObject({ status: 400 })
    expect(whole.body.error).toMatch(/^the (workflow files exceed the limit of 67108864 bytes|bucket source exceeds the limit of 1024 files)$/)
  })
})

describe('the stored files of a version', () => {
  it('lists the files by path with the entry file, and returns bytes as base64', async () => {
    const { sim, lena, plant } = world()
    const created = await answer<{ workflow_id: string }>(sim, '/compute/workflows', { token: lena, ...post({ group_id: plant, name: 'Count reads', git: { url: 'https://github.com/lab/count-reads' } }) })
    const id = created.body.workflow_id
    const all = await answer<Files>(sim, `/compute/workflows/${id}/versions/1/files`, { token: lena })
    expect(all.body.entrypoint).toBe('main.nf')
    expect(all.body.files.map((file) => file.path)).toEqual(['README.md', 'docs/logo.png', 'main.nf', 'nextflow.config'])
    expect(all.body.files[1]).toMatchObject({ encoding: 'base64', size_bytes: 6, executable: false })
    expect(all.body.files[2]).toMatchObject({ encoding: 'utf8', size_bytes: all.body.files[2]!.content.length })
    const one = await answer<Files>(sim, `/compute/workflows/${id}/versions/1/files?path=nextflow.config`, { token: lena })
    expect(one.body.files).toEqual([{ path: 'nextflow.config', content: 'process.cpus = 2\n', encoding: 'utf8', executable: false, size_bytes: 17 }])
    expect((await answer(sim, `/compute/workflows/${id}/versions/1/files?path=missing.nf`, { token: lena })).status).toBe(404)
    expect((await answer(sim, `/compute/workflows/${id}/versions/1/files?path=../x`, { token: lena })).status).toBe(400)
    expect((await answer(sim, `/compute/workflows/${id}/versions/1/files`, { token: tokenOf(sim, 'Tom Becker') })).status).toBe(404)
  })
})
