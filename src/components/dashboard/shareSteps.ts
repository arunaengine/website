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
