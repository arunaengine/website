import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'
import { portalPath, THING_KINDS, thingAt, thingRef, thingRoute } from './thingLinks'
import { countOf } from './thingLooks'

vi.mock('@/views/AppLayout.vue', () => ({ default: { render: () => null } }))
vi.mock('@/views/DesktopLayout.vue', () => ({ default: { render: () => null } }))

const RUN = '01KD5N3V9M7Q2T4X6Z8B0C1D2E'
const IDS: Record<string, string> = { file: 'reads/raw/S1 a.fastq', folder: 'reads/raw/2026', notebook: 'reads/analysis/qc.ipynb', run: RUN, job: RUN, person: `${RUN}@realm` }

describe('pages of things', () => {
  it('leads every kind to a page of the portal and back from its address', async () => {
    const { portalRoutes } = await import('@/router/routes')
    const router = createRouter({ history: createMemoryHistory(), routes: portalRoutes() })
    for (const kind of THING_KINDS) {
      const id = IDS[kind] ?? 'some-id'
      const address = router.resolve(thingRoute(kind, id)!)
      expect(address.name, kind).not.toMatch(/not-found/)
      expect(thingAt(address.fullPath), address.fullPath).toEqual({ kind, id })
    }
  })

  it('knows the addresses models take from tool answers', () => {
    expect(thingAt(`/app/runs/${RUN}`)).toEqual({ kind: 'run', id: RUN })
    expect(thingAt(`/app/compute/jobs/${RUN}`)).toEqual({ kind: 'job', id: RUN })
    expect(thingAt('/app/buckets/reads?prefix=raw')).toEqual({ kind: 'folder', id: 'reads/raw' })
    expect(['/app/datasets/new', '/app/buckets', '/app/compute?tab=monitor', '/app/compute/new', '/app/groups/%E0%A4%A', '/app/datasets/x/edit'].map((href) => thingAt(href)?.kind ?? null))
      .toEqual([null, null, null, null, 'group', null])
  })

  it('takes nothing but a path of this portal as its own', () => {
    expect(['/app', '/app/datasets/x', '/app?x=1'].map(portalPath)).toEqual(['/app', '/app/datasets/x', '/app?x=1'])
    expect(['//evil.example/app/datasets/x', 'https://evil.example/app/x', '/apps/x', 'javascript:alert(1)', '/app\\evil', 'app/x', '/__sim'].map(portalPath)).toEqual(Array(7).fill(null))
    expect(thingAt('//evil.example/app/datasets/x')).toBeNull()
  })

  it('takes other words of models for the same kinds and refuses what has no page', () => {
    expect(thingRef({ kind: 'Object', id: 'reads/a.txt' })).toEqual({ kind: 'file', id: 'reads/a.txt' })
    expect(thingRef({ kind: 'user', id: 'x' })).toEqual({ kind: 'person', id: 'x' })
    expect([{ kind: 'file', id: 'no-bucket' }, { kind: 'constructor', id: 'x' }, { kind: 'secret', id: 'x' }, { kind: 'folder', id: 'reads/' }].map(thingRef)).toEqual([null, null, null, null])
  })

  it('counts things by their own word', () => {
    expect([countOf(['run', 'run']), countOf(['person', 'person']), countOf(['dataset']), countOf(['dataset', 'bucket']), countOf(['run', 'job', 'run'])]).toEqual(['2 runs', '2 people', '1 dataset', '2 entries', '3 runs'])
  })
})
