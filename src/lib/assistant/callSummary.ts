// A tool call in plain words: what the assistant did or does now, in the portal's own words, with what
// a call names as quoted data. Several quiet steps read as one sentence.
import { errorMessage } from '@/lib/utils'
import type { CallAbout, ToolCallView } from './types'
import { cleanValue } from './untrusted'

/** The verb a change starts with, as it runs and once it ran. The longest one that fits wins. */
const VERBS: Record<string, [doing: string, done: string]> = {
  Add: ['Adding', 'Added'],
  Apply: ['Applying', 'Applied'],
  Ask: ['Asking', 'Asked'],
  Build: ['Building', 'Built'],
  Cancel: ['Canceling', 'Canceled'],
  Capture: ['Capturing', 'Captured'],
  Change: ['Changing', 'Changed'],
  Choose: ['Choosing', 'Chose'],
  Clear: ['Clearing', 'Cleared'],
  Connect: ['Connecting', 'Connected'],
  Copy: ['Copying', 'Copied'],
  Create: ['Creating', 'Created'],
  Delete: ['Deleting', 'Deleted'],
  Describe: ['Describing', 'Described'],
  Edit: ['Editing', 'Edited'],
  End: ['Ending', 'Ended'],
  Erase: ['Erasing', 'Erased'],
  Fill: ['Filling', 'Filled'],
  Grant: ['Granting', 'Granted'],
  Import: ['Importing', 'Imported'],
  Keep: ['Keeping', 'Kept'],
  Make: ['Making', 'Made'],
  Move: ['Moving', 'Moved'],
  'Move or size': ['Moving or sizing', 'Moved or sized'],
  Name: ['Naming', 'Named'],
  Open: ['Opening', 'Opened'],
  Pause: ['Pausing', 'Paused'],
  Publish: ['Publishing', 'Published'],
  Purge: ['Purging', 'Purged'],
  Release: ['Releasing', 'Released'],
  Remove: ['Removing', 'Removed'],
  Rename: ['Renaming', 'Renamed'],
  Repeat: ['Repeating', 'Repeated'],
  Replace: ['Replacing', 'Replaced'],
  Restart: ['Restarting', 'Restarted'],
  Resume: ['Resuming', 'Resumed'],
  Revoke: ['Revoking', 'Revoked'],
  Run: ['Running', 'Ran'],
  Save: ['Saving', 'Saved'],
  Send: ['Sending', 'Sent'],
  Set: ['Setting', 'Set'],
  Share: ['Sharing', 'Shared'],
  Start: ['Starting', 'Started'],
  Stop: ['Stopping', 'Stopped'],
  Submit: ['Submitting', 'Submitted'],
  'Take back': ['Taking back', 'Took back'],
  Tidy: ['Tidying', 'Tidied'],
  Undo: ['Undoing', 'Undid'],
  Update: ['Updating', 'Updated'],
  Upload: ['Uploading', 'Uploaded'],
  Use: ['Using', 'Used'],
  Write: ['Writing', 'Wrote'],
}

/** Tools whose name starts like a change and that change nothing, and the other way round. */
const QUIET = new Set(['run_sql_preview', 'describe_table'])
const CHANGES = new Set([
  'interrupt_session', 'query_sql', 'wire_workflow_ports', 'bind_workflow_secret', 'manage_desk_layout',
  'automation_request_approval', 'applet_request_approval', 'applet_commit',
])
const FAMILIES = new Set(['automation', 'applet'])

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const small = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** The name of a tool the portal has no words for, read as words: "delete_widget" as "Delete widget". */
export function toolWords(name: string): string {
  return capital(cleanValue(name.replace(/[_-]+/g, ' '), 60))
}

/** True when the tool name reads as an action that changes something. */
export function isWriteAction(name: string): boolean {
  if (QUIET.has(name)) return false
  const parts = name.split('_')
  const verb = FAMILIES.has(parts[0]!) ? parts[1] : parts[0]
  return CHANGES.has(name) || verb === 'propose' || Object.hasOwn(VERBS, capital(verb ?? ''))
}

