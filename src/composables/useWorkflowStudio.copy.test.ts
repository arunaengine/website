import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import type { Automation, AutomationSpec } from '@/lib/api/automations'
import { smallCard } from '@/lib/workflows/graphLayout'

const asked: Array<string | null> = []
const api = vi.hoisted(() => ({
  getAutomation: vi.fn(), createAutomation: vi.fn(), getWorkflow: vi.fn(), listEdamFormats: vi.fn(),
  getWorkflowVersion: vi.fn(), getVersionFiles: vi.fn(), createWorkflow: vi.fn(), validateWorkflow: vi.fn(), getTool: vi.fn(), updateAutomation: vi.fn(), saveWorkflowBundle: vi.fn(),
}))

vi.mock('@/composables/aruna/state', () => ({
  nodeClientReady: async (node: string | null) => {
    asked.push(node)
    return { baseUrl: `https://${node ?? 'local'}.test/api/v1`, token: 'token' }
  },
}))
vi.mock('@/composables/useAruna', () => ({
  useAruna: () => ({ sessionEpoch: ref(1), userInfo: ref({ user: { user_id: 'jonas' } }), realmInfo: ref({ nodes: [] }) }),
}))
vi.mock('@/lib/api/automations', async (actual) => ({ ...(await actual<object>()), getAutomation: api.getAutomation, createAutomation: api.createAutomation, updateAutomation: api.updateAutomation, saveWorkflowBundle: api.saveWorkflowBundle }))
vi.mock('@/lib/api/workflows', async (actual) => ({
  ...(await actual<object>()),
  getWorkflow: api.getWorkflow,
  listEdamFormats: api.listEdamFormats,
  getWorkflowVersion: api.getWorkflowVersion,
  getVersionFiles: api.getVersionFiles,
  createWorkflow: api.createWorkflow,
  validateWorkflow: api.validateWorkflow,
  getTool: api.getTool,
}))

const { useWorkflowStudio } = await import('./useWorkflowStudio')
const { addStep, renameInput, renameStep } = await import('@/lib/workflows/composedModel')

const spec: AutomationSpec = {
  triggers: [{ kind: 'manual' }, { kind: 'schedule', every: 'day', at: '06:00', zone: 'Europe/Berlin' }],
  conditions: { mode: 'all', items: [] },
  stages: [
    { name: 'check', kind: 'run', workflow_id: 'quality', version: 3, values_json: '{}', output_bucket: 'results', output_prefix: 'checked/', secrets: {}, provenance_crate: false },
    { name: 'review', kind: 'approval', message: 'Look first.', timeout_ms: 1000 },
  ] as AutomationSpec['stages'],
  scope: { read: [], write: [], metadata: [], workflows: [], audiences: [], secrets: [], allow_downgrade: false, allow_outside_input: false, limits: { per_day: 4, cpu_cores: 2 } },
}
const source: Automation = {
  automation_id: 'share', group_id: 'plant', name: 'Share checked reads', description: 'Checks and shares.', host_node: 'n3', lifecycle: 'active',
  pause_reason: null, spec, pending: null, account: 'account', approved_by: 'jonas', approved_at: '2026-11-20T10:00:00Z', created_by: 'lena',
  created_at: '2026-11-20T09:00:00Z', updated_at: '2026-11-20T10:00:00Z', revision: 4, workflow_id: null,
}

async function flush() {
  for (let i = 0; i < 20; i += 1) await nextTick()
}

function open() {
  const scope = effectScope()
  const studio = scope.run(() => useWorkflowStudio({ workflowId: () => null, groupId: ref('plant'), node: () => 'n3', copyAutomation: () => 'share' }))!
  return studio
}

