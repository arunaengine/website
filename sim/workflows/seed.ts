// The example workflows, tools, runs and automations of every group, made from the seed.
import { makeUlid } from '../random'
import type { SimState } from '../state'
import type { Group } from '../world'
import { seedTools, type ToolRecord } from './catalog'
import { EXAMPLES } from './examples'
import { seedAutomations } from './automated'
import { seedRuns } from './history'
import { seedStarts } from './started'
import { inspectSource } from './sources'
import { digestOf, type VersionEntry, type WorkflowArea, type WorkflowEntry } from './store'

const DAY_MS = 86_400_000

export function seedArea(state: SimState): WorkflowArea {
  const { world } = state
  const tools = seedTools(world.groups.map((group) => group.id))
  const workflows = world.groups.flatMap((group, index) => groupWorkflows(state, group, index, tools.filter((tool) => tool.groupId === group.id)))
  const runs = seedRuns(state, workflows)
  const automated = seedAutomations(state, workflows)
  seedStarts(state, workflows, runs, automated)
  return { workflows, tools, runs, starts: new Map(), ...automated }
}

function groupWorkflows(state: SimState, group: Group, at: number, catalog: ToolRecord[]): WorkflowEntry[] {
  const { seed, epochMs } = state.world
  const author = group.admins[0] ?? group.members[0] ?? ''
  return EXAMPLES.map((example, index) => {
    const createdAtMs = epochMs - (20 - index) * DAY_MS + at * 3_600_000
    const versions = example.versions.map((source, turn): VersionEntry => {
      const number = turn + 1
      const read = { language: example.language, files: source.files, entrypoint: source.entrypoint, uweYaml: example.language === 'uwe' ? source.files[0]!.content : null }
      return {
        number,
        ...read,
        commit: null,
        digest: digestOf(seed, group.id, example.key, number),
        createdAtMs: createdAtMs + turn * 2 * DAY_MS,
        createdBy: author,
        message: source.message,
        inspection: inspectSource(read, catalog, number),
      }
    })
    return {
      id: makeUlid(createdAtMs, seed, 'workflow', group.id, example.key),
      groupId: group.id,
      name: example.name,
      description: example.description,
      language: example.language,
      // Only the first group shares its example, so other groups see a workflow they cannot change.
      visibility: at === 0 ? example.visibility : 'group',
      createdBy: author,
      createdAtMs,
      updatedAtMs: versions[versions.length - 1]!.createdAtMs,
      versions,
      automationId: null,
    }
  })
}
