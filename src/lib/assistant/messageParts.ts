// An answer as the pieces it is read in: the text, what the assistant looked at in one line, the changes
// it made and the cards it shows, each where it came up. New pieces only join at the end while an answer
// is written, so nothing that stands moves. Next steps close a finished answer.
import { isWriteAction } from './callSummary'
import type { ChatMessage, QuestionView, ToolCallView } from './types'

export type MessagePart =
  | { kind: 'text'; key: string; text: string }
  | { kind: 'steps'; key: string; calls: ToolCallView[] }
  | { kind: 'changes'; key: string; calls: ToolCallView[] }
  | { kind: 'card'; key: string; call: ToolCallView }

/** True for a call that changes something or asked to. */
export function isChange(call: ToolCallView): boolean {
  return call.state === 'approval' || call.state === 'denied' || call.decision !== undefined || isWriteAction(call.name)
}

/** The open and answered questions of an answer; they stand at its end, next to the message box. */
export function questionsOf(message: ChatMessage): Array<{ id: string; view: QuestionView }> {
  return message.calls.flatMap((call) => (call.view?.kind === 'question' ? [{ id: call.id, view: call.view }] : []))
}

// A chat stored before calls kept their place: what was looked at first, then the text, then the rest.
const placeOf = (call: ToolCallView, message: ChatMessage) => Math.min(call.at ?? (call.view || isChange(call) ? message.text.length : 0), message.text.length)

/** The pieces of one answer in reading order; `live` while it is still being written. */
export function messageParts(message: ChatMessage, live = false): MessagePart[] {
  const parts: MessagePart[] = []
  const closing: MessagePart[] = []
  let steps: Extract<MessagePart, { kind: 'steps' }> | null = null
  let written = 0
  const write = (to: number) => {
    const text = message.text.slice(written, to).trim()
    if (text) parts.push({ kind: 'text', key: `text-${written}`, text })
    written = Math.max(written, to)
  }
  const placed = message.calls.map((call) => ({ call, at: placeOf(call, message) })).sort((a, b) => a.at - b.at)
  for (const { call, at } of placed) {
    if (call.view?.kind === 'question') continue
    if (call.view?.kind === 'actions') {
      if (!live) closing.push({ kind: 'card', key: call.id, call })
      continue
    }
    if (!call.view && !isChange(call)) {
      // All quiet steps share the line of the first one.
      if (steps) steps.calls.push(call)
      else {
        write(at)
        parts.push(steps = { kind: 'steps', key: 'steps', calls: [call] })
      }
      continue
    }
    write(at)
    if (call.view) parts.push({ kind: 'card', key: call.id, call })
    else {
      const last = parts.at(-1)
      if (last?.kind === 'changes') last.calls.push(call)
      else parts.push({ kind: 'changes', key: `changes-${call.id}`, calls: [call] })
    }
  }
  write(message.text.length)
  return [...parts, ...closing]
}