describe('a copy of a workflow with triggers and steps only', () => {
  beforeEach(() => {
    asked.length = 0
    for (const call of Object.values(api)) call.mockReset()
    api.getAutomation.mockResolvedValue(source)
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
  })

  it('keeps its triggers, steps and limits and reads them on the node that holds it', async () => {
    const studio = open()
    await flush()
    expect(studio.loadState.value).toBe('ready')
    expect(api.getAutomation).toHaveBeenCalledWith('share', expect.objectContaining({ baseUrl: 'https://n3.test/api/v1' }))
    expect(api.getWorkflow).not.toHaveBeenCalled()
    expect(studio.plan.value.triggers.map((trigger) => trigger.kind)).toEqual(['manual', 'schedule'])
    expect(studio.plan.value.stages.map((stage) => stage.name)).toEqual(['check', 'review'])
    expect(studio.plan.value.starts).toEqual([{ kind: 'starts', per: 'day', max: 4 }])
    expect(studio.plan.value.limits.cpu_cores).toBe(2)
    expect(studio.copiedFrom.value).toBe('Share checked reads')
  })

  it('drops its ID, approval and runs, and saves nothing before Save', async () => {
    const studio = open()
    await flush()
    expect(studio.automation.value).toBeNull()
    expect(studio.host.value).toBeNull()
    expect(studio.dirty.value).toBe(true)
    expect(JSON.stringify(studio.plan.value)).not.toMatch(/share|approved|account/)
    expect(api.createAutomation).not.toHaveBeenCalled()
    api.createAutomation.mockResolvedValue({ ...source, automation_id: 'new', lifecycle: 'draft', approved_by: null, approved_at: null, account: null, revision: 1 })
    studio.name.value = 'Copy of Share checked reads'
    await studio.save()
    const [body, client] = api.createAutomation.mock.calls[0]!
    expect(body).toMatchObject({ group_id: 'plant', name: 'Copy of Share checked reads' })
    expect(body).not.toHaveProperty('automation_id')
    expect(client.baseUrl).toBe('https://n3.test/api/v1')
  })
})

describe('a copy of imported code', () => {
  beforeEach(() => {
    for (const call of Object.values(api)) call.mockReset()
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
    api.getWorkflow.mockResolvedValue({ workflow_id: 'rnaseq', group_id: 'plant', name: 'RNA-seq', language: 'nextflow', latest_version: '2' })
    api.getWorkflowVersion.mockResolvedValue({ version: '2', uwe_yaml: null })
    api.getVersionFiles.mockResolvedValue({ entrypoint: 'main.nf', files: [{ path: 'nextflow.config', content: 'params {}' }, { path: 'main.nf', content: 'workflow {}' }] })
    api.createWorkflow.mockResolvedValue({ workflow_id: 'copy', version: '1' })
    api.validateWorkflow.mockResolvedValue({ check: { ok: true, diagnostics: [] } })
  })

  it('keeps every stored file and saves with the declared entrypoint', async () => {
    const scope = effectScope()
    const studio = scope.run(() => useWorkflowStudio({ workflowId: () => null, groupId: ref('plant'), copyOf: () => 'rnaseq' }))!
    await flush()

    expect(studio.loadState.value).toBe('ready')
    expect(studio.language.value).toBe('nextflow')
    expect(studio.files.value.map((file) => file.path)).toEqual(['nextflow.config', 'main.nf'])
    expect(studio.activeFile.value).toBe('main.nf')
    await studio.validate()
    expect(api.validateWorkflow.mock.calls[0]![0]).toMatchObject({ language: 'nextflow', entrypoint: 'main.nf' })
    studio.name.value = 'Copy of RNA-seq'
    await studio.save()
    expect(api.createWorkflow.mock.calls[0]![0]).toMatchObject({ language: 'nextflow', upload: { entrypoint: 'main.nf' } })
    expect(api.createWorkflow.mock.calls[0]![0].upload.files).toHaveLength(2)
    scope.stop()
  })
})

describe('an output added on the canvas', () => {
  it('is in the text at once and stays when the text is read again', async () => {
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
    const studio = useWorkflowStudio({ workflowId: () => null, groupId: ref('plant') })
    await flush()
    studio.addOutput('output')
    expect(studio.text.value).toContain('output: {}')
    // The code editor sends the text back; the output and its place stay.
    studio.setText(studio.text.value)
    expect(studio.model.value.outputs.map((output) => output.id)).toEqual(['output:output'])
    expect(studio.positions.value['output:output']).toBeDefined()
    expect(studio.problems.value).toEqual([])
    expect(studio.diagnostics.value.find((entry) => entry.node === 'output:output')).toMatchObject({ severity: 'error' })
  })
})

