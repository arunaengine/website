import type { Share } from '@/components/ui/ShareBar.vue'

const STEPS: Share['tone'][] = ['royal', 'indigo', 'aqua', 'muted']

/** Parts that stand in several bars at once, such as the nodes: each keeps its place and its step in all of them. */
export function fixedShares(parts: Array<Omit<Share, 'tone'>>): Share[] {
  return parts.map((part, index) => ({ ...part, tone: STEPS[Math.min(index, STEPS.length - 1)]! }))
}

/** Parts without a state, largest first: the largest in full blue, the next ones in lighter steps. */
export function steppedShares(parts: Array<Omit<Share, 'tone'>>): Share[] {
  return fixedShares([...parts].sort((a, b) => b.value - a.value))
}

/** More than three parts become the first two and one for the rest, so every part has a name and a value. */
export function foldedShares(parts: Share[], total: number, many: string, text: (value: number) => string): Share[] {
  const sum = parts.reduce((all, part) => all + part.value, 0)
  if (parts.length <= 3 && total <= sum) return parts
  const named = parts.slice(0, 2)
  const rest = Math.max(total, sum) - named.reduce((all, part) => all + part.value, 0)
  const folded = parts.length - named.length
  // What was never reported part by part has no count.
  return rest > 0 ? [...named, { label: total > sum || !folded ? `Other ${many}` : `${folded} other ${many}`, value: rest, tone: 'muted', text: text(rest) }] : named
}
