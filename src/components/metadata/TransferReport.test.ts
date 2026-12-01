import * as VueRuntime from 'vue'
import { defineComponent, h, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import { displayArchiveRows } from '@/lib/rocrateArchive'
import * as Utils from '@/lib/utils'

const fetchArchiveReport = vi.fn()
let timers: Array<() => void>

const Passthrough = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const EmptyStub = defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })

const TransferReport = compileClientComponent(new URL('./TransferReport.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
  '@/components/ui/Badge.vue': moduleDefault(Passthrough),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/EmptyState.vue': moduleDefault(EmptyStub),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent(() => () => null)),
  '@/composables/useAruna': { useAruna: () => ({ apiBaseUrl: ref('https://here.test'), authToken: ref('T') }) },
  '@/lib/utils': Utils,
  '@/lib/rocrateArchive': { displayArchiveRows, fetchArchiveReport },
})

const ready = (rows: unknown[], next_cursor?: string) => ({ status: 'ready', page: { rows, ...(next_cursor ? { next_cursor } : {}) } })
const row = (entry_key: string, code: string, detail: Record<string, unknown> = {}, message?: string) => ({ entry_key, code, detail, ...(message ? { message } : {}) })

async function shown(props: Record<string, unknown>) {
  const settled = ref(Boolean(props.settled))
  const jobId = ref(String(props.jobId ?? 'job-1'))
  const Host = defineComponent(() => () => h(TransferReport, { ...props, jobId: jobId.value, settled: settled.value }))
  return { settled, jobId, ...(await mountApp(Host)) }
}

beforeEach(() => {
  fetchArchiveReport.mockReset()
  timers = []
  vi.stubGlobal('window', { setTimeout: (run: () => void) => timers.push(run), clearTimeout: () => {} })
})

afterEach(() => vi.unstubAllGlobals())

describe('the transfer report', () => {
  it('reads nothing before the job settles, then reads it from the node that ran it', async () => {
    fetchArchiveReport.mockResolvedValue(ready([row('a', 'imported', { archive_path: 'data/a.csv', target_key: 'reef/a.csv' })]))
    const { root, settled, app } = await shown({ settled: false, baseUrl: 'https://there.test' })
    expect(content(root)).toBe('')
    expect(fetchArchiveReport).not.toHaveBeenCalled()

    settled.value = true
    await flush()
    expect(fetchArchiveReport).toHaveBeenCalledWith('job-1', { baseUrl: 'https://there.test', token: 'T' }, { limit: 200, cursor: undefined })
    const text = content(root)
    expect(text).toContain('1 rows')
    expect(text).toContain('imported')
    expect(text).toContain('data/a.csv')
    expect(text).toContain('reef/a.csv')
    app.unmount()
  })

  it('waits for a report still being written and reads it again', async () => {
    fetchArchiveReport.mockResolvedValueOnce({ status: 'pending', state: 'running' })
    fetchArchiveReport.mockResolvedValueOnce(ready([row('b', 'failed', { entity_id: '#b', validation: { code: 'sh:minCount', message: 'name missing' } }, 'Validation failed')]))
    const { root, app } = await shown({ settled: true })
    expect(content(root)).toContain('The report is still being written')
    expect(timers).toHaveLength(1)
    timers.shift()!()
    await flush()
    const text = content(root)
    expect(text).toContain('#b')
    expect(text).toContain('Validation failed')
    expect(text).toContain('sh:minCount: name missing')
    app.unmount()
  })

  it('names a failed read and reads again on Retry', async () => {
    fetchArchiveReport.mockRejectedValueOnce(new Error('This transfer has no report; it may have been pruned.'))
    fetchArchiveReport.mockResolvedValueOnce(ready([]))
    const { root, app } = await shown({ settled: true })
    expect(content(root)).toContain('This transfer has no report; it may have been pruned.')
    await click(button(root, 'Retry'))
    expect(content(root)).toContain('No further report details.')
    app.unmount()
  })

  it('adds the next page of rows after the ones read', async () => {
    fetchArchiveReport.mockResolvedValueOnce(ready([row('a', 'included', { zip_path: 'a.csv' })], 'c2'))
    fetchArchiveReport.mockResolvedValueOnce(ready([row('b', 'missing', { entity_id: '#b' })]))
    const { root, app } = await shown({ settled: true })
    await click(button(root, 'Load more rows'))
    expect(fetchArchiveReport.mock.calls[1]?.[2]).toEqual({ limit: 200, cursor: 'c2' })
    expect(content(root)).toContain('2 rows')
    expect(() => button(root, 'Load more rows')).toThrow()
    app.unmount()
  })

  it('drops a report that lands after the job changed', async () => {
    let answer: (value: unknown) => void = () => {}
    fetchArchiveReport.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { root, jobId, app } = await shown({ settled: true })
    jobId.value = 'job-2'
    await nextTick()
    answer(ready([row('old', 'imported', { archive_path: 'old.csv' })]))
    await flush()
    expect(content(root)).not.toContain('old.csv')
    app.unmount()
  })
})
