import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue } from '@/test/clientRender'
import * as PagedList from '@/composables/usePagedList'
import * as PortCompat from '@/lib/workflows/portCompat'
import { ApiError } from '@/lib/api/client'
import * as Github from '@/lib/workflows/github'
import * as GitSource from '@/lib/workflows/gitSource'
import * as ImportFiles from '@/lib/workflows/importFiles'
import * as Utils from '@/lib/utils'

const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
const Field = (tag: string) => defineComponent({
  props: { modelValue: [String, Number] },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h(tag, { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
// The tabs hand the picked source up, as the real root does for its triggers.
let pickSource: (value: string) => void = () => {}
const Tabs = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (_, { emit, slots }) => {
    pickSource = (value) => emit('update:modelValue', value)
    return () => h('div', slots.default?.())
  },
})
const TabsTrigger = defineComponent({ props: { value: String }, setup: (props, { slots }) => () => h('button', { onClick: () => pickSource(props.value!) }, slots.default?.()) })
const DetailList = defineComponent({
  props: { items: Array },
  setup: (props) => () => h('dl', (props.items as { label: string; value: string }[]).map((item) => h('div', `${item.label}: ${item.value}`))),
})
const Panel = defineComponent({ props: { open: Boolean }, setup: (props, { slots }) => () => (props.open ? h('section', [slots.default?.()]) : null) })
const pipeline = { name: 'nf-core/demo', repo: 'demo', description: 'A small demo pipeline.', license: 'MIT', branch: 'master' }
const releaseFor: unknown[] = []
// Like the real one, it reads when its repository changes and says so while it reads.
const ReleasePicker = defineComponent({
  props: { repository: Object, label: String, modelValue: String },
  emits: ['update:modelValue', 'reading'],
  setup: (props, { emit }) => {
    VueRuntime.watch(() => JSON.stringify(props.repository ?? null), () => {
      if (!props.repository) return
      emit('reading', true)
      void Promise.resolve().then(() => emit('reading', false))
    })
    return () => {
    releaseFor.push(props.repository)
    return h('div', [
      h('button', { onClick: () => emit('update:modelValue', '1.2.0') }, `Choose release of ${props.label}`),
      h('button', { onClick: () => emit('reading', true) }, `Start reading ${props.label}`),
      h('button', { onClick: () => { emit('update:modelValue', '1.2.0'); emit('reading', false) } }, `Finish reading ${props.label}`),
    ])
    }
  },
})
const NfcorePicker = defineComponent({ emits: ['pick'], setup: (_, { emit }) => () => h('button', { onClick: () => emit('pick', pipeline) }, 'Pick demo') })
let chosenBucket: { bucket: string; nodeId: string; groupId: string } | null = null
const BucketChooser = defineComponent({ emits: ['choose'], setup: (_, { emit }) => () => h('button', { onClick: () => emit('choose', chosenBucket) }, 'Pick bucket') })
const uploaded = { files: [{ path: 'main.nf', content: 'workflow {}', size: 11 }], entry: 'main.nf', language: 'nextflow' }
const UploadedFiles = defineComponent({ emits: ['update:modelValue'], setup: (_, { emit }) => () => h('button', { onClick: () => emit('update:modelValue', uploaded) }, 'Pick files') })

const COMMIT = 'c'.repeat(40)
const groupId = ref<string | null>('g1')
const sessionEpoch = ref(1)
const writable = ref(true)
const features = ref<Record<string, { state: string; reason: string }>>({})
const route = { query: {} as Record<string, string> }
const nodeClientReady = vi.fn(async (node: string | null) => ({ node }))
const getWorkflow = vi.fn(async (..._args: unknown[]): Promise<Record<string, unknown>> => ({ workflow_id: 'wf-9', group_id: 'g1', name: 'nf-core/demo', language: 'nextflow', latest_version: '2', version_count: 2, can_write: true }))
const createWorkflowVersion = vi.fn(async (..._args: unknown[]) => ({ workflow_id: 'wf-9', version: '3' }))
const createWorkflow = vi.fn(async (..._args: unknown[]): Promise<Record<string, unknown>> => ({ workflow_id: 'wf-1', version: '1', commit: COMMIT }))
const checkWorkflowVersion = vi.fn(async (..._args: unknown[]) => ({ ok: true, diagnostics: [] }))
const validateWorkflow = vi.fn(async (..._args: unknown[]) => ({ check: { ok: true, diagnostics: [] }, graph: { nodes: [{ id: 'a', kind: 'step', label: 'FASTQC' }], edges: [], complete: true } }))
const Outcome = compileClientComponent(new URL('./ImportOutcome.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a') },
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/DetailList.vue': moduleDefault(DetailList),
  '@/components/ui/ExternalLink.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('h2', props.title) })),
  '@/lib/formatCount': { formatCount: (count: number) => String(count) },
  '@/lib/utils': { truncateMiddle: (text: string) => `short ${text}` },
  '@lucide/vue': { Workflow: Empty },
})

