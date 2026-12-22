// What an applet built by hand consists of: its spec in applet.json, the steps a person goes through,
// and the grants its first request for approval asks for. The node serves static files only and its
// pages read no group data at open, so a chart or table shows the rows taken when it was released.
import type { AppletAccess, GrantsInput } from '@/lib/api/applets'

/** `app` is a whole web app with files of its own; the others are pages the builder writes. */
export type SpecKind = 'app' | 'chart' | 'table' | 'form'
export type ChartType = 'bar' | 'line' | 'scatter'

export interface TableSource {
  type: 'table'
  bucket: string
  ns: string
  table: string
}

/** A CSV or TSV file of a bucket of the group, read through the S3 session of the node that holds it. */
export interface FileSource {
  type: 'file'
  bucket: string
  key: string
  /** The node that holds the bucket; null is the connected node. */
  node: string | null
}

export interface ChartSpec {
  type: ChartType
  x: string
  y: string
  split?: string | null
}

export interface FormSpec {
  /** The bucket and folder its files go to; each visitor writes below its own folder. */
  bucket: string | null
  prefix: string
  /** The workflow version a submission starts, when one does. */
  start: { workflow_id: string; version: number } | null
  /** The workflow with an Applet trigger that a submission should start; it is linked on Settings. */
  automation?: string | null
  /** The fields a visitor fills in, by their labels. */
  fields: string[]
  /** How many files a visitor adds. */
  files: number
}

export interface AppletSpec {
  kind: SpecKind | null
  source: TableSource | FileSource | null
  chart: ChartSpec | null
  columns: string[]
  filters: string[]
  form: FormSpec | null
  /** Who may open it once approved; a new applet stays private until a request says otherwise. */
  access: AppletAccess
}

export const KIND_WORDS: Record<SpecKind, string> = {
  app: 'A web app',
  chart: 'A chart of a table',
  table: 'A table people can search',
  form: 'An upload form',
}

export type SpecStep = 'data' | 'look' | 'who' | 'name'

export const STEP_ORDER: readonly SpecStep[] = ['data', 'look', 'who', 'name']

export const STEP_NAMES: Record<SpecStep, string> = {
  data: 'Data',
  look: 'What people see',
  who: 'Access',
  name: 'Name',
}

/** The files a saved spec commits; applet.json holds the spec, the rest is made from it. */
export const SPEC_FILES = ['applet.json', 'index.html', 'style.css', 'app.js', 'data.json'] as const

export function newSpec(): AppletSpec {
  return { kind: null, source: null, chart: null, columns: [], filters: [], form: null, access: 'private' }
}

export function newForm(): FormSpec {
  return { bucket: null, prefix: 'uploads/', start: null, automation: null, fields: ['Sample name'], files: 1 }
}

/** The first step that still needs an answer; null when every step is answered. */
export function openStep(spec: AppletSpec, name: string): SpecStep | null {
  if (!spec.kind || (spec.kind !== 'form' && spec.kind !== 'app' && !spec.source)) return 'data'
  if (spec.kind === 'chart' && !spec.chart) return 'look'
  if (spec.kind === 'form' && !spec.form?.bucket) return 'look'
  return name.trim() ? null : 'name'
}

/** A name as an address: one DNS label of lower case letters, digits and hyphens. */
export function slugOf(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')
}

/** What the spec needs granted: where uploads go and what it starts. Its rows ship in its files. */
export function specGrants(spec: AppletSpec): GrantsInput {
  const form = spec.kind === 'form' ? spec.form : null
  return {
    read: [],
    references: [],
    submissions: form?.bucket ? { bucket: form.bucket, prefix: form.prefix } : null,
    start: form?.start ? { kind: 'workflow', workflow_id: form.start.workflow_id, version: form.start.version } : null,
  }
}

/** The spec as applet.json holds it. */
export function specText(spec: AppletSpec): string {
  return `${JSON.stringify(spec, null, 2)}\n`
}

/** A spec read back from applet.json; null when the file is no spec of this kind. */
export function readSpec(text: string): AppletSpec | null {
  try {
    const raw = JSON.parse(text) as Partial<AppletSpec>
    if (raw.kind !== null && raw.kind !== undefined && !(raw.kind in KIND_WORDS)) return null
    return { ...newSpec(), ...raw }
  } catch {
    return null
  }
}

/** What the builder wished for in applet.json: who may open it, the workflow its form starts and
 * where the form's files go. */
export interface SpecWishes {
  access: AppletAccess | null
  automation: string | null
  uploads?: { bucket: string; prefix: string } | null
}

const ACCESS_KINDS: readonly AppletAccess[] = ['private', 'group_members', 'public']

/** The wishes of an applet.json; a value of another kind reads as no wish. */
export function specWishes(text: string): SpecWishes {
  const spec = readSpec(text)
  const automation = spec?.form?.automation
  const form = spec?.kind === 'form' ? spec.form : null
  return {
    access: spec && ACCESS_KINDS.includes(spec.access) ? spec.access : null,
    automation: typeof automation === 'string' && automation ? automation : null,
    uploads: typeof form?.bucket === 'string' && form.bucket ? { bucket: form.bucket, prefix: typeof form.prefix === 'string' ? form.prefix : '' } : null,
  }
}

/** The first request of an applet that was never approved and waits for nothing. */
export function firstRequest(applet: { pending: unknown; versions: Array<{ approved_by: string | null }> }): boolean {
  return applet.pending === null && applet.versions.every((entry) => entry.approved_by === null)
}
