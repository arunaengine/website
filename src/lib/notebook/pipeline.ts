// A pipeline cell holds one ordinary job: the cell source is the request the
// shared task builder produced, so the same run can be read back into the small
// form the cell shows. Its outputs land in the notebook's workspace bucket.
import { buildRunTask, runExecutor, runResources } from '@/lib/runTask'
import { captureOutput } from '@/lib/tes'
import { gbToGib, gibToGb } from '@/lib/utils'
import { quoteCommand, tokenizeCommand } from '@/lib/shellwords'
import { defaultPlacement, isNativeBlocked, tesFormToExecutionRequest } from '@/lib/nativeSubmit'
import type { SubmitExecutionRequest } from '@/lib/jobs'

export interface PipelineOutputRow {
  /** Path inside the container the file is written to. */
  path: string
  /** Key it is stored under in the workspace bucket. */
  key: string
}

/** One stored file the step reads, mounted at a path in the container. */
export interface PipelineInputRow {
  bucket: string
  key: string
  path: string
  name: string
  /** The exact version to read; the current one without it. */
  version_id?: string
  /** The node that holds it; this node without it. */
  source_node_id?: string
}

export interface PipelineDraft {
  name: string
  image: string
  command: string
  cpuCores: string
  ramGb: string
  inputs: PipelineInputRow[]
  outputs: PipelineOutputRow[]
}

export interface PipelineContext {
  groupId: string
  workspaceBucket: string
  idempotencyKey: string
}

export function emptyPipelineDraft(): PipelineDraft {
  return { name: '', image: '', command: '', cpuCores: '1', ramGb: '2', inputs: [], outputs: [] }
}

/** Where a pipeline output lands by default: the mounted bucket folder. */
export function defaultOutputKey(path: string, prefix: string): string {
  const file = path.split('/').filter(Boolean).pop() ?? 'result'
  return `${prefix}${file}`
}

/** Where a picked object is mounted inside the container. */
export function defaultInputPath(name: string): string {
  return `/work/in/${name}`
}

export type PipelineMapping = { request: SubmitExecutionRequest } | { blocked: string }

export function pipelineRequest(draft: PipelineDraft, context: PipelineContext): PipelineMapping {
  const tokens = tokenizeCommand(draft.command)
  if (tokens.error) return { blocked: tokens.error }
  const bucket = context.workspaceBucket.trim()
  const task = buildRunTask({
    name: draft.name,
    description: '',
    groupId: context.groupId,
    idempotencyKey: context.idempotencyKey,
    executor: runExecutor({ image: draft.image, command: tokens.argv, env: [], workdir: '/work' }),
    inputs: draft.inputs
      .filter((row) => row.bucket.trim() && row.key.trim() && row.path.trim())
      .map((row) => ({
        name: row.name || row.key.split('/').filter(Boolean).pop() || 'input',
        url: `s3://${row.bucket.trim()}/${row.key.trim()}`,
        path: row.path.trim(),
        type: 'FILE' as const,
      })),
    outputs: draft.outputs
      .filter((row) => row.path.trim() && row.key.trim() && bucket)
      .map((row) => captureOutput(row.path.trim(), bucket, row.key.trim())),
    resources: runResources({ cpuCores: draft.cpuCores, ramGb: String(draft.ramGb).trim() ? gibToGb(Number(draft.ramGb)) : '', diskGb: '' }),
  })
  const nodes = new Map(draft.inputs.map((row) => [row.path.trim(), row.source_node_id]))
  const mapping = tesFormToExecutionRequest({
    groupId: context.groupId,
    task: { ...task, inputs: task.inputs?.map((input) => ({ ...input, source_node_id: nodes.get(input.path) })) },
    placement: {
      ...defaultPlacement(),
      inputs: Object.fromEntries(draft.inputs.flatMap((row) => row.version_id ? [[row.path.trim(), { mode: 'snapshot', versionId: row.version_id }]] : [])),
    },
    idempotencyKey: context.idempotencyKey,
  })
  if (isNativeBlocked(mapping)) return { blocked: mapping.blocked }
  // The node takes each name once, so files of one name are named by their whole path.
  const names = new Map<string, number>()
  for (const { dest_key } of mapping.request.inputs) names.set(dest_key, (names.get(dest_key) ?? 0) + 1)
  const inputs = mapping.request.inputs.map((input) =>
    names.get(input.dest_key) === 1 ? input : { ...input, dest_key: input.container_path?.replace(/^\//, '') ?? input.dest_key })
  // The cell works in the notebook's bucket, so its outputs land there.
  return { request: { ...mapping.request, inputs, workspace: { mode: 'existing', bucket } } }
}

/** Reads a stored pipeline cell back into the form it was built from. */
export function pipelineDraftFrom(source: string): PipelineDraft {
  const draft = emptyPipelineDraft()
  let request: Partial<SubmitExecutionRequest>
  try {
    request = JSON.parse(source || '{}') as Partial<SubmitExecutionRequest>
  } catch {
    return draft
  }
  draft.name = typeof request.name === 'string' ? request.name : ''
  draft.image = typeof request.image === 'string' ? request.image : ''
  draft.command = quoteCommand(Array.isArray(request.command) ? request.command.map((arg) => String(arg ?? '')) : [])
  draft.cpuCores = request.cpu_cores === undefined ? '' : String(request.cpu_cores)
  draft.ramGb = request.ram_bytes === undefined ? '' : String(gbToGib(request.ram_bytes / 1e9))
  draft.inputs = (Array.isArray(request.inputs) ? request.inputs : []).map((input) => ({
    bucket: String(input?.bucket ?? ''),
    key: String(input?.key ?? ''),
    path: String(input?.container_path ?? `/inputs/${input?.dest_key ?? ''}`),
    name: String(input?.dest_key ?? '').split('/').filter(Boolean).pop() ?? '',
    version_id: typeof input?.version_id === 'string' ? input.version_id : undefined,
    source_node_id: typeof input?.source_node_id === 'string' ? input.source_node_id : undefined,
  }))
  draft.outputs = (Array.isArray(request.outputs) ? request.outputs : []).map((output) => ({
    path: String(output?.container_path ?? ''),
    key: String(output?.dest_key ?? ''),
  }))
  return draft
}

export function pipelineSource(request: SubmitExecutionRequest): string {
  return JSON.stringify(request, null, 1)
}