export type ChangeState = 'ask' | 'doing' | 'done' | 'failed'

/** What a change is called while it waits, runs, is done or failed; the name of the thing goes beside it. */
export function changeWords(about: Pick<CallAbout, 'action'>, state: ChangeState): string {
  const { action } = about
  if (state === 'ask') return action
  if (state === 'failed') return `Could not ${small(action)}`
  const verb = Object.keys(VERBS).filter((entry) => action === entry || action.startsWith(`${entry} `)).sort((a, b) => b.length - a.length)[0]
  return verb ? `${VERBS[verb]![state === 'doing' ? 0 : 1]}${action.slice(verb.length)}` : action
}

type StepVerb = 'read' | 'search' | 'check' | 'count' | 'run' | 'draw' | 'follow' | 'use'
const STEP_VERBS: Record<StepVerb, [doing: string, done: string]> = {
  read: ['Reading', 'Read'],
  search: ['Searching', 'Searched'],
  check: ['Checking', 'Checked'],
  count: ['Counting', 'Counted'],
  run: ['Running', 'Ran'],
  draw: ['Drawing', 'Drew'],
  follow: ['Following', 'Follows'],
  use: ['Using', 'Used'],
}

type Fields = Record<string, unknown>
const quoted = (value: unknown) => (typeof value === 'string' && value.trim() ? `“${cleanValue(value, 60).replace(/[“”]/g, '"')}”` : '')
const fileName = (value: unknown) => (typeof value === 'string' ? quoted(value.split('/').filter(Boolean).at(-1)) : '')
const of = (words: string, name: string) => (name ? `${words} of ${name}` : words)
const about = (words: string, name: string) => (name ? `${words} ${name}` : words)

