// One tone per group, taken from its id, so a group keeps its color on every page and in every bar.
const TONES = ['royal', 'aqua', 'indigo', 'sky'] as const

export type GroupTone = (typeof TONES)[number]

export function groupTone(id: string): GroupTone {
  return TONES[[...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TONES.length]
}