const Summary = compileClientComponent(new URL('./InputSummary.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Plain('span')),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/lib/workflows/portCompat': PortCompat,
  '@/composables/usePagedList': PagedList,
  '@/lib/workflows/schemaForm': await import('@/lib/workflows/schemaForm'),
})

const View = compileClientComponent(new URL('../../../views/WorkflowImportView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a'), useRoute: () => route },
  '@/components/dashboard/PageHeader.vue': moduleDefault(defineComponent({ props: { title: String, description: String }, setup: (props) => () => h('header', `${props.title}. ${props.description}`) })),
  '@/components/compute/workflows/BucketChooser.vue': moduleDefault(BucketChooser),
  '@/components/compute/workflows/ImportOutcome.vue': moduleDefault(Outcome),
  '@/components/compute/workflows/InputSummary.vue': moduleDefault(Summary),
  '@/components/compute/workflows/NfcorePicker.vue': moduleDefault(NfcorePicker),
  '@/components/compute/workflows/ReleasePicker.vue': moduleDefault(ReleasePicker),
  '@/components/compute/workflows/UploadedFiles.vue': moduleDefault(UploadedFiles),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/DetailDialog.vue': moduleDefault(Panel),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/DetailList.vue': moduleDefault(DetailList),
  '@/components/ui/ExternalLink.vue': moduleDefault(Empty),
  '@/components/ui/Input.vue': moduleDefault(Field('input')),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Tabs.vue': moduleDefault(Tabs),
  '@/components/ui/TabsContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/TabsList.vue': moduleDefault(Plain('nav')),
  '@/components/ui/TabsTrigger.vue': moduleDefault(TabsTrigger),
  '@/components/ui/Progress.vue': moduleDefault(Empty),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('h2', props.title) })),
  '@/components/ui/Select.vue': moduleDefault(Field('select')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/Textarea.vue': moduleDefault(Field('textarea')),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/composables/aruna/effectiveFeatures': { loadFeatures: vi.fn(), featureAnswer: () => ({ features: features.value }) },
  '@/composables/aruna/state': { nodeClientReady },
  '@/composables/useAruna': { useAruna: () => ({ sessionEpoch, myGroups: ref([{ id: 'g1', name: 'Plant genomics' }, { id: 'g2', name: 'Soil' }]) }) },
  '@/composables/useGroupSelection': { activeGroupId: groupId },
  '@/composables/usePagedList': PagedList,
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ isLocalNode: (id: string) => id === 'node-1' }) },
  '@/composables/useWorkflowCatalog': { useWorkflowGroups: () => ({ canWrite: (id: string) => writable.value && Boolean(id) }) },
  '@/composables/useWorkflowStudio': { ENTRYPOINTS: { nextflow: 'main.nf' } },
  '@/lib/api': { ApiError, apiErrorMessage: (cause: Error) => cause.message },
  '@/lib/api/workflows': { checkWorkflowVersion, createWorkflow, createWorkflowVersion, getWorkflow, validateWorkflow, languageLabel: (language: string) => language, WORKFLOW_LANGUAGES: [{ value: 'nextflow', label: 'Nextflow' }] },
  '@/lib/workflows/github': Github,
  '@/lib/workflows/gitSource': GitSource,
  '@/lib/workflows/importFiles': ImportFiles,
  '@/lib/formatCount': { formatCount: (count: number) => String(count) },
  '@/lib/utils': Utils,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const text = (root: Parameters<typeof content>[0]) => content(root).replace(/\s+/g, ' ')
