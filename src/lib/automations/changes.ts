// What an approval would grant, from the node's diff, in plain lines grouped by what they touch:
// lines with + are new, lines with - go away. A review dialog of any page renders these.
import type { Automation, AutomationDiff, AutomationLimits, EffectiveLimits, LimitKey } from '@/lib/api/automations'
import { LIMIT_GROUPS, limitValue } from './limits'
import { isNodePath } from './plan'
import { AUDIENCE_WORDS, conditionSummary, limitConditions, limitConditionText, STEP_NAMES, triggerSummary, type Names } from './words'

export interface ChangeLine {
  sign: '+' | '-' | ''
  text: string
  /** The full text when `text` is shortened. */
  full?: string
}

export interface ChangeSection {
  title: string
  lines: ChangeLine[]
  note?: string
}

export interface Changes {
  warnings: string[]
  intro: string
  sections: ChangeSection[]
}

const added = (items: string[]): ChangeLine[] => items.map((text) => ({ sign: '+', text }))
const removed = (items: string[]): ChangeLine[] => items.map((text) => ({ sign: '-', text }))
// A scope path reads as bucket and folder: /realm/g/group/data/node/bucket/folder/**.
const place = (path: string) => path.split('/').slice(6).join('/').replace(/\*\*$/, '') || path
/** One line for a folder that is granted by its own path and with all below it. */
export const shownPaths = (paths: readonly string[]) => paths.filter((path) => !isNodePath(path) && !paths.includes(`${path}/**`))
const taskLines = (paths: string[], sign: '+' | '-'): ChangeLine[] => paths.filter(isNodePath).map((path) => ({ sign, text: 'On the node that keeps it', full: path }))
const pathLines = (paths: string[], sign: '+' | '-'): ChangeLine[] => shownPaths(paths).map((path) => ({ sign, text: place(path), full: path }))

function inEffect(limits: AutomationLimits, key: LimitKey): number {
  return limits[key] ?? limits.effective?.[key as keyof EffectiveLimits] ?? Number.POSITIVE_INFINITY
}

function limitText(limits: AutomationLimits, key: LimitKey): string {
  const field = LIMIT_GROUPS.flatMap((group) => group.fields).find((entry) => entry.key === key)!
  const own = limits[key]
  if (own != null) return limitValue(field, own) ?? ''
  const fallback = limits.effective?.[key as keyof EffectiveLimits]
  return fallback != null ? `Node default, ${limitValue(field, fallback)}` : 'No limit'
}

const CONDITION_KEYS: readonly LimitKey[] = ['per_hour', 'per_day', 'max_active_firings']

