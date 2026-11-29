// The tool catalog under /compute/tools: group catalogs, extract from a workflow and suggest by ports.
import type { ExtractRequest, SuggestRequest, ToolSummary } from '../../src/lib/api/workflows'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { json, refuse } from '../router'
import type { Person } from '../world'
import { portFit, readDefinition, toolSummary, type ToolDefinition, type ToolRecord } from './catalog'
import { inspectComposed, inspectFiles } from './check'
import { edamFormats } from './edam'
import { readSource } from './sources'
import { canChange, canWrite, cursorPage, requireUlid, versionOf, visibleWorkflow, workflowArea } from './store'

export const toolRoutes: Record<string, Handler> = {
  'GET /compute/tools': listTools,
  'GET /compute/edam/formats': edamFormats,
  'POST /compute/tools': createTool,
  'GET /compute/tools/{tool_id}/versions/{version}': (context) => {
    const person = signedIn(context)
    const tool = readableCopies(context, person)[0] ?? refuse(404, 'Not found')
    return json({ ...toolSummary(tool), definition: tool.definition })
  },
  'DELETE /compute/tools/{tool_id}/versions/{version}': (context) => {
    const person = signedIn(context)
    const copies = readableCopies(context, person)
    if (!copies.length) refuse(404, 'Not found')
    const own = copies.filter((tool) => canChange(person, context.state, tool.groupId))
    if (!own.length) refuse(403, 'Forbidden')
    const area = workflowArea(context.state)
    area.tools = area.tools.filter((tool) => !own.includes(tool))
    context.state.changed()
    return new Response(null, { status: 204 })
  },
  'POST /compute/tools/extract': extractTools,
  'POST /compute/tools/suggest': suggestTools,
}

function readableTools(context: Context, person: Person): ToolRecord[] {
  return workflowArea(context.state).tools.filter((tool) => canWrite(person, context.state, tool.groupId))
}

// When several groups hold the tool version, the first readable group in id order answers.
function readableCopies(context: Context, person: Person): ToolRecord[] {
  return readableTools(context, person)
    .filter((tool) => tool.definition.id === context.params.tool_id && tool.definition.version === context.params.version)
    .sort((left, right) => (left.groupId < right.groupId ? -1 : 1))
}

