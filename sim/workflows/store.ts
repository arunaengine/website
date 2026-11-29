// What the workflows area keeps: the registry, the tool catalog, runs and automations, made from the seed.
// It lives in `state.area('workflows')`, so a reset drops every write and seeds again.
import type { SourceFile, WorkflowLanguage, WorkflowVisibility } from '../../src/lib/api/workflows'
import type { Context } from '../context'
import { hashParts } from '../random'
import { refuse } from '../router'
import type { SimState } from '../state'
import type { Person } from '../world'
import type { AutomationEntry, FiringEntry, KeptEntry } from './automations'
import type { ToolRecord } from './catalog'
import type { Inspection } from './check'
import type { RunEntry } from './runs'
import { seedArea } from './seed'

export interface VersionEntry {
  number: number
  language: WorkflowLanguage
  entrypoint: string
  files: SourceFile[]
  uweYaml: string | null
  commit: string | null
  digest: string
  createdAtMs: number
  createdBy: string
  message: string | null
  inspection: Inspection
}

export interface WorkflowEntry {
  id: string
  groupId: string
  name: string
  description: string | null
  language: WorkflowLanguage
  visibility: WorkflowVisibility
  createdBy: string
  createdAtMs: number
  updatedAtMs: number
  versions: VersionEntry[]
  automationId: string | null
}

export interface WorkflowArea {
  workflows: WorkflowEntry[]
  tools: ToolRecord[]
  runs: RunEntry[]
  /** Starts by `Idempotency-Key`, with the request they started, so a retry answers the same run. */
  starts: Map<string, { runId: string; request: string }>
  automations: AutomationEntry[]
  firings: FiringEntry[]
  kept: KeptEntry[]
}

export function workflowArea(state: SimState): WorkflowArea {
  return state.area('workflows', () => seedArea(state))
}

/** READ on the group's workflows: every member, the viewer role included. */
export function canWrite(person: Person, state: SimState, groupId: string): boolean {
  return Boolean(state.world.groups.find((group) => group.id === groupId)?.members.includes(person.id))
}

/** WRITE on the group's workflows: the node's admin and user roles grant it below meta. */
export function canChange(person: Person, state: SimState, groupId: string): boolean {
  const group = state.world.groups.find((entry) => entry.id === groupId)
  return Boolean(group?.members.includes(person.id) && !group.viewers.includes(person.id))
}

export function canRead(person: Person, state: SimState, workflow: WorkflowEntry): boolean {
  return workflow.visibility === 'public' || canWrite(person, state, workflow.groupId)
}

/** The workflow the caller sees, or 404 as the node answers for one it does not. */
export function visibleWorkflow(context: Context, person: Person, id: string): WorkflowEntry {
  const workflow = workflowArea(context.state).workflows.find((entry) => entry.id === id)
  if (!workflow || !canRead(person, context.state, workflow)) refuse(404, 'Not found')
  return workflow
}

export function requireUlid(text: string, name: string) {
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(text)) refuse(400, `${name} is not a ULID`)
}

export function versionOf(workflow: WorkflowEntry, text: string): VersionEntry {
  const number = Number(text)
  return workflow.versions.find((entry) => entry.number === number && String(number) === text) ?? refuse(404, 'Not found')
}

/** A sha256-shaped digest of the text, the same on every run. */
export function digestOf(...parts: Array<string | number>): string {
  return `sha256:${Array.from({ length: 8 }, (_, index) => hashParts(index, ...parts).toString(16).padStart(8, '0')).join('')}`
}

/** The page of a cursor listing: the cursor is the offset, as the node's cursors are opaque. */
export function cursorPage<T>(items: T[], url: URL): { items: T[]; next_cursor: string | null; total: number } {
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 50))
  const offset = Math.max(0, Number(url.searchParams.get('cursor')) || 0)
  const page = items.slice(offset, offset + limit)
  return { items: page, next_cursor: offset + limit < items.length ? String(offset + limit) : null, total: items.length }
}

/** The run that wrote an object version, for the file origin of the Data area. */
export function producedBy(state: SimState, versionId: string): { runId: string; startedBy: string } | null {
  const run = workflowArea(state).runs.find((entry) => entry.delivered?.some((file) => file.version_id === versionId))
  return run ? { runId: run.id, startedBy: run.createdBy } : null
}