describe('the place of a renamed input', () => {
  it('stays where the card was', async () => {
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
    const studio = useWorkflowStudio({ workflowId: () => null, groupId: ref('plant') })
    await flush()
    studio.addInput('input')
    studio.moveNode('input:input', { x: 40, y: 320 })
    studio.apply(renameInput(studio.model.value, 'input:input', 'reads')!, { from: 'input:input', to: 'input:reads' })
    expect(studio.positions.value['input:reads']).toEqual({ x: 40, y: 320 })
    expect(studio.positions.value['input:input']).toBeUndefined()
  })
})

describe('the place of a renamed step', () => {
  it('stays where the card was, with its wires and settings', async () => {
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
    const studio = useWorkflowStudio({ workflowId: () => null, groupId: ref('plant') })
    await flush()
    studio.addInput('reads')
    const card = { id: 'fastp', version: '1', title: 'fastp', inputs: [{ name: 'reads', kind: 'file' as const }], outputs: [] }
    studio.apply(addStep(studio.model.value, card).model)
    expect(studio.connectPorts({ node: 'input:reads', port: 'reads' }, { node: 'fastp', port: 'reads' })).toBeNull()
    studio.apply({ ...studio.model.value, steps: studio.model.value.steps.map((step) => ({ ...step, settings: { cpus: 4 } })) })
    studio.moveNode('fastp', { x: 600, y: 80 })
    studio.apply(renameStep(studio.model.value, 'fastp', 'trim')!, { from: 'fastp', to: 'trim' })
    expect(studio.positions.value.trim).toEqual({ x: 600, y: 80 })
    expect(studio.positions.value.fastp).toBeUndefined()
    expect(studio.model.value.edges.map((edge) => edge.id)).toEqual(['input:reads/reads->trim/reads'])
    expect(studio.model.value.steps[0]!.settings).toEqual({ cpus: 4 })
  })
})

describe('the place of a new card', () => {
  it('is never on top of a card already placed', async () => {
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
    const studio = useWorkflowStudio({ workflowId: () => null, groupId: ref('plant') })
    await flush()
    studio.addInput('input')
    studio.apply(renameInput(studio.model.value, 'input:input', 'reads')!, { from: 'input:input', to: 'input:reads' })
    studio.addInput('input')
    const [first, second] = [studio.positions.value['input:reads']!, studio.positions.value['input:input']!]
    const { width, height } = smallCard('reads', 0)
    expect(Math.abs(first.x - second.x) >= width || Math.abs(first.y - second.y) >= height).toBe(true)
  })
})

describe('an output without a step', () => {
  beforeEach(() => {
    for (const call of Object.values(api)) call.mockReset()
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
  })

  it('is never dropped by a save: the save is refused and sends nothing', async () => {
    const scope = effectScope()
    const studio = scope.run(() => useWorkflowStudio({ workflowId: () => null, groupId: ref('plant'), node: () => null }))!
    await flush()
    studio.addOutput('report')
    await flush()
    expect(studio.diagnostics.value.map((entry) => entry.message)).toContain('Output report has no step to publish. Add a step and wire it, or remove the output.')

    expect(await studio.save()).toBeNull()
    expect(studio.saveError.value).toBe('Wire or remove report before you save.')
    expect(api.createWorkflow).not.toHaveBeenCalled()
    expect(api.createAutomation).not.toHaveBeenCalled()
    scope.stop()
  })
})

describe('the layout of tools whose details come later', () => {
  it('is the same as with the details known from the start', async () => {
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
    const port = (name: string) => ({ name, type: 'file', required: true })
    let answer = (_tool: unknown) => {}
    api.getTool.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const studio = useWorkflowStudio({ workflowId: () => null, groupId: ref('plant') })
    await flush()
    studio.setRoom(300)
    const card = { id: 'fastp', version: '1', title: 'fastp', inputs: [], outputs: [] }
    const { model } = addStep(studio.model.value, card)
    studio.apply({ ...model, steps: model.steps.map((step) => ({ ...step, card: undefined })) })
    studio.addOutput('trimmed')
    const early = studio.positions.value
    answer({ tool_id: 'fastp', version: '1', name: 'fastp', inputs: [port('reads')], outputs: [port('trimmed'), port('report')] })
    await flush()
    expect(studio.model.value.steps[0]!.card).toBeTruthy()
    expect(studio.positions.value).not.toEqual(early)
    const late = studio.positions.value
    studio.layout()
    expect(late).toEqual(studio.positions.value)
  })
})