function listTools(context: Context): Response {
  const person = signedIn(context)
  const query = context.url.searchParams
  const groupId = query.get('group_id')
  if (groupId) {
    requireUlid(groupId, 'group_id')
    if (!canWrite(person, context.state, groupId)) refuse(403, 'Forbidden')
  }
  const language = query.get('language')
  const format = query.get('format')
  const curation = query.get('curation')
  const words = (query.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const formatsOf = (tool: ToolDefinition) => [
    ...tool.inputs.flatMap((port) => port.formats ?? []),
    ...tool.outputs.flatMap((port) => (port.format && 'terms' in port.format ? port.format.terms : [])),
  ]
  const items = readableTools(context, person)
    .filter((tool) => !groupId || tool.groupId === groupId)
    .filter((tool) => !language || tool.definition.source.kind === language)
    .filter((tool) => !format || formatsOf(tool.definition).includes(format))
    .filter((tool) => !curation || tool.definition.curation === curation)
    .filter((tool) => words.every((word) => `${tool.definition.id} ${tool.definition.title} ${tool.definition.description ?? ''}`.toLowerCase().includes(word)))
    .sort((left, right) => `${left.definition.id}/${left.definition.version}/${left.groupId}` < `${right.definition.id}/${right.definition.version}/${right.groupId}` ? -1 : 1)
    .map(toolSummary)
  return json(cursorPage(items, context.url))
}

async function createTool(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<{ group_id?: string; definition?: unknown }>(context)
  requireUlid(body.group_id ?? '', 'group_id')
  if (!canChange(person, context.state, body.group_id!)) refuse(403, 'Forbidden')
  const definition = readDefinition(body.definition) ?? refuse(400, 'the definition needs id, version and title')
  const area = workflowArea(context.state)
  if (area.tools.some((tool) => tool.groupId === body.group_id && tool.definition.id === definition.id && tool.definition.version === definition.version)) {
    refuse(409, `the group's catalog holds ${definition.id} ${definition.version} already`)
  }
  const tool = { groupId: body.group_id!, definition }
  area.tools.push(tool)
  context.state.changed()
  return json(toolSummary(tool), 201)
}

async function extractTools(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<ExtractRequest>(context)
  requireUlid(body.group_id ?? '', 'group_id')
  if (!(body.save ? canChange : canWrite)(person, context.state, body.group_id)) refuse(403, 'Forbidden')
  const area = workflowArea(context.state)
  const catalog = area.tools.filter((tool) => tool.groupId === body.group_id)
  const source = body.source ?? refuse(400, 'name the source of the tools')
  let tools: ToolSummary[]
  let diagnostics
  if ('workflow' in source) {
    requireUlid(source.workflow.workflow_id, 'workflow_id')
    const version = versionOf(visibleWorkflow(context, person, source.workflow.workflow_id), source.workflow.version)
    tools = version.inspection.tools
    diagnostics = version.inspection.check.diagnostics.filter((entry) => entry.severity === 'error')
  } else if ('git' in source) {
    readSource(context, person, { git: source.git }, source.language)
    refuse(400, 'Git sources are not read here')
  } else {
    if (!source.files?.some((file) => file.path === source.entrypoint)) refuse(400, `the entry file ${source.entrypoint} is not among the files`)
    const inspection = source.language === 'uwe' ? inspectComposed(source.files.find((file) => file.path === source.entrypoint)!.content, catalog) : inspectFiles(source.language, source.files, source.entrypoint, '1')
    tools = inspection.tools
    diagnostics = inspection.check.diagnostics.filter((entry) => entry.severity === 'error')
  }
  const found = { severity: 'info' as const, message: tools.length === 1 ? 'one tool found' : `${tools.length} tools found` }
  if (body.save) {
    for (const tool of tools) {
      const definition: ToolDefinition = { id: tool.tool_id, version: tool.version, title: tool.title, description: tool.description ?? undefined, curation: tool.curation ?? 'unchecked', source: { kind: tool.language ?? 'other', address: `${tool.tool_id}/${tool.version}/` }, inputs: tool.inputs, outputs: tool.outputs, operations: tool.operations ?? [] }
      area.tools = area.tools.filter((entry) => !(entry.groupId === body.group_id && entry.definition.id === tool.tool_id && entry.definition.version === tool.version))
      area.tools.push({ groupId: body.group_id, definition })
    }
    context.state.changed()
  }
  return json({ tools: tools.map((tool) => ({ ...tool, group_id: body.save ? body.group_id : tool.group_id ?? null })), diagnostics: [found, ...diagnostics] })
}

async function suggestTools(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<SuggestRequest>(context)
  if (body.group_id) {
    requireUlid(body.group_id, 'group_id')
    if (!canWrite(person, context.state, body.group_id)) refuse(403, 'Forbidden')
  }
  if (body.direction !== 'next' && body.direction !== 'previous') refuse(400, 'direction is next or previous')
  if (body.kind === undefined) refuse(400, 'name the kind of the port')
  const seen = new Set<string>()
  const suggestions = readableTools(context, person)
    .filter((tool) => !body.group_id || tool.groupId === body.group_id)
    .flatMap((tool) => {
      const key = `${tool.definition.id}/${tool.definition.version}`
      const fit = seen.has(key) ? null : portFit(tool.definition, { direction: body.direction, kind: body.kind, formats: body.formats ?? [] })
      if (!fit) return []
      seen.add(key)
      return [{ tool: toolSummary(tool), ...fit }]
    })
    .sort((left, right) => (left.fit === right.fit ? (left.tool.title < right.tool.title ? -1 : 1) : left.fit === 'fits' ? -1 : 1))
    .slice(0, Math.max(1, Math.min(50, body.limit ?? 10)))
  return json({ suggestions })
}