export function changeSections(diff: AutomationDiff, automation: Pick<Automation, 'spec' | 'pending' | 'approved_by'>, at: Date, names: Names = {}): Changes {
  const warnings: string[] = []
  if (diff.outside_input) warnings.push('It takes submissions from outside the group: a public applet or guests can start it.')
  if (!diff.outside_input_before && diff.outside_input_after) warnings.push('This change allows submissions from outside the group.')
  if (diff.unsandboxed) warnings.push('A workflow it runs is not sandboxed.')
  if (!diff.allow_downgrade_before && diff.allow_downgrade_after) warnings.push('It may copy files to places with less protection.')
  warnings.push(...diff.loop_warnings, ...diff.applet_warnings)

  const after = automation.pending?.spec ?? automation.spec
  const before = automation.approved_by ? automation.spec : after
  const workflowName = (id: string) => names.workflow?.(id) || 'a workflow'
  const stageLine = (spec: typeof after) => (name: string) => {
    const stage = spec.stages.find((entry) => entry.name === name)
    if (!stage) return name
    if (stage.kind === 'run') return `${name}, runs ${workflowName(stage.workflow_id)}, version ${stage.version}`
    if (stage.kind === 'notify') return `${name}, ${STEP_NAMES.notify.toLowerCase()} to ${AUDIENCE_WORDS[stage.audience]?.toLowerCase() ?? 'nobody'}`
    return `${name}, ${STEP_NAMES[stage.kind].toLowerCase()}`
  }
  const conditionsBefore = diff.limits_before ? limitConditions(diff.limits_before).map(limitConditionText) : []
  const conditionsAfter = limitConditions(diff.limits_after).map(limitConditionText)
  const modeNote = diff.conditions_mode_before && diff.conditions_mode_before !== diff.conditions_mode_after
    ? diff.conditions_mode_after === 'any' ? 'Before, every condition had to hold. Now one is enough.' : 'Before, one condition was enough. Now every one must hold.'
    : undefined
  const limits: ChangeLine[] = LIMIT_GROUPS.flatMap((group) => group.fields).filter((field) => !CONDITION_KEYS.includes(field.key)).flatMap((field): ChangeLine[] => {
    const was = diff.limits_before
    if (was && (was[field.key] ?? null) === (diff.limits_after[field.key] ?? null)) return []
    const wider = Boolean(was) && inEffect(diff.limits_after, field.key) > inEffect(was!, field.key)
    return [{ sign: wider ? '+' : '', text: `${field.label}: ${was ? `${limitText(was, field.key)} to ` : ''}${limitText(diff.limits_after, field.key)}` }]
  })
  const sections = ([
    { title: 'Triggers', lines: [...added(diff.triggers_added.map((trigger) => triggerSummary(trigger, at, names))), ...removed(diff.triggers_removed.map((trigger) => triggerSummary(trigger, at, names)))] },
    {
      title: 'Conditions',
      lines: [
        ...added(diff.conditions_added.map((condition) => conditionSummary(condition, at))),
        ...removed(diff.conditions_removed.map((condition) => conditionSummary(condition, at))),
        ...added(conditionsAfter.filter((text) => !conditionsBefore.includes(text))),
        ...removed(conditionsBefore.filter((text) => !conditionsAfter.includes(text))),
      ],
      note: modeNote,
    },
    {
      title: 'Steps',
      lines: [...added(diff.stages_added.map(stageLine(after))), ...removed(diff.stages_removed.map(stageLine(before)))],
      note: diff.stages_changed.length ? `Changed: ${diff.stages_changed.join(', ')}` : undefined,
    },
    { title: 'Reads', lines: [...pathLines(diff.read_added, '+'), ...pathLines(diff.read_removed, '-')] },
    { title: 'Writes', lines: [...pathLines(diff.write_added, '+'), ...pathLines(diff.write_removed, '-')] },
    { title: 'Starts tasks', lines: [...taskLines(diff.write_added, '+'), ...taskLines(diff.write_removed, '-')] },
    { title: 'Writes metadata under', lines: [...pathLines(diff.metadata_added, '+'), ...pathLines(diff.metadata_removed, '-')] },
    {
      title: 'Runs workflows',
      lines: [...added(diff.workflows_added.map((pin) => `${workflowName(pin.workflow_id)}, version ${pin.version}`)), ...removed(diff.workflows_removed.map((pin) => `${workflowName(pin.workflow_id)}, version ${pin.version}`))],
    },
    { title: 'Applets that start it', lines: diff.linked_applets.map((applet): ChangeLine => ({ sign: '', text: `${applet.name}, ${applet.outside_input ? 'open to people outside the group' : 'for people of the group only'}` })) },
    {
      title: 'Submissions from outside the group',
      lines: diff.outside_input_before === diff.outside_input_after ? [] : [{ sign: diff.outside_input_after ? '+' : '-', text: 'Allowed' } satisfies ChangeLine],
    },
    { title: 'Notifies', lines: [...added(diff.audiences_added.map((audience) => AUDIENCE_WORDS[audience] ?? audience)), ...removed(diff.audiences_removed.map((audience) => AUDIENCE_WORDS[audience] ?? audience))] },
    { title: 'Uses secrets', lines: [...added(diff.secrets_added), ...removed(diff.secrets_removed)] },
    { title: diff.limits_before ? 'Limits that change' : 'Limits', lines: limits },
  ] as ChangeSection[]).filter((section) => section.lines.length || section.note)
  const intro = `${diff.limits_before ? 'Change to the approved version. Lines with + are new, lines with - go away.' : 'Never approved before: everything below is new.'} Revision ${diff.revision}.`
  return { warnings, intro, sections }
}
