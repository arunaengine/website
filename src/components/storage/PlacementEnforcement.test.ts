import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, moduleDefault, mountApp } from '@/test/clientRender'
import * as Placement from '@/lib/placementPolicies'
import * as Utils from '@/lib/utils'

const getPlacementDiagnostics = vi.fn()
const resolvePlacementQuarantine = vi.fn()

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const DialogStub = defineComponent({ props: { open: Boolean }, setup: (props, { slots }) => () => (props.open ? h('div', { role: 'dialog' }, slots.default?.()) : null) })
const titled = (tag: string) => defineComponent({ props: { title: String, label: String, value: String, message: String }, setup: (props, { slots }) => () => h(tag, [props.title ?? props.label, props.value, props.message, slots.default?.(), slots.actions?.()].filter(Boolean)) })

const PlacementEnforcement = compileClientComponent(new URL('./PlacementEnforcement.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Badge.vue': moduleDefault(Passthrough),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogClose.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogFooter.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/DocsLink.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(titled('p')),
  '@/components/ui/ErrorPanel.vue': moduleDefault(titled('p')),
  '@/components/ui/RefreshButton.vue': moduleDefault(Empty),
  '@/components/ui/RefusalNote.vue': moduleDefault(titled('p')),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/StatCard.vue': moduleDefault(titled('span')),
  '@/components/ui/SectionHeading.vue': moduleDefault(titled('header')),
  '@/composables/usePlacementPolicies': { usePlacementPolicies: () => ({ getPlacementDiagnostics, resolvePlacementQuarantine }) },
  '@/composables/useRefresh': { useRefresh: (run: () => Promise<void>) => ({ busy: VueRuntime.ref(false), refresh: run }) },
  '@/lib/placementPolicies': Placement,
  '@/lib/utils': Utils,
})

const HELD = { bucket: 'reef', key: 'raw/a.fastq', version_id: 'v-0001', state: 'quarantined' }
const diagnostics = (violations: unknown[], extra: Record<string, unknown> = {}) => ({
  subject_location: 'eu-de', serving_blocked: violations.length > 0, policy_draining: false,
  observed: 1200, registered: 900, quarantined: violations.length, unresolved_departed: 0, violations, ...extra,
})

beforeEach(() => {
  vi.clearAllMocks()
  getPlacementDiagnostics.mockResolvedValue(diagnostics([HELD]))
})

describe('placement enforcement on this node', () => {
  it('reads nothing until ready, then shows the counts and the copies held back', async () => {
    const { root, app } = await mountApp(PlacementEnforcement, { props: { ready: false } })
    expect(getPlacementDiagnostics).not.toHaveBeenCalled()
    app.unmount()

    const shown = await mountApp(PlacementEnforcement, { props: { ready: true } })
    expect(getPlacementDiagnostics).toHaveBeenCalledWith({ cursor: undefined, limit: 128 })
    const text = content(shown.root)
    expect(text).toContain('location eu-de')
    expect(text).toContain('governed data is not served')
    expect(text).toContain('Copies looked at1,200')
    expect(text).toContain('raw/a.fastq')
    expect(text).toContain('no longer fits its rules')
    expect(content(root)).toBe('')
    shown.app.unmount()
  })

  it('releases one exact version only after the confirm, then reads again', async () => {
    resolvePlacementQuarantine.mockResolvedValue({ released: true, scanned: 1, restored: 1, quarantined: 0, cleared: true })
    const { root, app } = await mountApp(PlacementEnforcement, { props: { ready: true } })
    await click(button(root, 'Release'))
    expect(resolvePlacementQuarantine).not.toHaveBeenCalled()
    expect(content(root)).toContain('Release this copy?')
    getPlacementDiagnostics.mockResolvedValue(diagnostics([]))
    await click(button(root, 'Release this version'))
    expect(resolvePlacementQuarantine).toHaveBeenCalledWith({ action: 'release', bucket: 'reef', key: 'raw/a.fastq', version_id: 'v-0001' })
    const text = content(root)
    expect(text).not.toContain('Release this copy?')
    expect(text).toContain('Released the copy.')
    expect(text).toContain('This node serves governed data again.')
    expect(text).toContain('This node holds no copy back right now.')
    app.unmount()
  })

  it('keeps the confirm open with the refusal when a release fails', async () => {
    resolvePlacementQuarantine.mockRejectedValue(new Error('The node refused the release.'))
    const { root, app } = await mountApp(PlacementEnforcement, { props: { ready: true } })
    await click(button(root, 'Release'))
    await click(button(root, 'Release this version'))
    const text = content(root)
    expect(text).toContain('Release this copy?')
    expect(text).toContain('The node refused the release.')
    app.unmount()
  })

  it('checks every copy again and pages with the cursor', async () => {
    getPlacementDiagnostics.mockResolvedValueOnce(diagnostics([HELD], { cursor: 'c2' }))
    resolvePlacementQuarantine.mockResolvedValue({ scanned: 3, restored: 0, quarantined: 1, cleared: false })
    const { root, app } = await mountApp(PlacementEnforcement, { props: { ready: true } })
    await click(button(root, 'Next page'))
    expect(getPlacementDiagnostics).toHaveBeenLastCalledWith({ cursor: 'c2', limit: 128 })
    await click(button(root, 'Check every copy again'))
    expect(resolvePlacementQuarantine).toHaveBeenCalledWith({ action: 'revalidate' })
    expect(content(root)).toContain('Looked at 3, restored 0, held back 1.')
    expect(content(root)).toContain('This node keeps holding data back.')
    app.unmount()
  })

  it('shows a failed read instead of empty counts', async () => {
    getPlacementDiagnostics.mockRejectedValue(new Error('diagnostics unavailable'))
    const { root, app } = await mountApp(PlacementEnforcement, { props: { ready: true } })
    expect(content(root)).toContain('diagnostics unavailable')
    expect(content(root)).not.toContain('Copies looked at')
    app.unmount()
  })
})
