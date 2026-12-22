// One tone per group, taken from its id, so a group keeps its color on every page and in every bar.
const TONES = ['royal', 'aqua', 'indigo', 'sky'] as const

export type GroupTone = (typeof TONES)[number]

/** The two letters that stand for a group on its tile and beside its share. */
export function groupInitials(name: string): string {
  const words = name.split(/[\s_-]+/).filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase()
}

/** The text color of each tone. */
export const GROUP_TEXT: Record<GroupTone, string> = {
  royal: 'text-primary',
  aqua: 'text-cyan-800 dark:text-aruna-aqua',
  indigo: 'text-aruna-indigo dark:text-indigo-300',
  sky: 'text-sky-700 dark:text-aruna-sky',
}

export function groupTone(id: string): GroupTone {
  return TONES[[...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TONES.length]
}
