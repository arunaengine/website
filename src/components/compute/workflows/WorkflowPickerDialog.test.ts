import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import type { WorkflowSummary } from '@/lib/api/workflows'
import type { WorkflowFilters } from '@/composables/useWorkflowCatalog'
import type { DataEntity } from '@/lib/dataEntities'
import type { LaunchItem } from '@/lib/workflows/launchMatch'

const sessionEpoch = ref(1)
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ sessionEpoch }) }))

const Handoff = await import('@/composables/useWorkflowLaunchContext')
const Match = await import('@/lib/workflows/launchMatch')

const workflow = (id: string, extra: Partial<WorkflowSummary> = {}): WorkflowSummary => ({ workflow_id: id, group_id: 'g1', name: id, language: 'nextflow', ...extra })
const file = (key: string, extra: Partial<LaunchItem> = {}): LaunchItem => ({ kind: 'file', bucket: 'reads', key, version_id: `v-${key}`, source_node_id: 'node-2', ...extra })

describe('ranking workflows for picked data', () => {
  it('reads formats from names first and media types second', () => {
    expect(Match.formatOfItem(file('a/S1_R1.fastq.gz'))).toBe('format_1930')
    expect(Match.formatOfItem(file('x.BAM'))).toBe('format_2572')
    expect(Match.formatOfItem(file('table', { media_type: 'text/csv; charset=utf-8' }))).toBe('format_3752')
    expect(Match.formatOfItem(file('blob'))).toBeNull()
    expect(Match.formatOfItem({ kind: 'folder', key: 'reads.fastq/' })).toBeNull()
  })

  it('puts workflows that take more of the picked files first and keeps the node order otherwise', () => {
    const formats = Match.selectionFormats([file('a.fq.gz'), file('b.fq.gz'), file('c.bam')])
    expect(formats.map((entry) => [entry.label, entry.count])).toEqual([['FASTQ', 2], ['BAM', 1]])
    const ranked = Match.rankWorkflows([
      workflow('plain'),
      workflow('bam', { edam_formats: ['http://edamontology.org/format_2572'] }),
      workflow('both', { edam_formats: ['edam:format_1930', 'format_2572'] }),
      workflow('other', { edam_formats: ['format_3016'] }),
    ], formats)
    expect(ranked.map((entry) => [entry.workflow.workflow_id, entry.score, entry.matches])).toEqual([
      ['both', 3, ['FASTQ', 'BAM']],
      ['bam', 1, ['BAM']],
      ['plain', 0, []],
      ['other', 0, []],
    ])
  })

  it('takes a dataset file with its pinned version and node, and a folder without a version', () => {
    const arn = 'https://w3id.org/aruna/data/arn:aruna:r1:node-3:s3/reads/run/S1.fq.gz@01JABCDEF0123456789ABCDEFG'
    const entities: DataEntity[] = [
      { id: arn, name: 'S1', types: ['File'], contentUrl: `https://w3id.org/aruna/data/${'d'.repeat(64)}` },
      { id: `https://w3id.org/aruna/data/${'e'.repeat(64)}`, name: 'S2', types: ['File'], contentUrls: ['s3://reads/run/S2.fq.gz', 's3://reads/run/S2.fq.gz?versionId=01JVERSION'], contentSize: '2048' },
      { id: 's3://reads/run/S3.fq.gz', name: 'S3', types: ['File'] },
      { id: 's3://reads/run/sub', name: 'sub', types: ['Dataset'] },
      { id: 'https://example.org/elsewhere.fq', name: 'away', types: ['File'] },
    ]
    expect(Match.datasetPicks(entities)).toEqual([
      { kind: 'file', bucket: 'reads', key: 'run/S1.fq.gz', version_id: '01JABCDEF0123456789ABCDEFG', node_id: 'node-3', size_bytes: null, media_type: null },
      { kind: 'file', bucket: 'reads', key: 'run/S2.fq.gz', version_id: '01JVERSION', node_id: null, size_bytes: 2048, media_type: null },
      { kind: 'file', bucket: 'reads', key: 'run/S3.fq.gz', version_id: null, node_id: null, size_bytes: null, media_type: null },
      { kind: 'folder', bucket: 'reads', key: 'run/sub/', version_id: '', node_id: null, size_bytes: null, media_type: null },
    ])
  })
})

// ── The dialog ───────────────────────────────────────────────────────────────

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())),
})
const Empty = defineComponent(() => () => null)
const DetailDialog = defineComponent({
  props: { open: Boolean, fit: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('section', { 'data-detail-dialog': 'centered' }, [slots.header?.(), slots.default?.()]) : null),
})

