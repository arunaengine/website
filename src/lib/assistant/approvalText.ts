// What an approval says before a tool call may run: the thing with its action and name, the facts, the
// content and what cannot be undone. Everything comes from the call or from what the portal holds; text of
// the call is data from a model and is only ever shown as text, never as a word of the portal.
import { Call, EMPTY_PORTAL, isFields, lastPart, NOTHING_READ, type ApprovalText, type Description, type Portal, type Stored } from './approvalCall'
import { DESK_TOOLS, FORM_TOOLS, plainFields } from './approvalForms'
import { NODE_TOOLS } from './approvalNode'
import { isErrorAnswer, toolWords } from './callSummary'
import type { ApprovalRequest, CallAbout, ToolCallView } from './types'
import { cleanValue } from './untrusted'

export type { ApprovalContent, ApprovalFact, ApprovalFile, ApprovalText, Portal, Stored } from './approvalCall'
export { EMPTY_PORTAL, NOTHING_READ } from './approvalCall'

const MOST_FIELDS = 8
const TAKES_AWAY = /(?:^|_)(?:delete|remove|purge|drop|destroy|erase|wipe)(?:_|$)/

type Asked = Pick<ApprovalRequest, 'name' | 'input' | 'title' | 'changes' | 'destructive'>

const describe = (name: string): Description | null =>
  Object.hasOwn(NODE_TOOLS, name) ? NODE_TOOLS[name]! : Object.hasOwn(FORM_TOOLS, name) ? FORM_TOOLS[name]! : null

function callOf(asked: Pick<Asked, 'input'>, portal: Portal, stored: Stored): Call {
  return new Call(isFields(asked.input) ? asked.input : {}, portal, stored)
}

/** The action of a call with the name of its thing; a tool without words of its own keeps its name as words. */
export function aboutCall(asked: Asked, portal: Portal = EMPTY_PORTAL, stored: Stored = NOTHING_READ): CallAbout {
  if (DESK_TOOLS.has(asked.name)) return { thing: 'desk', action: cleanValue(asked.title ?? 'Change the Desk', 160) }
  const words = describe(asked.name)
  if (!words) return { thing: 'tool', action: toolWords(asked.name) }
  const [thing, action, name] = words.about(callOf(asked, portal, stored))
  // The card puts the name in quotation marks, so one of its own could end the name early.
  const clean = cleanValue(name ?? '', 160).replace(/[“”]/g, '"')
  return { thing, action, ...(clean ? { name: clean } : {}) }
}

/** All an approval says about one call. */
export function approvalText(asked: Asked, portal: Portal = EMPTY_PORTAL, stored: Stored = NOTHING_READ): ApprovalText {
  const about = aboutCall(asked, portal, stored)
  const call = callOf(asked, portal, stored)
  const words = describe(asked.name)
  const changes = (asked.changes ?? []).map((line) => cleanValue(line, 600)).filter(Boolean)
  const base = { about, facts: [], filesLabel: 'Files', files: [], changes }
  if (changes.length) return { ...base, danger: false }
  if (words) {
    const danger = typeof words.danger === 'function' ? words.danger(call) : words.danger === true
    return { ...base, danger, ...words.say?.(call) }
  }
  const danger = asked.destructive === true || TAKES_AWAY.test(asked.name)
  return { ...base, danger, facts: plainFields(call, MOST_FIELDS), ...(danger ? { warning: 'The portal cannot tell whether this can be undone.' } : {}) }
}

const ID = /^[\w.@-]{1,120}$/

export type CallResult = { label: string; to: { name: string; params?: Record<string, string>; query?: Record<string, string>; hash?: string } } | { label: string; bucket: string; key: string }

/** The page of what a finished call made, where its answer names one; null otherwise. */
export function callResult(call: Pick<ToolCallView, 'name' | 'output'>): CallResult | null {
  if (!isFields(call.output) || isErrorAnswer(call.output)) return null
  const output = isFields(call.output.copied) ? call.output.copied : call.output
  const id = (name: string) => (typeof output[name] === 'string' && ID.test(output[name]) ? output[name] : '')
  if (call.name === 'delete_dataset' || call.name === 'delete_object') return null
  if (id('document_id')) return { label: 'Open dataset', to: { name: 'dataset', params: { id: id('document_id') } } }
  if (id('job_id')) return { label: 'Open run', to: { name: 'compute', query: { tab: 'monitor', run: id('job_id') }, hash: '#monitor-runs' } }
  if (id('run_id')) return { label: 'Open run', to: { name: 'workflow-run', params: { runId: id('run_id') } } }
  if (call.name === 'create_workflow' && id('workflow_id')) return { label: 'Open workflow', to: { name: 'workflow-detail', params: { workflowId: id('workflow_id') } } }
  if (call.name === 'applet_create' && id('applet_id')) return { label: 'Open applet', to: { name: 'applet', params: { appletId: id('applet_id') } } }
  const [bucket, key] = [id('bucket') || id('dest_bucket') || (call.name === 'create_bucket' ? id('name') : ''), output.key ?? output.dest_key]
  if (!bucket) return null
  if (typeof key !== 'string' || !key) return call.name === 'create_bucket' ? { label: 'Open bucket', to: { name: 'bucket', params: { bucketId: bucket } } } : null
  if (key.endsWith('/')) return { label: 'Open folder', to: { name: 'bucket', params: { bucketId: bucket }, query: { prefix: key } } }
  return lastPart(key) ? { label: 'Open file', bucket, key } : null
}