/** What each reading tool of the node, the open forms and the portal looks at. */
const STEPS: Record<string, [StepVerb, string | ((input: Fields) => string)]> = {
  whoami: ['read', 'your account'],
  list_groups: ['read', 'your groups'],
  get_group: ['read', 'a group'],
  list_group_members: ['read', 'the members of a group'],
  get_group_usage: ['read', 'the storage of a group'],
  get_realm_info: ['read', 'the realm'],
  get_node_info: ['read', 'this node'],
  count_datasets: ['count', 'your datasets'],
  list_buckets: ['read', 'your buckets'],
  get_bucket_usage: ['read', (input) => of('the size', quoted(input.bucket))],
  get_bucket_metadata: ['read', (input) => of('the description', quoted(input.bucket))],
  list_tables: ['read', (input) => of('the tables', quoted(input.bucket))],
  describe_table: ['read', 'the columns of a table'],
  list_objects: ['read', (input) => of('the files', quoted(input.bucket))],
  read_object: ['read', (input) => fileName(input.key) || 'a file'],
  stat_object: ['read', (input) => of('the details', fileName(input.key) || 'a file')],
  inspect_file: ['read', (input) => fileName(input.key) || 'a file'],
  aggregate_objects: ['count', (input) => of('the files', quoted(input.bucket))],
  search: ['search', (input) => about('for', quoted(input.q))],
  search_datasets: ['search', (input) => about('datasets for', quoted(input.q))],
  sparql_query: ['search', 'the datasets with a query'],
  find_references: ['search', 'what uses a dataset'],
  list_profiles: ['read', 'the profiles'],
  get_profile: ['read', 'a profile'],
  get_dataset: ['read', 'a dataset'],
  validate_dataset: ['check', 'the dataset'],
  list_runtimes: ['read', 'the runtimes'],
  list_session_runtimes: ['read', 'the notebook runtimes'],
  read_cell_outputs: ['read', 'the output of a cell'],
  list_jobs: ['read', 'your runs'],
  get_job: ['read', 'a run'],
  list_job_outputs: ['read', 'the results of a run'],
  list_sessions: ['read', 'the notebook sessions'],
  list_notebooks: ['read', 'your notebooks'],
  list_plugins: ['read', 'the plugins'],
  list_plugin_installs: ['read', 'the installed plugins'],
  list_user_secrets: ['read', 'the names of your secrets'],
  list_group_secrets: ['read', 'the names of the group secrets'],
  list_workflows: ['read', 'your workflows'],
  inspect_workflow: ['read', 'a workflow'],
  validate_workflow: ['check', 'the workflow'],
  plan_workflow_run: ['check', 'the plan of a workflow run'],
  get_workflow_run: ['read', 'a workflow run'],
  explain_workflow_task: ['read', 'a step of a workflow run'],
  read_task_logs: ['read', 'the log of a step'],
  list_workflow_runs: ['read', 'the workflow runs'],
  list_workflow_tools: ['read', 'the tools for workflows'],
  automation_get: ['read', 'a workflow'],
  automation_list: ['read', 'the workflows that start by themselves'],
  automation_check: ['check', 'a workflow'],
  automation_list_firings: ['read', 'the starts of a workflow'],
  automation_get_firing: ['read', 'a start of a workflow'],
  applet_get: ['read', 'an applet'],
  applet_source: ['read', 'the files of an applet'],
  applet_list: ['read', 'your applets'],
  applet_catalogue: ['read', 'the applet catalog'],
  applet_drafts: ['read', 'the drafts of an applet'],
  read_entity: ['read', 'an item of the dataset'],
  crate_summary: ['read', 'the open dataset'],
  list_parts: ['read', 'the files of the dataset'],
  validate: ['check', 'the dataset'],
  read_profile: ['read', 'the rules of the profile'],
  read_run_form: ['read', 'the run form'],
  read_profile_form: ['read', 'the open profile'],
  search_profile_terms: ['search', (input) => about('terms for', quoted(input.query))],
  read_notebook: ['read', 'the notebook'],
  list_notebook_files: ['read', 'the files of the notebook'],
  read_notebook_outputs: ['read', 'the output of a cell'],
  read_workflow_draft: ['read', 'the open workflow'],
  list_workflow_choices: ['read', 'what a workflow can use'],
  find_workflow_tools: ['search', (input) => about('tools for', quoted(input.text))],
  check_workflow_draft: ['check', 'the open workflow'],
  read_applet_draft: ['read', 'the open applet'],
  list_applet_choices: ['read', 'what an applet can use'],
  find_applet_files: ['search', (input) => of('the tables', quoted(input.bucket))],
  read_applet_file: ['read', (input) => fileName(input.path) || 'a file of the applet'],
  read_workbench: ['read', 'the Workbench'],
  read_desk: ['read', 'the Desk'],
  list_desk_choices: ['read', 'what the Desk can show'],
  read_desk_source: ['read', 'the columns of a source'],
  find_desk_files: ['search', (input) => of('the files', quoted(input.bucket))],
  read_sql_context: ['read', 'the open query'],
  run_sql_preview: ['run', 'the open query'],
  read_workflow_launch: ['read', 'the launch form'],
  watch_progress: ['follow', (input) => (input.kind === 'sync' ? 'a sync' : 'a run')],
  web_search: ['search', 'the web'],
  show_table: ['draw', 'a table'],
  show_chart: ['draw', 'a chart'],
  show_stats: ['draw', 'the figures'],
  show_crate: ['draw', 'a dataset'],
  show_job: ['draw', 'a run'],
  show_object: ['draw', 'a file'],
  show_tree: ['draw', 'a listing'],
  show_timeline: ['draw', 'a timeline'],
  show_code: ['draw', 'code'],
  show_diff: ['draw', 'a comparison'],
  show_list: ['draw', 'a list'],
  show_artifact: ['read', 'a file'],
  show_html_figure: ['read', 'a figure of a report'],
  recommend_actions: ['draw', 'the next steps'],
  ask_question: ['use', 'a question'],
}

