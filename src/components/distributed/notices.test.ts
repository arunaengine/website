import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { describe, expect, it } from 'vitest'
import type { DistributedRange } from '@/lib/distribution'
import DegradedNotice from './DegradedNotice.vue'
import GlobalId from './GlobalId.vue'
import PermissionNotice from './PermissionNotice.vue'

const render = (component: object, props: Record<string, unknown>) =>
  renderToString(createSSRApp({ render: () => h(component, props) }))

describe('distributed notices', () => {
  it('names the glob and the reason for a grant that misses nodes', async () => {
    const glob = '/realm/g/group/data/*/bakrep/**'
    const markup = await render(PermissionNotice, { holder: 'Genome Lab', missing: ['node-3', 'node-5'], glob })
    expect(markup).toContain('/data/*/bakrep/**')
    expect(markup).toContain('node-3, node-5')
    expect(markup).toContain('fails when you have no permission on B')
  })

  it('names the unreachable node and the copies of degraded ranges, never a range id', async () => {
    const ranges: DistributedRange[] = [
      { id: 'r-017', lower: 'a/', upper: 'b/', coordinator: 'node-3', epoch: 1, replicas: ['node-1'], degraded: true, degradedSince: '2026-10-23T08:12:00Z' },
    ]
    const markup = await render(DegradedNotice, { ranges })
    expect(markup).not.toContain('r-017')
    expect(markup).toContain('Writes are paused: node-3 is unreachable')
    expect(markup).toContain('Since 2026-10-23 08:12 UTC')
    expect(markup).toContain('copies on node-1')
  })
})

describe('global id', () => {
  it('shows the short form and the URL of the id the node sent', async () => {
    const markup = await render(GlobalId, { globalUrl: 'https://w3id.org/aruna/data/k3V9xQ2m/01K8Y2B6D8' })

    expect(markup).toContain('/k3V9xQ2m/01K8Y2B6D8')
    expect(markup).toContain('https://w3id.org/aruna/data/k3V9xQ2m/01K8Y2B6D8')
    expect(markup).not.toContain('By content')
  })
})