const has = (root: Parameters<typeof content>[0], label: string) => nodes(root).some((node) => node.tag === 'button' && content(node).trim().startsWith(label))

async function chooseGithub(root: Parameters<typeof content>[0], url = 'https://github.com/lab/count-reads') {
  await click(button(root, 'Git URL'))
  await typeValue(element(root, (node) => node.props.placeholder === 'https://github.com/nf-core/rnaseq'), url)
}

beforeEach(() => {
  vi.clearAllMocks()
  groupId.value = 'g1'
  sessionEpoch.value = 1
  writable.value = true
  features.value = { workflows: { state: 'on', reason: 'default' } }
  route.query = {}
  chosenBucket = null
})

const gitOf = (url: string, revision?: string) => ({ url, revision, path: undefined, entrypoint: undefined })
const language = (root: Parameters<typeof content>[0], value: string) => typeValue(element(root, (node) => node.tag === 'select' && node.props['aria-label'] === 'Language'), value)
const importButton = (root: Parameters<typeof content>[0]) => element(root, (node) => node.tag === 'button' && content(node).trim() === 'Import')

describe('importing from a Git repository, which the node fetches', () => {
  it('imports an address of no known language once, and the node finds the language and checks it', async () => {
    const { root, errors } = await mountApp(View)
    await chooseGithub(root)
    expect(text(root)).toContain('The node fetches the repository and checks it when you import.')
    expect(has(root, 'Check')).toBe(false)
    expect(element(root, (node) => node.props['aria-label'] === 'Workflow name').props.value).toBe('Count reads')

    await click(importButton(root))
    await flush()
    expect(validateWorkflow).not.toHaveBeenCalled()
    expect(createWorkflow).toHaveBeenCalledTimes(1)
    const body = createWorkflow.mock.calls[0]![0] as Record<string, unknown>
    expect(body).toMatchObject({ group_id: 'g1', name: 'Count reads', git: gitOf('https://github.com/lab/count-reads') })
    expect(body.upload).toBeUndefined()
    expect(body.language).toBeUndefined()
    expect(text(root)).toContain(`From: github.com/lab/count-reads, commit ${COMMIT.slice(0, 12)}`)
    expect(errors).toEqual([])
  })

  it('has the node check an address of a chosen language, then sends the same source', async () => {
    const { root } = await mountApp(View)
    await chooseGithub(root, 'https://git.example.org/plant/count-reads.git')
    await language(root, 'nextflow')
    await click(button(root, 'Check'))
    await flush()
    expect(validateWorkflow).toHaveBeenCalledWith({ language: 'nextflow', group_id: 'g1', git: gitOf('https://git.example.org/plant/count-reads.git') }, { node: null }, expect.any(AbortSignal))
    expect(text(root)).toContain('Ready to import')
    await click(importButton(root))
    await flush()
    expect(createWorkflow).toHaveBeenCalledWith(expect.objectContaining({ language: 'nextflow', git: gitOf('https://git.example.org/plant/count-reads.git') }), { node: null })
    expect(text(root)).toContain('From: git.example.org/plant/count-reads')
  })

  it('sends an nf-core pipeline at the chosen release, with the description as it states it', async () => {
    const { root } = await mountApp(View)
    await click(button(root, 'Pick demo'))
    await click(button(root, 'Choose release of Release of nf-core/demo'))
    await click(button(root, 'Check'))
    await flush()
    expect(validateWorkflow).toHaveBeenCalledWith({ language: 'nextflow', group_id: 'g1', git: gitOf('https://github.com/nf-core/demo', '1.2.0') }, { node: null }, expect.any(AbortSignal))
    expect(element(root, (node) => node.props['aria-label'] === 'Workflow name').props.value).toBe('nf-core/demo')
    expect(element(root, (node) => node.props['aria-label'] === 'Description').props.value).toBe('A small demo pipeline.')
  })

  it('lists the required inputs the node detected before the import', async () => {
    const schema = {
      type: 'object',
      $defs: { io: { title: 'Input/output options', type: 'object', required: ['input', 'outdir'], properties: { input: { type: 'string', format: 'file-path', schema: 'assets/schema_input.json' }, outdir: { type: 'string', format: 'directory-path' }, email: { type: 'string' } } } },
      allOf: [{ $ref: '#/$defs/io' }],
    }
    validateWorkflow.mockResolvedValueOnce({ check: { ok: true, diagnostics: [] }, graph: { nodes: [], edges: [], complete: true }, schema } as never)
    const { root } = await mountApp(View)
    await click(button(root, 'Pick demo'))
    await click(button(root, 'Choose release of Release of nf-core/demo'))
    await click(button(root, 'Check'))
    await flush()
    const detected = text(element(root, (node) => node.props['data-detected-inputs'] !== undefined))
    expect(detected).toContain('Detected inputs')
    expect(detected).toContain('InputSample sheet')
    expect(detected).toContain('OutdirOutput folder')
    expect(detected).toContain('1 optional parameter')
  })

  it('folds the notes of a passing check into a closed, muted list', async () => {
    const diagnostics = [{ severity: 'error', message: 'the input input is required, but has no value' }, { severity: 'error', message: 'the input outdir is required, but has no value', file: 'nextflow.config', line: 3 }]
    validateWorkflow.mockResolvedValueOnce({ check: { ok: true, diagnostics }, graph: { nodes: [], edges: [], complete: true } } as never)
    const { root } = await mountApp(View)
    await chooseGithub(root)
    await language(root, 'nextflow')
    await click(button(root, 'Check'))
    await flush()
    expect(text(root)).toContain('Ready to import')
    const notes = element(root, (node) => node.props['data-check-notes'] !== undefined)
    expect(notes.tag).toBe('details')
    expect(notes.props.open).toBeFalsy()
    expect(text(element(notes, (node) => node.tag === 'summary'))).toBe('Notes from the check (2)')
    expect(text(notes)).toContain('the input outdir is required, but has no value')
    expect(text(notes)).toContain('(nextflow.config, line 3)')
    expect(nodes(root).some((node) => String(node.props.class ?? '').includes('text-destructive'))).toBe(false)
    expect(nodes(root).some((node) => node.props['data-check-problems'] !== undefined)).toBe(false)
  })

  it('shows the errors of a failing check at once', async () => {
    validateWorkflow.mockResolvedValueOnce({ check: { ok: false, diagnostics: [{ severity: 'error', message: 'main.nf has no workflow block' }] }, graph: null } as never)
    const { root } = await mountApp(View)
    await chooseGithub(root)
    await language(root, 'nextflow')
    await click(button(root, 'Check'))
    await flush()
    expect(text(root)).toContain('Cannot be imported')
    const problems = element(root, (node) => node.props['data-check-problems'] !== undefined)
    const entry = element(problems, (node) => node.tag === 'li')
    expect(text(entry)).toContain('main.nf has no workflow block')
    expect(String(entry.props.class)).toContain('text-destructive')
    expect(nodes(root).some((node) => node.props['data-check-notes'] !== undefined)).toBe(false)
  })

  it('runs a check asked while the releases are read once they are in, for the release then chosen', async () => {
    const { root } = await mountApp(View)
    await click(button(root, 'Pick demo'))
    await click(button(root, 'Start reading Release of nf-core/demo'))
    await click(button(root, 'Check'))
    await flush()
    expect(validateWorkflow).not.toHaveBeenCalled()
    await click(button(root, 'Finish reading Release of nf-core/demo'))
    await flush()
    expect(validateWorkflow).toHaveBeenCalledTimes(1)
    expect(validateWorkflow).toHaveBeenCalledWith(expect.objectContaining({ git: gitOf('https://github.com/nf-core/demo', '1.2.0') }), { node: null }, expect.any(AbortSignal))
    expect(text(root)).toContain('Ready to import')
  })

  it('shows the node refusal in plain words and imports nothing', async () => {
    validateWorkflow.mockRejectedValueOnce(new ApiError(400, 'Git repository requires authentication'))
    const { root } = await mountApp(View)
    await chooseGithub(root)
    await language(root, 'nextflow')
    await click(button(root, 'Check'))
    await flush()
    expect(text(root)).toContain('The repository is not public. The node fetches public repositories only.')
    expect(importButton(root).props.disabled).toBe(true)
    expect(has(root, 'Upload files instead')).toBe(false)
  })

  it('offers the upload when the node does not take the Git source', async () => {
    createWorkflow.mockRejectedValueOnce(new ApiError(400, 'Git imports need a staging job that fetches the repository', 'not_supported'))
    const { root } = await mountApp(View)
    await chooseGithub(root)
    await click(importButton(root))
    await flush()
    expect(text(root)).toContain('This node does not fetch Git repositories yet. Download the files and choose Upload files.')
    await click(button(root, 'Upload files instead'))
    expect(nodes(root).some((node) => node.props.placeholder === 'https://github.com/nf-core/rnaseq')).toBe(false)
    expect(createWorkflow).toHaveBeenCalledTimes(1)
  })

  it('says a check without an answer is not confirmed and does not send it again', async () => {
    validateWorkflow.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { root } = await mountApp(View)
    await chooseGithub(root)
    await language(root, 'nextflow')
    await click(button(root, 'Check'))
    await flush()
    expect(text(root)).toContain('Check unconfirmed. Retry when node reconnects')
    expect(validateWorkflow).toHaveBeenCalledTimes(1)
    expect(importButton(root).props.disabled).toBe(true)
  })

  it('ends a check and an import that get no answer, and sends neither again', async () => {
    vi.useFakeTimers()
    try {
      // Like the real request, the check ends when its signal is aborted.
      validateWorkflow.mockImplementationOnce(((_body: unknown, _client: unknown, signal: AbortSignal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))) as never)
      createWorkflow.mockImplementationOnce(() => new Promise(() => {}) as never)
      const { root } = await mountApp(View)
      await chooseGithub(root)
      await language(root, 'nextflow')
      void click(button(root, 'Check'))
      await vi.advanceTimersByTimeAsync(120_000)
      await flush()
      expect(text(root)).toContain('Check unconfirmed. Retry when node reconnects')
      expect(button(root, 'Check').props.disabled).toBeFalsy()
      await language(root, '')
      void click(importButton(root))
      await vi.advanceTimersByTimeAsync(120_000)
      await flush()
      expect(text(root)).toContain('The node did not confirm the import of Count reads. It may be stored, or not.')
      expect(validateWorkflow).toHaveBeenCalledTimes(1)
      expect(createWorkflow).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops a check that answers after the group changed', async () => {
    let answer: (value: unknown) => void = () => {}
    validateWorkflow.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)) as never)
    const { root } = await mountApp(View)
    await chooseGithub(root)
    await language(root, 'nextflow')
    void click(button(root, 'Check'))
    await flush()
    groupId.value = 'g2'
    await flush()
    answer({ check: { ok: true, diagnostics: [] }, graph: null })
    await flush()
    expect(text(root)).not.toContain('Ready to import')
  })
})