const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The verb and the object of one quiet step; a reading tool without words of its own keeps its name. */
function stepOf(call: Pick<ToolCallView, 'name' | 'input'>): [StepVerb, string] {
  const known = Object.hasOwn(STEPS, call.name) ? STEPS[call.name] : undefined
  if (known) return [known[0], typeof known[1] === 'string' ? known[1] : known[1](isRecord(call.input) ? call.input : {})]
  const rest = /^(?:list|get|read)_(\w+)$/.exec(call.name)?.[1]
  return rest ? ['read', cleanValue(rest.replace(/_/g, ' '), 60)] : ['use', `the tool ${quoted(call.name)}`]
}

/** One quiet step, such as "Reading your buckets" while it runs and "Read your buckets" after. */
export function stepWords(call: Pick<ToolCallView, 'name' | 'input'>, doing = false): string {
  const [verb, object] = stepOf(call)
  return `${STEP_VERBS[verb][doing ? 0 : 1]} ${object}`.trim()
}

/** Several quiet steps as one sentence: "Read your groups and your buckets, searched for “soil”". */
export function stepsSentence(calls: ReadonlyArray<Pick<ToolCallView, 'name' | 'input'>>): string {
  const parts: Array<{ verb: StepVerb; objects: string[] }> = []
  for (const call of calls) {
    const [verb, object] = stepOf(call)
    const last = parts.at(-1)
    if (last?.verb === verb) { if (!last.objects.includes(object)) last.objects.push(object) }
    else parts.push({ verb, objects: [object] })
  }
  const joined = parts.map(({ verb, objects }) => {
    const list = objects.length > 2 ? `${objects.slice(0, -1).join(', ')} and ${objects.at(-1)}` : objects.join(' and ')
    return `${STEP_VERBS[verb][1]} ${list}`.trim()
  })
  return joined.map((part, index) => (index ? small(part) : part)).join(', ')
}

const ERROR_FIELDS = new Set(['error', 'code'])

/** True for the answer of a call that did not do its work. A run that was read and that failed carries an error too, beside its other facts. */
export function isErrorAnswer(output: unknown): output is { error: string } {
  return isRecord(output) && typeof output.error === 'string' && Object.keys(output).every((name) => ERROR_FIELDS.has(name))
}

/** True for a call that ended without doing its work: it threw, or its answer is only an error. */
export function callFailed(call: ToolCallView): boolean {
  return call.state === 'error' || (call.state === 'done' && isErrorAnswer(call.output))
}

const WRAPPED = /^(?:The request failed|The request was refused|The tool reported an error): (".*")$/s
const NEXT: Array<[RegExp, string]> = [
  [/not authori[sz]ed|forbidden|permission|not allowed|access denied/i, 'Ask a group admin for access.'],
  [/not found|does not exist|no such|\bno entity\b/i, 'Check its name and place, then ask again.'],
  [/conflict|changed (?:meanwhile|since|while)|precondition|moved on|read the .* again/i, 'It changed meanwhile, so ask again.'],
  [/quota|too large|too many|limit/i, 'Make room or ask for less.'],
  [/unavailable|timed? ?out|network|fetch/i, 'Try again in a moment.'],
]

/** Why a call failed, as cleaned data without the frame made for the model, and what a person can do now. */
export function failureText(call: ToolCallView): { why: string; next: string } {
  const given = call.error ?? (isRecord(call.output) ? call.output.error : undefined)
  let text = typeof given === 'string' ? given : given === undefined ? '' : errorMessage(given)
  // The answer of a server comes quoted, and often as JSON inside of that.
  for (let depth = 0; depth < 3; depth += 1) {
    const inner = WRAPPED.exec(text.trim())?.[1] ?? (/^\s*[{"]/.test(text) ? text : null)
    if (inner === null) break
    try {
      const parsed: unknown = JSON.parse(inner)
      const next = typeof parsed === 'string' ? parsed : isRecord(parsed) ? parsed.error ?? parsed.message : null
      if (typeof next !== 'string') break
      text = next
    } catch {
      break
    }
  }
  const why = cleanValue(text, 300) || 'No reason was given'
  return { why, next: NEXT.find(([words]) => words.test(why))?.[1] ?? 'Say below how to go on.' }
}
