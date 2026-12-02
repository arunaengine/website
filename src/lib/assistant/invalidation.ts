// What a finished assistant tool call changed in the realm, so the portal lists of those topics
// read again. Read-only tools and the editor tools, which only change an unsaved draft, are absent.
import type { PortalEventTopic } from '@/composables/usePortalEvents'

export interface ToolInvalidation {
  topics: PortalEventTopic[]
  /** The dashboard tiles count what the call changed. */
  bumpDashboard: boolean
}

const DATASETS: ToolInvalidation = { topics: ['datasets', 'usage'], bumpDashboard: true }
const PROFILES: ToolInvalidation = { topics: ['profiles'], bumpDashboard: true }
const BUCKETS: ToolInvalidation = { topics: ['buckets', 'usage'], bumpDashboard: true }
const OBJECTS: ToolInvalidation = { topics: ['objects', 'usage'], bumpDashboard: true }
const RUNS: ToolInvalidation = { topics: ['runs'], bumpDashboard: true }
const WORKFLOWS: ToolInvalidation = { topics: ['workflows'], bumpDashboard: false }
const AUTOMATIONS: ToolInvalidation = { topics: ['automations'], bumpDashboard: false }
const APPLETS: ToolInvalidation = { topics: ['applets'], bumpDashboard: false }
const NOTEBOOKS: ToolInvalidation = { topics: ['notebooks'], bumpDashboard: false }

const TOOLS: Record<string, ToolInvalidation> = {
  create_dataset: DATASETS,
  update_dataset: DATASETS,
  replace_dataset: DATASETS,
  delete_dataset: DATASETS,
  create_profile: PROFILES,
  update_profile: PROFILES,
  create_bucket: BUCKETS,
  write_object: OBJECTS,
  delete_object: OBJECTS,
  copy_object: OBJECTS,
  move_object: OBJECTS,
  run_script: RUNS,
  submit_job: RUNS,
  submit_run: RUNS,
  cancel_job: RUNS,
  start_workflow_run: RUNS,
  cancel_workflow_run: RUNS,
  resume_workflow_run: RUNS,
  repeat_workflow_run: RUNS,
  create_workflow: WORKFLOWS,
  publish_workflow_version: WORKFLOWS,
  automation_create: AUTOMATIONS,
  automation_update: AUTOMATIONS,
  automation_pause: AUTOMATIONS,
  automation_resume: AUTOMATIONS,
  automation_delete: AUTOMATIONS,
  automation_request_approval: AUTOMATIONS,
  automation_start: { topics: ['automations', 'runs'], bumpDashboard: true },
  applet_create: APPLETS,
  applet_build: APPLETS,
  applet_commit: APPLETS,
  applet_release: APPLETS,
  applet_pause: APPLETS,
  applet_resume: APPLETS,
  applet_keep_draft: APPLETS,
  applet_delete_draft: APPLETS,
  applet_request_approval: APPLETS,
  start_session: NOTEBOOKS,
  end_session: NOTEBOOKS,
  run_cell: NOTEBOOKS,
}

/** What a tool changes when it succeeds; null for a tool that changes nothing stored. */
export function toolInvalidation(name: string): ToolInvalidation | null {
  return Object.hasOwn(TOOLS, name) ? TOOLS[name] : null
}

/** A finished call that changed something: not denied, and its output is no `{ error }` answer. */
export function toolSucceeded(output: unknown): boolean {
  return !(typeof output === 'object' && output !== null && 'error' in output)
}