describe('the outcome of an import', () => {
  it('shows an answer that did not come as not confirmed and never sends it again', async () => {
    createWorkflow.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { root } = await mountApp(View)
    await chooseGithub(root)
    await click(importButton(root))
    await flush()
    expect(createWorkflow).toHaveBeenCalledTimes(1)
    expect(text(root)).toContain('The node did not confirm the import of Count reads. It may be stored, or not.')
    expect(nodes(root).some((node) => node.tag === 'button' && content(node).trim() === 'Import')).toBe(false)
  })

  it('sends a bucket import of no known language to the node that holds the bucket', async () => {
    chosenBucket = { bucket: 'pipelines', nodeId: 'node-3', groupId: 'g1' }
    const { root } = await mountApp(View)
    await click(button(root, 'From a bucket'))
    await click(button(root, 'Choose bucket'))
    await click(button(root, 'Pick bucket'))
    await typeValue(element(root, (node) => node.props.placeholder === 'workflows/rnaseq/'), 'count-reads/')
    expect(element(root, (node) => node.props['aria-label'] === 'Workflow name').props.value).toBe('Count reads')
    await click(importButton(root))
    await flush()
    expect(nodeClientReady).toHaveBeenCalledWith('node-3', 1)
    expect(createWorkflow).toHaveBeenCalledWith(expect.objectContaining({ objects: { bucket: 'pipelines', prefix: 'count-reads/', entrypoint: undefined, node_id: 'node-3' } }), { node: 'node-3' })
    expect(validateWorkflow).not.toHaveBeenCalled()
  })

  it('has the node that holds the bucket check its files when the entry file names the language', async () => {
    chosenBucket = { bucket: 'pipelines', nodeId: 'node-3', groupId: 'g1' }
    const { root } = await mountApp(View)
    await click(button(root, 'From a bucket'))
    await click(button(root, 'Choose bucket'))
    await click(button(root, 'Pick bucket'))
    await typeValue(element(root, (node) => node.props.placeholder === 'Detected from files'), 'main.nf')
    await click(button(root, 'Check'))
    await flush()
    expect(validateWorkflow).toHaveBeenCalledWith({ language: 'nextflow', group_id: 'g1', objects: { bucket: 'pipelines', prefix: undefined, entrypoint: 'main.nf', node_id: 'node-3' } }, { node: 'node-3' }, expect.any(AbortSignal))
    await click(importButton(root))
    await flush()
    expect(createWorkflow).toHaveBeenCalledWith(expect.objectContaining({ language: 'nextflow', objects: expect.objectContaining({ entrypoint: 'main.nf' }) }), { node: 'node-3' })
  })
})

