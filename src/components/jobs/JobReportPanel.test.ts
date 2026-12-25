import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Jobs from '@/lib/jobs'
import * as Refresh from '@/composables/useRefresh'
import * as Utils from '@/lib/utils'
import { ApiError } from '@/lib/api/client'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode, type Mounted } from '@/test/clientRender'

// The frozen report of a transfer job as the job details show it.
const getJobReport = vi.fn()
const Empty = defineComponent(() => () => null)
const Pass = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const ErrorPanel = defineComponent({
  props: { message: String },
  emits: ['retry'],
  setup: (props, { emit }) => () => h('div', [props.message, h('button', { onClick: () => emit('retry') }, 'Try again')]),
})
const JobReportPanel = compileClientComponent(new URL('./JobReportPanel.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Pass),
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })),
  '@/components/ui/Skeleton.vue': moduleDefault(defineComponent(() => () => h('div', { 'data-skeleton': '' }))),
  '@/components/ui/ErrorPanel.vue': moduleDefault(ErrorPanel),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/useJobs': { useJobs: () => ({ getJobReport }) },
  '@/composables/useRefresh': Refresh,
  '@/lib/jobs': Jobs,
  '@/lib/utils': Utils,
})

const row = (key: string, code = 'imported') => ({ entry_key: key, code, message: null })
const entries = (root: HostNode) => nodes(root).filter((node) => node.tag === 'tr').slice(1).map((node) => content(node.children[0]))
const deferred = <T>() => {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

let mounted: Mounted | null = null
async function open(): Promise<HostNode> {
  mounted = await mountApp(JobReportPanel, { props: { jobId: 'job-1' } })
  await flush()
  return mounted.root
}

afterEach(() => {
  mounted?.app.unmount()
  mounted = null
  getJobReport.mockReset()
})

describe('job report panel', () => {
  it('says a report is not frozen yet and keeps that notice while it checks again', async () => {
    getJobReport.mockRejectedValueOnce(new ApiError(404, 'pending', 'report_pending', { state: 'running' }))
    const root = await open()

    expect(content(root)).toContain('This one is running, so there is nothing to page yet.')

    const answer = deferred<unknown>()
    getJobReport.mockReturnValueOnce(answer.promise)
    const checking = click(button(root, 'Check again'))
    await flush()
    expect(content(root)).toContain('This one is running')
    expect(nodes(root).some((node) => node.props['data-skeleton'] !== undefined)).toBe(false)

    answer.resolve({ rows: [row('data/a.csv')], report_digest: 'sha256:abc' })
    await checking
    await flush()

    expect(content(root)).not.toContain('nothing to page yet')
    expect(entries(root)).toEqual(['data/a.csv'])
  })

  it('says no report is kept for a job that keeps none', async () => {
    getJobReport.mockRejectedValueOnce(new ApiError(404, 'not found'))
    const root = await open()

    expect(content(root)).toContain('No report is kept here.')
    expect(content(root)).not.toContain('could not be loaded')
  })

  it('pages on with the cursor and asks for a reload when the report was replaced under it', async () => {
    getJobReport
      .mockResolvedValueOnce({ rows: [row('a'), row('b', 'failed')], report_digest: 'sha256:one', next_cursor: 'c1' })
      .mockResolvedValueOnce({ rows: [row('c')], report_digest: 'sha256:one', next_cursor: 'c2' })
      .mockRejectedValueOnce(new ApiError(409, 'conflict'))
    const root = await open()

    expect(entries(root)).toEqual(['a', 'b'])
    await click(button(root, 'Load more'))
    expect(getJobReport.mock.calls[1]).toEqual(['job-1', { cursor: 'c1' }])
    expect(entries(root)).toEqual(['a', 'b', 'c'])
    expect(content(root)).toContain('3 rows loaded')

    await click(button(root, 'Load more'))
    expect(getJobReport.mock.calls[2]).toEqual(['job-1', { cursor: 'c2' }])
    expect(content(root)).toContain('This report was replaced while it was being paged. Reload it to start from the first page.')
    expect(entries(root)).toEqual(['a', 'b', 'c'])
  })

  it('notes that summary badges cover only loaded rows while more pages exist', async () => {
    getJobReport
      .mockResolvedValueOnce({ rows: [row('a'), row('b')], report_digest: 'sha256:one', next_cursor: 'c1' })
      .mockResolvedValueOnce({ rows: [row('c', 'failed')], report_digest: 'sha256:one' })
    const root = await open()

    expect(content(root)).toContain('Imported 2')
    expect(content(root)).toContain('in the rows loaded')

    await click(button(root, 'Load more'))
    expect(content(root)).toContain('Failed 1')
    expect(content(root)).not.toContain('in the rows loaded')
  })
})