let filters: WorkflowFilters | null = null
const catalog = {
  items: ref<WorkflowSummary[]>([]),
  state: ref('ready'),
  error: ref<string | null>(null),
  page: ref(1),
  pageSize: ref(10),
  hasNext: ref(false),
  loading: ref(false),
  reload: vi.fn(),
  next: vi.fn(),
  previous: vi.fn(),
}
const router = { push: vi.fn() }

const Picker = compileClientComponent(new URL('./WorkflowPickerDialog.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRouter: () => router },
  '@/components/ui/Badge.vue': moduleDefault(Plain('b')),
  '@/components/ui/DetailDialog.vue': moduleDefault(DetailDialog),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/EmptyState.vue': moduleDefault(Empty),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Empty),
  '@/components/ui/Input.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(defineComponent({ props: { lines: Array }, setup: (props, { slots }) => () => h('aside', [slots.default?.(), ...((props.lines ?? []) as string[]).map((line) => h('li', line))]) })),
  '@/components/ui/Pagination.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/useWorkflowCatalog': {
    useWorkflowCatalog: (given: WorkflowFilters) => {
      filters = given
      return catalog
    },
  },
  '@/composables/useWorkflowLaunchContext': Handoff,
  '@/lib/api/workflows': await import('@/lib/api/workflows'),
  '@/lib/formatCount': await import('@/lib/formatCount'),
  '@/lib/objectListing': await import('@/lib/objectListing'),
  '@/lib/workflows/launchMatch': Match,
})

const picks = [file('run/S1_R1.fastq.gz'), file('run/S1_R2.fastq.gz'), { kind: 'folder', bucket: 'reads', key: 'run/', version_id: '', source_node_id: 'node-2' } as LaunchItem]
const state = reactive({ open: false, skipped: [] as string[] })
const closed = vi.fn((open: boolean) => (state.open = open))
const Host = defineComponent(() => () => h(Picker, { open: state.open, items: picks, skipped: state.skipped, origin: 'data', groupId: 'g1', 'onUpdate:open': closed }))

beforeEach(() => {
  state.open = false
  state.skipped = []
  filters = null
  router.push.mockClear()
  closed.mockClear()
  catalog.items.value = [
    workflow('wf-plain', { name: 'Plain', group_id: 'g1' }),
    workflow('wf-reads', { name: 'Reads', group_id: 'g9', visibility: 'public', edam_formats: ['format_1930'] }),
  ]
})

describe('the workflow picker', () => {
  it('asks the catalog nothing while closed, and lists group and public workflows once open', async () => {
    const mounted = await mountApp(Host)
    expect(filters?.scope.value).toBe('group')
    expect(filters?.groupId.value).toBe('')
    state.open = true
    await flush()
    expect(filters?.scope.value).toBe('readable')
    expect(filters?.groupId.value).toBe('g1')
    mounted.app.unmount()
  })

  it('lists the workflows that take the picked format first, with what they match', async () => {
    state.open = true
    const mounted = await mountApp(Host)
    const rows = nodes(mounted.root).filter((node) => node.props['data-workflow'] !== undefined)
    expect(rows.map((row) => row.props['data-workflow'])).toEqual(['wf-reads', 'wf-plain'])
    expect(content(rows[0])).toContain('Matches FASTQ')
    expect(content(rows[0])).toContain('Public')
    expect(content(rows[1])).not.toContain('Matches')
    expect(content(rows[1])).toContain('Group')
    expect(content(mounted.root)).toContain('2 files and 1 folder')
    mounted.app.unmount()
  })

  it('names the files that were left out before a workflow is chosen', async () => {
    state.open = true
    const mounted = await mountApp(Host)
    expect(content(mounted.root)).not.toContain('left out')
    state.skipped = ['run/S2.fastq.gz', 'run/S3.fastq.gz']
    await flush()
    expect(content(mounted.root)).toContain('2 files were left out: the node or version could not be found.')
    expect(content(mounted.root)).toContain('run/S2.fastq.gz')
    expect(content(mounted.root)).toContain('run/S3.fastq.gz')
    mounted.app.unmount()
  })

  it('hands the exact picks to the launch of the chosen workflow and closes', async () => {
    state.open = true
    const mounted = await mountApp(Host)
    const row = nodes(mounted.root).find((node) => node.props['data-workflow'] === 'wf-reads')!
    ;(row.props.onClick as () => void)()
    await flush()

    expect(closed).toHaveBeenCalledWith(false)
    expect(router.push).toHaveBeenCalledWith({ name: 'workflow-launch', params: { workflowId: 'wf-reads' } })
    const handed = Handoff.useWorkflowLaunchContext().take('wf-reads')
    expect(handed).toMatchObject({ origin: 'data', groupId: 'g1', epoch: 1 })
    expect(handed?.items).toEqual(picks)
    mounted.app.unmount()
  })
})
