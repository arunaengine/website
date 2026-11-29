// Checks share links through `handle`: the seeded links, a visit signed out, tickets, uploads and access.
import { describe, expect, it } from 'vitest'
import { body, simulation, tokenOf } from '../datasets/testing'

type Sim = ReturnType<typeof simulation>
const ORIGIN = 'http://127.0.0.1:5173'

function onNode(sim: Sim, slug: string, path: string, init: RequestInit & { token?: string; share?: string } = {}) {
  const headers = new Headers(init.headers)
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`)
  if (init.share) headers.set('Authorization', `Share ${init.share}`)
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json')
  const base = slug === 'n1' ? `${ORIGIN}/api/v1` : `${ORIGIN}/__sim/nodes/${slug}/api/v1`
  return sim.handle(new Request(`${base}${path}`, { ...init, headers }))
}

async function ownLinks(sim: Sim, name: string) {
  const token = tokenOf(sim, name)
  const all = []
  for (const slug of ['n1', 'n2', 'n3']) {
    for (const share of (await body(onNode(sim, slug, '/shares', { token }))).shares) all.push({ slug, ...share })
  }
  return all
}

describe('owner links', () => {
  it('seeds an open, an expired and an upload link', async () => {
    const sim = simulation()
    const links = await ownLinks(sim, 'Lena Fischer')
    expect(links.map((link) => [link.label, link.status])).toEqual([['Field partners', 'active'], ['Review copy', 'expired'], ['Partner uploads', 'active']])
    const inbox = links.find((link) => link.label === 'Partner uploads')!
    expect(inbox).toMatchObject({ password: true, uploads: 2, mode: 'read_upload' })
    expect(await ownLinks(simulation(), 'Lena Fischer')).toEqual(links)
    expect(await ownLinks(sim, 'Maria Keller')).toEqual([])
  })

  it('keeps a new link until a reset and hides it from others', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const bucket = sim.state.world.buckets.find((entry) => entry.name.startsWith('plant-genomics-') && entry.nodeSlug === 'n1')!
    const created = await onNode(sim, 'n1', '/shares', { token, method: 'POST', body: JSON.stringify({ target: { kind: 'bucket', bucket: bucket.name }, mode: 'read' }) })
    expect(created.status).toBe(201)
    const { share, token: link } = await created.json()
    expect(link.startsWith(`${share.id}.`)).toBe(true)
    expect((await onNode(sim, 'n1', `/shares/${share.id}`, { token: tokenOf(sim, 'Tom Becker') })).status).toBe(404)
    expect((await onNode(sim, 'n2', '/shares', { token, method: 'POST', body: JSON.stringify({ target: { kind: 'bucket', bucket: bucket.name }, mode: 'read' }) })).status).toBe(404)
    expect((await onNode(sim, 'n1', '/shares', { token: tokenOf(sim, 'Tom Becker'), method: 'POST', body: JSON.stringify({ target: { kind: 'bucket', bucket: bucket.name }, mode: 'read' }) })).status).toBe(403)
    expect((await onNode(sim, 'n1', '/shares', { token, method: 'POST', body: JSON.stringify({ target: { kind: 'object', bucket: bucket.name, key: 'a.txt' }, mode: 'upload' }) })).status).toBe(400)
    sim.state.reset()
    expect((await onNode(sim, 'n1', `/shares/${share.id}`, { token })).status).toBe(404)
  })
})

describe('visitor', () => {
  async function linkOf(sim: Sim, label: string) {
    const found = (await ownLinks(sim, 'Lena Fischer')).find((link) => link.label === label)!
    const details = await body(onNode(sim, found.slug, `/shares/${found.id}`, { token: tokenOf(sim, 'Lena Fischer') }))
    return { slug: found.slug as string, id: found.id as string, token: details.token as string }
  }

  it('lists and downloads a folder once per ticket', async () => {
    const sim = simulation()
    const link = await linkOf(sim, 'Field partners')
    const opened = await body(onNode(sim, link.slug, '/shares/open', { share: link.token, method: 'POST', body: '{}' }))
    expect(opened.share).toMatchObject({ kind: 'folder', mode: 'read' })
    const visit = opened.visit_token
    const listed = await body(onNode(sim, link.slug, '/shares/visit/files', { share: visit }))
    const file = listed.files[0] ?? (await body(onNode(sim, link.slug, `/shares/visit/files?prefix=${encodeURIComponent(listed.folders[0])}`, { share: visit }))).files[0]
    const ticket = await body(onNode(sim, link.slug, '/shares/visit/tickets', { share: visit, method: 'POST', body: JSON.stringify({ name: file.name }) }))
    const path = ticket.path.replace('/api/v1', '')
    const downloaded = await onNode(sim, link.slug, path)
    expect(downloaded.status).toBe(200)
    expect((await downloaded.arrayBuffer()).byteLength).toBe(file.size)
    expect((await onNode(sim, link.slug, path)).status).toBe(404)
    expect((await onNode(sim, link.slug, '/shares/visit/files', { share: link.token })).status).toBe(404)
    const log = await body(onNode(sim, link.slug, `/shares/${link.id}/log`, { token: tokenOf(sim, 'Lena Fischer') }))
    expect(log.entries.at(-1)).toMatchObject({ action: 'download', key: expect.any(String) })
  })

  it('needs the password and takes uploads', async () => {
    const sim = simulation()
    const link = await linkOf(sim, 'Partner uploads')
    const open = (password?: string) => onNode(sim, link.slug, '/shares/open', { share: link.token, method: 'POST', body: JSON.stringify(password === undefined ? {} : { password }) })
    expect((await body(open())).code).toBe('password_required')
    expect((await body(open('not it'))).code).toBe('wrong_password')
    const visit = (await body(open('example-password'))).visit_token
    const sent = await onNode(sim, link.slug, '/shares/visit/uploads?name=site-a-counts.csv', { share: visit, method: 'PUT', body: new TextEncoder().encode('plot,count\n'), headers: { 'Content-Type': 'text/csv' } })
    expect(sent.status).toBe(201)
    expect(await sent.json()).toEqual({ name: 'site-a-counts (1).csv', size: 11 })
    const info = await body(onNode(sim, link.slug, `/shares/${link.id}`, { token: tokenOf(sim, 'Lena Fischer') }))
    expect(info.share.uploads).toBe(3)
  })

  it('refuses ended links alike', async () => {
    const sim = simulation()
    const link = await linkOf(sim, 'Review copy')
    const ended = await body(onNode(sim, link.slug, '/shares/open', { share: link.token, method: 'POST', body: '{}' }))
    expect(ended.code).toBe('share_unavailable')
    expect((await body(onNode(sim, 'n1', '/shares/open', { share: 'nonsense', method: 'POST', body: '{}' }))).code).toBe('share_unavailable')
    const open = await linkOf(sim, 'Field partners')
    await onNode(sim, open.slug, `/shares/${open.id}`, { token: tokenOf(sim, 'Lena Fischer'), method: 'DELETE' })
    expect((await body(onNode(sim, open.slug, '/shares/open', { share: open.token, method: 'POST', body: '{}' }))).code).toBe('share_unavailable')
  })

  it('shows a shared dataset with its parts on the node', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Jonas Weber')
    const links = await ownLinks(sim, 'Jonas Weber')
    const found = links.find((link) => link.target.kind === 'dataset')!
    const details = await body(onNode(sim, found.slug, `/shares/${found.id}`, { token }))
    const visit = (await body(onNode(sim, found.slug, '/shares/open', { share: details.token, method: 'POST', body: '{}' }))).visit_token
    const dataset = await body(onNode(sim, found.slug, '/shares/visit/dataset', { share: visit }))
    expect(dataset.dataset_id).toBe(found.target.dataset_id)
    expect(dataset.files.length).toBeGreaterThan(0)
    const file = dataset.files.find((entry: { kind: string }) => entry.kind === 'file')
    if (file) expect((await onNode(sim, found.slug, '/shares/visit/dataset/tickets', { share: visit, method: 'POST', body: JSON.stringify({ entity_id: file.entity_id }) })).status).toBe(200)
  })
})
