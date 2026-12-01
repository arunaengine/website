import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Utils from '@/lib/utils'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode, type Mounted } from '@/test/clientRender'

// The audit trail dialog of a job: records read page by page in the scope a person picks.
const getJobAudit = vi.fn()
const Empty = defineComponent(() => () => null)
const Pass = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const Dialog = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', [slots.header?.(), slots.default?.(), slots.footer?.()]) : null),
})
const JobAuditTrail = compileClientComponent(new URL('./JobAuditTrail.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Pass),
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })),
  '@/components/ui/DetailDialog.vue': moduleDefault(Dialog),
  '@/components/ui/DialogClose.vue': moduleDefault(Pass),
  '@/components/ui/DialogDescription.vue': moduleDefault(Pass),
  '@/components/ui/DialogFooter.vue': moduleDefault(Pass),
  '@/components/ui/DialogHeader.vue': moduleDefault(Pass),
  '@/components/ui/DialogTitle.vue': moduleDefault(Pass),
  '@/components/ui/ErrorPanel.vue': moduleDefault(defineComponent({ props: { message: String }, setup: (props) => () => h('div', props.message) })),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/useJobs': { useJobs: () => ({ getJobAudit }) },
  '@/lib/jobs': {},
  '@/lib/utils': Utils,
})

const spec = (digest: string, at: number) => ({ kind: 'spec', digest, request_digest: 'r1', conflicting_family: false, at_ms: at, job_id: 'job-1', spec_digest: 's1' })
const cancel = (digest: string, at: number) => ({ ...spec(digest, at), kind: 'cancel' })
const conflict = (digest: string) => ({ kind: 'spec', digest, retained: `${digest}-kept`, observed_at_ms: 0 })
const page = (records: unknown[], extra: Record<string, unknown> = {}) => ({
  request_digest: 'r1', scope: 'family', records, conflicts: [], projection_digest: 'p1', partial: false, ...extra,
})
// The digest of each record row, in the order shown.
const shown = (root: HostNode) => nodes(root)
  .filter((node) => node.tag === 'span' && content(node).startsWith('record '))
  .map((node) => content(node).slice('record '.length))
const deferred = <T>() => {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

let mounted: Mounted | null = null
async function open(): Promise<HostNode> {
  mounted = await mountApp(JobAuditTrail, { props: { jobId: 'job-1', open: true } })
  await flush()
  return mounted.root
}

afterEach(() => {
  mounted?.app.unmount()
  mounted = null
  getJobAudit.mockReset()
})

describe('job audit trail', () => {
  it('reads the next page with its cursor and shows every record by event time', async () => {
    getJobAudit
      .mockResolvedValueOnce(page([cancel('d3', 3000), spec('d1', 1000)], { next_cursor: 'k1', conflicts: [conflict('x1')] }))
      .mockResolvedValueOnce(page([spec('d2', 2000)], { conflicts: [conflict('x2')] }))
    const root = await open()

    expect(getJobAudit.mock.calls[0]).toEqual(['job-1', { scope: 'family', cursor: undefined, limit: 64 }])
    expect(shown(root)).toEqual(['d1', 'd3'])

    await click(button(root, 'Load more'))

    expect(getJobAudit.mock.calls[1]).toEqual(['job-1', { scope: 'family', cursor: 'k1', limit: 64 }])
    expect(shown(root)).toEqual(['d1', 'd2', 'd3'])
    expect(() => button(root, 'Load more')).toThrow()
    // Conflicts come with the first page; a later page does not replace them.
    expect(content(root)).toContain('x1')
    expect(content(root)).not.toContain('x2')
  })

  it('keeps the partial mark once any page came from a partial view', async () => {
    getJobAudit
      .mockResolvedValueOnce(page([spec('d1', 1000)], { next_cursor: 'k1', partial: true }))
      .mockResolvedValueOnce(page([spec('d2', 2000)], { partial: false }))
    const root = await open()

    expect(content(root)).toContain('Partial responder view')
    await click(button(root, 'Load more'))

    expect(content(root)).toContain('Partial responder view')
    expect(content(root)).toContain('This responder could not reduce every record in the family.')
  })

  it('keeps the records read when the next page fails and offers it again', async () => {
    getJobAudit
      .mockResolvedValueOnce(page([spec('d1', 1000)], { next_cursor: 'k1' }))
      .mockRejectedValueOnce(new Error('The node did not answer.'))
    const root = await open()

    await click(button(root, 'Load more'))

    expect(content(root)).toContain('The node did not answer.')
    expect(shown(root)).toEqual(['d1'])
    expect(button(root, 'Load more')).toBeTruthy()
  })

  it('drops a family page that answers after the submission scope was picked', async () => {
    const late = deferred<unknown>()
    getJobAudit
      .mockResolvedValueOnce(page([spec('d1', 1000)], { next_cursor: 'k1' }))
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(page([spec('s1', 500)], { scope: 'submission' }))
    const root = await open()

    void click(button(root, 'Load more'))
    await flush()
    await click(button(root, 'Submission'))
    late.resolve(page([spec('d2', 2000)]))
    await flush()

    expect(getJobAudit.mock.calls[2]).toEqual(['job-1', { scope: 'submission', cursor: undefined, limit: 64 }])
    expect(shown(root)).toEqual(['s1'])
  })
})
