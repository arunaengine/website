import { nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ nodeClientReady: vi.fn(async () => ({})) }))
const loadTable = vi.hoisted(() => vi.fn())
vi.mock('@/composables/aruna/state', async () => ({ sessionEpoch: (await import('vue')).ref(1), nodeClientReady: state.nodeClientReady }))
vi.mock('@/lib/api/tables', () => ({ loadTable }))

const { factsOf, useTableFacts } = await import('./useTableFacts')

const metadata = (summary?: Record<string, string>) => ({
  'format-version': 2, 'table-uuid': 'u', location: 's3://lake/t', 'last-updated-ms': 5, 'current-snapshot-id': '1',
  snapshots: [{ 'snapshot-id': '1', 'timestamp-ms': 5, summary }],
})

describe('table facts', () => {
  beforeEach(() => {
    loadTable.mockReset()
  })

  it('reads the current snapshot and leaves out what it does not name', () => {
    expect(factsOf(metadata({ 'total-records': '9007199254740993', 'total-files-size': '2048' }))).toEqual({ rows: '9007199254740993', bytes: 2048, changedMs: 5 })
    expect(factsOf(metadata())).toEqual({ rows: null, bytes: null, changedMs: 5 })
  })

  it('names nothing for a table that did not answer and drops an answer for another bucket', async () => {
    const bucket = ref('lake')
    const answers: ((value: unknown) => void)[] = []
    loadTable.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    const facts = useTableFacts(bucket, ref(null), ref([{ namespace: 'lab', table: 'samples' }]))
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    bucket.value = 'other'
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[0]!({ metadata: metadata({ 'total-records': '7' }) })
    await nextTick()
    expect(facts({ namespace: 'lab', table: 'samples' })).toBeUndefined()
    answers[1]!(Promise.reject(new Error('down')))
    await vi.waitFor(() => expect(facts({ namespace: 'lab', table: 'samples' })).toEqual({ rows: null, bytes: null, changedMs: null }))
  })
})