describe('switching the source', () => {
  it('imports the uploaded files after a bucket was chosen on the other tab', async () => {
    chosenBucket = { bucket: 'pipelines', nodeId: 'node-3', groupId: 'g1' }
    const { root } = await mountApp(View)
    await click(button(root, 'From a bucket'))
    await click(button(root, 'Choose bucket'))
    await click(button(root, 'Pick bucket'))
    await typeValue(element(root, (node) => node.props.placeholder === 'Detected from files'), 'main.nf')
    await click(button(root, 'Upload files'))
    await click(button(root, 'Pick files'))
    await typeValue(element(root, (node) => node.props['aria-label'] === 'Workflow name'), 'Count reads')
    await click(button(root, 'Check'))
    await flush()
    const files = [{ path: 'main.nf', content: 'workflow {}' }]
    expect(validateWorkflow).toHaveBeenCalledWith({ language: 'nextflow', group_id: 'g1', files, entrypoint: 'main.nf' }, { node: null }, expect.any(AbortSignal))
    await click(importButton(root))
    await flush()
    const body = createWorkflow.mock.calls[0]![0] as Record<string, unknown>
    expect(body).toMatchObject({ upload: { files, entrypoint: 'main.nf' } })
    expect(body.objects).toBeUndefined()
  })
})

