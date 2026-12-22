import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, element, moduleDefault, mountApp } from '@/test/clientRender'
import * as Quota from '@/lib/quota'
import * as Utils from '@/lib/utils'
import type { GroupStatistics } from '@/lib/api'

const QuotaBarStub = defineComponent({
  props: { used: Number, quota: Number },
  setup: (props) => () => h('meter', { 'data-used': String(props.used), 'data-quota': String(props.quota) }),
})
const DetailListStub = defineComponent({
  props: { items: { type: Array, required: true } },
  setup: (props) => () =>
    h('dl', (props.items as { label: string; value: string }[]).map((item) => h('div', { 'data-label': item.label }, item.value))),
})

const Grid = compileClientComponent(new URL('./GroupStatsGrid.vue', import.meta.url), {
  vue: VueRuntime,
  '@/lib/quota': Quota,
  '@/lib/utils': Utils,
  '@/components/ui/DetailList.vue': moduleDefault(DetailListStub),
  '@/components/ui/QuotaBar.vue': moduleDefault(QuotaBarStub),
})

const STATS: GroupStatistics = {
  group_id: 'g1',
  display_name: 'Genomics lab',
  members: 3,
  admins: 1,
  buckets: 2,
  objects: 10,
  logical_bytes: 60,
  referenced_bytes: 0,
  running_jobs: 0,
}

describe('group statistics grid', () => {
  it('fills the quota bar with what the quota charges and keeps the stored total logical', async () => {
    const quota = { quota_bytes: 100, ceiling_bytes: 110, warn_threshold_percent: 80, warning: true, used_bytes: 95 }
    const { root } = await mountApp(Grid, { props: { stats: { ...STATS, quota } } })

    expect(element(root, (node) => node.tag === 'meter').props['data-used']).toBe('95')
    expect(content(element(root, (node) => node.props['data-label'] === 'Stored'))).toBe('60 B')
  })

  it('leaves out what the group page shows in its cards', async () => {
    const { root } = await mountApp(Grid, { props: { stats: STATS, activity: true } })
    expect(content(root)).toContain('Not reported')
    for (const label of ['Admins', 'Members', 'Buckets', 'Files', 'Stored', 'Referenced']) {
      expect(() => element(root, (node) => node.props['data-label'] === label)).toThrow()
    }
  })

  it('falls back to the stored bytes on a node without used_bytes', async () => {
    const quota = { quota_bytes: 100, ceiling_bytes: 110, warn_threshold_percent: 80, warning: false }
    const { root } = await mountApp(Grid, { props: { stats: { ...STATS, quota } } })

    expect(element(root, (node) => node.tag === 'meter').props['data-used']).toBe('60')
  })
})
