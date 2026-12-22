// The cards and wires of the outer level on the Studio's canvas: each trigger into the conditions,
// the conditions into the first tools or steps, and each step after the ones it waits for.
import { OWN, type Plan } from './plan'

export const CONDITIONS_ID = 'conditions'
/** The height in px of a card without ports on the graph: a trigger, an input or an output. */
export const SMALL_CARD = 72
export const triggerId = (index: number) => `trigger:${index}`
export const stageId = (name: string) => `stage:${name}`

/** The tools as the canvas holds them: their card ids and the wires between them. */
export interface ToolGraph {
  ids: readonly string[]
  wires: ReadonlyArray<{ from: string; to: string }>
}

export interface FlowWire {
  from: string
  to: string
  /** `start` carries a start into the steps; `after` runs a step after another. */
  kind: 'start' | 'after'
}

export function flowIds(plan: Plan): string[] {
  return [...plan.triggers.map((_, index) => triggerId(index)), CONDITIONS_ID, ...plan.stages.map((stage) => stageId(stage.name))]
}

/** Where a start enters the tools (cards nothing feeds) and where they end (cards that feed nothing). */
export function toolEnds(tools: ToolGraph): { entries: string[]; sinks: string[] } {
  const fed = new Set(tools.wires.map((wire) => wire.to))
  const feeding = new Set(tools.wires.map((wire) => wire.from))
  return { entries: tools.ids.filter((id) => !fed.has(id)), sinks: tools.ids.filter((id) => !feeding.has(id)) }
}

export function flowWires(plan: Plan, tools: ToolGraph): FlowWire[] {
  const hasOwn = tools.ids.length > 0
  const { entries, sinks } = toolEnds(tools)
  const wires: FlowWire[] = plan.triggers.map((_, index) => ({ from: triggerId(index), to: CONDITIONS_ID, kind: 'start' }))
  const into = (target: string[], needs: readonly string[]) => {
    const known = needs.filter((need) => need === OWN ? hasOwn : plan.stages.some((stage) => stage.name === need))
    if (!known.length) return target.map((to): FlowWire => ({ from: CONDITIONS_ID, to, kind: 'start' }))
    return known.flatMap((need) => (need === OWN ? sinks : [stageId(need)]).flatMap((from) => target.map((to): FlowWire => ({ from, to, kind: 'after' }))))
  }
  if (hasOwn) wires.push(...into(entries, plan.own.needs))
  for (const stage of plan.stages) wires.push(...into([stageId(stage.name)], stage.needs ?? []))
  return wires
}