describe('who may import', () => {
  it('offers no import and reads nothing from GitHub without write access', async () => {
    writable.value = false
    const { root } = await mountApp(View)
    expect(text(root)).toContain('You need write access in Plant genomics to import workflows.')
    expect(has(root, 'Pick demo')).toBe(false)
    expect(has(root, 'Check')).toBe(false)
    expect(nodes(root).some((node) => node.tag === 'button' && content(node).trim() === 'Import')).toBe(false)
  })

  it('says when workflows are off for the group', async () => {
    features.value = { workflows: { state: 'off', reason: 'group' } }
    const { root } = await mountApp(View)
    expect(text(root)).toContain('Workflows disabled for Plant genomics.')
    expect(has(root, 'Check')).toBe(false)
  })

  it('says how a WorkflowHub entry that names a Git repository is imported', async () => {
    const { root } = await mountApp(View)
    await click(button(root, 'WorkflowHub'))
    expect(text(root)).toContain('Portal cannot read WorkflowHub. Use Git URL or download and upload the files')
  })
})

describe('a new version into an existing workflow', () => {
  it('fixes the name and language, starts at the pipeline the workflow is named after and imports version 3 once', async () => {
    route.query = { into: 'wf-9' }
    const { root, errors } = await mountApp(View)
    await flush()
    expect(getWorkflow).toHaveBeenCalledWith('wf-9', { node: null })
    expect(text(root)).toContain('Version 3 of nf-core/demo')
    expect(text(root)).toContain('Workflow: nf-core/demo')
    expect(text(root)).toContain('Name, visibility, description: Stay as they are')
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Workflow name')).toBe(false)
    expect(releaseFor.at(-1)).toEqual({ owner: 'nf-core', repo: 'demo' })

    await click(button(root, 'Choose release of Release of nf-core/demo'))
    await click(button(root, 'Check'))
    await flush()
    expect(validateWorkflow).toHaveBeenCalledWith({ language: 'nextflow', group_id: 'g1', git: gitOf('https://github.com/nf-core/demo', '1.2.0') }, { node: null }, expect.any(AbortSignal))
    expect(element(root, (node) => node.props['aria-label'] === 'Message').props.value).toBe('Imported from release 1.2.0')

    await click(button(root, 'Import version 3'))
    await flush()
    expect(createWorkflowVersion).toHaveBeenCalledTimes(1)
    expect(createWorkflowVersion).toHaveBeenCalledWith('wf-9', { git: gitOf('https://github.com/nf-core/demo', '1.2.0'), message: 'Imported from release 1.2.0' }, { node: null })
    expect(createWorkflow).not.toHaveBeenCalled()
    expect(text(root)).toContain('Version 3 of nf-core/demo is imported.')
    expect(errors).toEqual([])
  })

  it('refuses a source of another language before anything is sent', async () => {
    route.query = { into: 'wf-9', source: 'git' }
    const { root } = await mountApp(View)
    await flush()
    await chooseGithub(root)
    await typeValue(element(root, (node) => node.props.placeholder === 'main.nf'), 'Snakefile')
    await click(button(root, 'Check'))
    await flush()
    expect(text(root)).toContain('nf-core/demo is a nextflow workflow. A new version must be one too, and this source holds a snakemake workflow.')
    expect(validateWorkflow).not.toHaveBeenCalled()
  })

  it('says why a workflow the person may not write takes no version, and imports a new one instead', async () => {
    route.query = { into: 'wf-9' }
    getWorkflow.mockResolvedValueOnce({ workflow_id: 'wf-9', group_id: 'g2', name: 'Read quality', language: 'uwe', latest_version: '4', can_write: false })
    const { root } = await mountApp(View)
    await flush()
    expect(text(root)).toContain('You may not add versions to Read quality. This imports a new workflow.')
    expect(text(root)).toContain('Import workflow.')
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Source')).toBe(true)
    // The name and the rights are asked once there is something to import.
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Workflow name')).toBe(false)
  })

  it('sends a person back to the Studio for a visual workflow', async () => {
    route.query = { into: 'wf-9' }
    getWorkflow.mockResolvedValueOnce({ workflow_id: 'wf-9', group_id: 'g1', name: 'Trim', language: 'uwe', latest_version: '1', can_write: true })
    const { root } = await mountApp(View)
    await flush()
    expect(text(root)).toContain('Trim is built in the Studio. Change it there. This imports a new workflow.')
  })
})