describe('a change made while a save runs', () => {
  const fastp = { id: 'fastp', version: '1', title: 'fastp', inputs: [], outputs: [] }
  const later = <T>() => {
    let answer = (_value: T) => {}
    const promise = new Promise<T>((resolve) => { answer = resolve })
    return { promise, answer: (value: T) => answer(value) }
  }

  beforeEach(() => {
    for (const call of Object.values(api)) call.mockReset()
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
    api.getTool.mockResolvedValue({ tool_id: 'fastp', version: '1', name: 'fastp', inputs: [], outputs: [] })
  })

  it('keeps triggers and limits on the page as not saved', async () => {
    const scope = effectScope()
    api.getAutomation.mockResolvedValue(source)
    const studio = scope.run(() => useWorkflowStudio({ workflowId: () => null, automationId: () => 'share', groupId: ref('plant'), node: () => 'n3' }))!
    await flush()
    studio.applyPlan({ ...studio.plan.value, limits: { ...studio.plan.value.limits, cpu_cores: 4 } })
    const slow = later<Automation>()
    api.updateAutomation.mockReturnValue(slow.promise)
    const saving = studio.save()
    await flush()
    studio.applyPlan({ ...studio.plan.value, triggers: [...studio.plan.value.triggers, { kind: 'schedule', every: 'day', at: '18:00', zone: 'UTC' }] })
    slow.answer({ ...source, spec: api.updateAutomation.mock.calls[0]![1].spec, revision: 5 })
    await saving

    expect(studio.automation.value?.revision).toBe(5)
    expect(studio.plan.value.triggers.map((trigger) => trigger.kind)).toEqual(['manual', 'schedule', 'schedule'])
    expect(studio.plan.value.limits.cpu_cores).toBe(4)
    expect(studio.planDirty.value).toBe(true)
    scope.stop()
  })

  it('starts the version of the tools just saved when the kept plan is saved next', async () => {
    const scope = effectScope()
    const run = { name: 'tools', kind: 'run', workflow_id: 'w1', version: 1, output_bucket: 'results', output_prefix: 'out/', values_json: '{}', secrets: {}, provenance_crate: true } as AutomationSpec['stages'][number]
    const linked = { ...source, workflow_id: 'w1', spec: { ...spec, stages: [run] } }
    api.getAutomation.mockResolvedValue(linked)
    api.getWorkflow.mockResolvedValue({ workflow_id: 'w1', group_id: 'plant', name: 'Trim', language: 'uwe', latest_version: '1', automation_id: 'share' })
    api.getWorkflowVersion.mockResolvedValue({ version: '1', uwe_yaml: 'uwe_version: "1"\nname: Trim\nsteps:\n  fastp:\n    tool: fastp@1\n' })
    const studio = scope.run(() => useWorkflowStudio({ workflowId: () => 'w1', groupId: ref('plant'), node: () => 'n3' }))!
    await flush()
    studio.addInput('reads')
    studio.applyPlan({ ...studio.plan.value, limits: { ...studio.plan.value.limits, cpu_cores: 4 } })
    const slow = later<unknown>()
    api.saveWorkflowBundle.mockReturnValueOnce(slow.promise)
    const saving = studio.save()
    await flush()
    studio.applyPlan({ ...studio.plan.value, limits: { ...studio.plan.value.limits, cpu_cores: 8 } })
    const answer = { workflow: { workflow_id: 'w1', group_id: 'plant', name: 'Trim', language: 'uwe', latest_version: '2' }, version: { version: '2' }, automation: { ...linked, spec: { ...linked.spec, stages: [{ ...run, version: 2 }] }, revision: 5 } }
    slow.answer(answer)
    await saving
    expect(studio.plan.value.limits.cpu_cores).toBe(8)
    expect(studio.dirty.value).toBe(true)

    api.saveWorkflowBundle.mockResolvedValueOnce(answer)
    await studio.save()
    expect(api.saveWorkflowBundle.mock.calls[1]![0].automation.spec.stages[0]).toMatchObject({ name: 'tools', version: 2 })
    scope.stop()
  })

  it('is there again when the page opens the new workflow after its first save', async () => {
    const stored = new Map<string, string>()
    vi.stubGlobal('window', { sessionStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) } })
    try {
      const scope = effectScope()
      const id = ref<string | null>(null)
      const studio = scope.run(() => useWorkflowStudio({ workflowId: () => id.value, groupId: ref('plant') }))!
      await flush()
      studio.apply(addStep(studio.model.value, fastp).model)
      studio.name.value = 'Trim'
      const slow = later<unknown>()
      api.createWorkflow.mockReturnValue(slow.promise)
      const saving = studio.save()
      await flush()
      studio.addInput('reads')
      studio.applyPlan({ ...studio.plan.value, triggers: [{ kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }] })
      slow.answer({ workflow_id: 'w1', version: '1' })
      await saving
      api.getWorkflow.mockResolvedValue({ workflow_id: 'w1', group_id: 'plant', name: 'Trim', language: 'uwe', latest_version: '1' })
      api.getWorkflowVersion.mockResolvedValue({ version: '1', uwe_yaml: api.createWorkflow.mock.calls[0]![0].uwe_yaml })
      id.value = 'w1'
      await flush()

      expect(studio.loadState.value).toBe('ready')
      expect(studio.model.value.inputs.map((input) => input.name)).toEqual(['reads'])
      expect(studio.plan.value.triggers).toEqual([{ kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }])
      expect(studio.dirty.value).toBe(true)
      scope.stop()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('is there again when a workflow without tools of its own opens after its first save', async () => {
    const stored = new Map<string, string>()
    vi.stubGlobal('window', { sessionStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) } })
    try {
      const scope = effectScope()
      const id = ref<string | null>(null)
      api.getAutomation.mockResolvedValue(source)
      const studio = scope.run(() => useWorkflowStudio({ workflowId: () => null, automationId: () => id.value, groupId: ref('plant'), node: () => 'n3', copyAutomation: () => (id.value ? null : 'share') }))!
      await flush()
      studio.name.value = 'Copy'
      // A value asked for at the start is an input in the YAML, though no step uses tools.
      studio.addInput('reads')
      const slow = later<Automation>()
      api.createAutomation.mockReturnValue(slow.promise)
      const saving = studio.save()
      await flush()
      studio.applyPlan({ ...studio.plan.value, limits: { ...studio.plan.value.limits, cpu_cores: 7 } })
      const created = { ...source, automation_id: 'new', name: 'Copy', revision: 1, spec: api.createAutomation.mock.calls[0]![0].spec }
      slow.answer(created)
      await saving
      api.getAutomation.mockResolvedValue(created)
      id.value = 'new'
      await flush()

      expect(studio.loadState.value).toBe('ready')
      expect(studio.plan.value.limits.cpu_cores).toBe(7)
      expect(studio.planDirty.value).toBe(true)
      scope.stop()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('the first save of YAML with a mistake', () => {
  it('sends nothing and keeps the text as typed', async () => {
    for (const call of Object.values(api)) call.mockReset()
    api.listEdamFormats.mockResolvedValue({ items: [], next_cursor: null })
    const scope = effectScope()
    const studio = scope.run(() => useWorkflowStudio({ workflowId: () => null, groupId: ref('plant') }))!
    await flush()
    studio.apply(addStep(studio.model.value, { id: 'fastp', version: '1', title: 'fastp', inputs: [], outputs: [] }).model)
    const typed = `${studio.text.value}inputs: [reads\n`
    studio.setText(typed)
    expect(studio.syntaxError.value).not.toBeNull()
    studio.name.value = 'Trim'

    expect(await studio.save()).toBeNull()
    expect(api.createWorkflow).not.toHaveBeenCalled()
    expect(studio.text.value).toBe(typed)
    expect(studio.saveError.value).toBe('Fix listed errors before saving')
    scope.stop()
  })
})
