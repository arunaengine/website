import type { Share } from '@/components/ui/ShareBar.vue'

const STEPS: Share['tone'][] = ['royal', 'indigo', 'aqua', 'muted']

/** Parts without a state, largest first: the largest in full blue, the next ones in lighter steps. */
export function steppedShares(parts: Array<Omit<Share, 'tone'>>): Share[] {
  return [...parts]
    .sort((a, b) => b.value - a.value)
    .map((part, index) => ({ ...part, tone: STEPS[Math.min(index, STEPS.length - 1)]! }))
}
