import type { Component } from 'vue'
import { Ban, CircleDashed, CirclePause, Clock, PencilLine, PowerOff, SkipForward } from '@lucide/vue'

const ICONS: [RegExp, Component][] = [
  [/^(cancel|revoked|expired)/i, Ban],
  [/^skip/i, SkipForward],
  [/^draft/i, PencilLine],
  [/^paused/i, CirclePause],
  [/^(queued|pending|waiting|not started)/i, Clock],
  [/^(off|stopped|disabled)\b/i, PowerOff],
]

/** The icon of a state that needs nobody; the exclamation mark is left to warnings and failures. */
export function stateIcon(state: string): Component {
  return ICONS.find(([words]) => words.test(state.trim()))?.[1] ?? CircleDashed
}
