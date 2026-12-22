import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Api from '@/lib/api'
import * as PlacementPolicies from '@/lib/placementPolicies'
import type { CoverageCountResponse } from '@/lib/placementPolicies'
import * as Utils from '@/lib/utils'
import { compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'

const getCoverageCount = vi.fn()
const startCoverageCount = vi.fn()
const Slot = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const Labelled = defineComponent({
  props: { label: String, value: String },
  setup: (props) => () => h('div', `${props.label} ${props.value}`),
})

const Section = compileClientComponent(new URL('./BucketComplianceSection.vue', import.meta.url), {
  '@/components/ui/Progress.vue': moduleDefault({ render: () => null }),
  '@/components/storage/SettingRow.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('div', [props.label, slots.hint?.(), slots.default?.(), slots.action?.()]) })),
  '@/components/ui/ListPager.vue': moduleDefault({ render: () => null }),
  '@/composables/usePagedList': await import('@/composables/usePagedList'),
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => h('i')) }),
  '@/components/ui/Badge.vue': moduleDefault(Slot),
  '@/components/ui/Button.vue': moduleDefault(Slot),
  '@/components/ui/DocsLink.vue': moduleDefault(Slot),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Slot),
  '@/components/ui/Notice.vue': moduleDefault(Slot),
  '@/components/ui/RefusalNote.vue': moduleDefault(Slot),
  '@/components/ui/Skeleton.vue': moduleDefault(Slot),
  '@/components/ui/Spinner.vue': moduleDefault(Slot),
  '@/components/ui/StatCard.vue': moduleDefault(Labelled),
  '@/composables/usePlacementPolicies': {
    usePlacementPolicies: () => ({ getCoverageCount, startCoverageCount, runBucketPlacement: vi.fn() }),
  },
  '@/lib/api': Api,
  '@/lib/placementPolicies': PlacementPolicies,
  '@/lib/utils': Utils,
})

function counted(extra: Partial<CoverageCountResponse> = {}): CoverageCountResponse {
  return {
    bucket: 'bakrep', status: 'finished', observed: 45_000_000, deleted: 2, gaps: 8, registered: 0, quarantined: 0,
    absent: 0, reference_only: 44_999_998, started_at_ms: 1, finished_at_ms: 2, rules_changed: false, ...extra,
  }
}

async function text(nodeId: string | null = null) {
  const mounted = await mountApp(
    defineComponent(() => () => h(Section, { bucket: 'bakrep', canApply: true, blockedReason: null, nodeId })),
  )
  await flush()
  return content(mounted.root)
}

describe('bucket compliance section', () => {
  beforeEach(() => {
    getCoverageCount.mockReset()
    startCoverageCount.mockReset()
  })

  it('shows the saved count of the whole bucket', async () => {
    getCoverageCount.mockResolvedValue(counted())
    const shown = await text('node-2')
    expect(getCoverageCount).toHaveBeenLastCalledWith('bakrep', 'node-2')
    expect(startCoverageCount).not.toHaveBeenCalled()
    expect(shown).toContain('Files with rules')
    expect(shown).toContain(`${Utils.formatNumber(44_999_990)} of ${Utils.formatNumber(45_000_000)}`)
    expect(shown).not.toContain('Held back here')
    expect(shown).toContain('Recount')
  })

  it('starts the first count of a bucket never counted and shows it running', async () => {
    getCoverageCount.mockResolvedValue(counted({ status: 'missing', observed: 0, finished_at_ms: undefined }))
    startCoverageCount.mockResolvedValue(counted({ status: 'counting', observed: 512, finished_at_ms: undefined }))
    const shown = await text()
    expect(startCoverageCount).toHaveBeenCalledOnce()
    expect(shown).toContain('Counting (partial)')
    expect(shown).toContain('of 512')
    expect(shown).not.toContain('Recount')
  })

  it('says when the rules changed and a node did not answer', async () => {
    getCoverageCount.mockResolvedValue(counted({ rules_changed: true, unreached: ['node-3'] }))
    const shown = await text()
    expect(shown).toContain('Rules changed since count')
    expect(shown).toContain('A node that writes part of this bucket did not answer')
  })
})
